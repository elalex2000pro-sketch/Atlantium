"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";

import { ApiError, api, sessionAccountId, tokenStore } from "@/lib/api";
import { cleanupDeletedAccountLocalData } from "@/lib/account-cleanup";
import { clearSessionCache } from "@/lib/local-cache";
import { clearRecoveryHint } from "@/lib/recovery-hint";
import { clearTaskExclusions } from "@/lib/task-store";
import type { User } from "@/lib/types";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    fullName?: string,
    recovery?: { question: string; answer: string },
  ) => Promise<void>;
  recover: (email: string, answer: string, newPassword: string) => Promise<void>;
  refreshUser: () => Promise<void>;
  logout: () => void;
  completeAccountDeletion: (accountId: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// El perfil se guarda para pintar el shell de inmediato en el siguiente
// arranque. La sesión se sigue validando contra `/auth/me` en segundo plano.
const USER_CACHE_KEY = "autopilot_user";

async function fetchCurrentProfile(): Promise<User> {
  const token = tokenStore.get();
  const profile = await api.me();
  if (!token || tokenStore.get() !== token || profile.id !== sessionAccountId(token)) {
    throw new ApiError(0, "La sesión ha cambiado. Vuelve a entrar.");
  }
  const keys = [
    ["localStorage", `autopilot:cookie-outfit:${profile.id}`],
    ["localStorage", `autopilot:cookie-notified-level:${profile.id}`],
    ["sessionStorage", `atlantium:cookie-welcome:${profile.id}`],
  ] as const;
  for (const [storage, key] of keys) {
    try {
      window[storage].removeItem(key);
    } catch {
      // La sesión sigue disponible si el navegador bloquea el almacenamiento.
    }
  }
  return profile;
}

function readCachedUser(): User | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(USER_CACHE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as { email?: unknown } | null;
    return value && typeof value.email === "string" ? (value as User) : null;
  } catch {
    return null;
  }
}

function writeCachedUser(user: User): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(USER_CACHE_KEY, JSON.stringify(user));
  } catch {
    // Sin almacenamiento disponible seguimos usando la respuesta de la API.
  }
}

function clearCachedUser(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(USER_CACHE_KEY);
  } catch {
    // Nada que limpiar.
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [restorationFailure, setRestorationFailure] = useState<{
    token: string;
    retry: () => void;
  } | null>(null);
  const router = useRouter();
  const activeToken = useSyncExternalStore(tokenStore.subscribe, tokenStore.get, () => null);

  // Carga el perfil si hay token guardado. Si existe una copia local, el shell
  // se pinta al instante y la validación real ocurre en segundo plano.
  useEffect(() => {
    tokenStore.bindTab();
    const token = tokenStore.get();
    if (!token) {
      clearCachedUser();
      setLoading(false);
      return;
    }

    const savedProfile = readCachedUser();
    const cached = savedProfile?.id === sessionAccountId(token) ? savedProfile : null;
    if (cached) {
      setUser(cached);
      setLoading(false);
    }

    let disposed = false;
    let restoring = false;
    const isCurrent = () => !disposed && tokenStore.get() === token;
    const restore = async () => {
      if (restoring || !isCurrent()) return;
      restoring = true;
      window.removeEventListener("online", retry);
      if (!cached) setLoading(true);
      try {
        const profile = await fetchCurrentProfile();
        if (!isCurrent()) return;
        setUser(profile);
        writeCachedUser(profile);
        setRestorationFailure(null);
      } catch (error) {
        if (!isCurrent()) return;
        if (error instanceof ApiError && error.status === 401) {
          tokenStore.clear();
          clearCachedUser();
          clearTaskExclusions();
          void clearSessionCache();
          setUser(null);
          setRestorationFailure(null);
        } else if (!cached) {
          // Conserva el token hasta que el servidor pueda comprobarlo.
          setRestorationFailure({ token, retry });
          window.addEventListener("online", retry);
        }
      } finally {
        restoring = false;
        if (!disposed) setLoading(false);
      }
    };
    function retry() {
      void restore();
    }
    retry();
    return () => {
      disposed = true;
      window.removeEventListener("online", retry);
    };
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      const { access_token } = await api.login({ email, password });
      await clearSessionCache();
      clearTaskExclusions();
      tokenStore.set(access_token);
      const profile = await fetchCurrentProfile();
      writeCachedUser(profile);
      setUser(profile);
      router.push("/");
    },
    [router],
  );

  const register = useCallback(
    async (
      email: string,
      password: string,
      fullName?: string,
      recovery?: { question: string; answer: string },
    ) => {
      const { access_token } = await api.register({
        email,
        password,
        full_name: fullName,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        recovery_question: recovery?.question,
        recovery_answer: recovery?.answer,
      });
      await clearSessionCache();
      clearTaskExclusions();
      tokenStore.set(access_token);
      const profile = await fetchCurrentProfile();
      writeCachedUser(profile);
      setUser(profile);
      router.push("/");
    },
    [router],
  );

  const recover = useCallback(
    async (email: string, answer: string, newPassword: string) => {
      const { access_token } = await api.resetPassword({
        email,
        answer,
        new_password: newPassword,
      });
      await clearSessionCache();
      clearTaskExclusions();
      tokenStore.set(access_token);
      const profile = await fetchCurrentProfile();
      writeCachedUser(profile);
      setUser(profile);
      router.push("/");
    },
    [router],
  );

  const refreshUser = useCallback(async () => {
    const profile = await fetchCurrentProfile();
    writeCachedUser(profile);
    setUser(profile);
  }, []);

  const logout = useCallback(() => {
    if (!tokenStore.get()) return;
    tokenStore.clear();
    clearCachedUser();
    clearTaskExclusions();
    void clearSessionCache();
    setUser(null);
    setRestorationFailure(null);
    router.push("/login");
  }, [router]);

  const completeAccountDeletion = useCallback(
    async (accountId: string) => {
      if (user?.id === accountId) clearRecoveryHint(user.email);
      await cleanupDeletedAccountLocalData(accountId);
      setUser(null);
      router.replace("/login");
    },
    [router, user],
  );

  const value = useMemo(
    () => ({
      user,
      loading,
      login,
      register,
      recover,
      refreshUser,
      logout,
      completeAccountDeletion,
    }),
    [user, loading, login, register, recover, refreshUser, logout, completeAccountDeletion],
  );

  if (!user && restorationFailure && activeToken === restorationFailure.token) {
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        <div className="app-glass-soft max-w-sm rounded-2xl border border-border p-6" aria-busy={loading}>
          <h1 className="text-xl font-semibold">No se pudo comprobar tu sesión</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Comprueba tu conexión. Si el servidor tarda en responder, vuelve a intentarlo en unos instantes.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground disabled:opacity-50"
              onClick={restorationFailure.retry} disabled={loading}>
              {loading ? "Comprobando…" : "Reintentar"}
            </button>
            <button type="button" className="min-h-11 rounded-xl px-5 text-sm font-medium" onClick={logout}>
              Cerrar sesión
            </button>
          </div>
        </div>
      </main>
    );
  }

  // Al cambiar de titular en otra pestaña se desmontan las vistas privadas.
  // Renovar la sesión del mismo titular mantiene el editor y la conexión.
  if (user && sessionAccountId(activeToken) !== user.id) {
    return (
      <main className="grid min-h-dvh place-items-center p-6">
        <div className="app-glass-soft max-w-sm rounded-2xl border border-border p-6">
          <h1 className="text-xl font-semibold">La sesión ha cambiado</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Se cerró la sesión o se abrió otra cuenta en este navegador. Continúa para cargar la sesión actual.
          </p>
          <button type="button" className="mt-5 min-h-11 rounded-xl bg-primary px-5 text-sm font-medium text-primary-foreground"
            onClick={() => window.location.replace("/")}>
            Continuar
          </button>
        </div>
      </main>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth debe usarse dentro de <AuthProvider>");
  return ctx;
}
