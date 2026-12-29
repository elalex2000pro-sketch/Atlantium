import {
  LOCAL_CACHE_EVENT,
  cacheApiResponse,
  readCachedApiResponse,
} from "@/lib/local-cache";
import { ApiError, extractErrorCode, extractErrorMessage } from "./errors";

const TOKEN_KEY = "autopilot_token";
export const STUDY_DATA_CHANGED = "atlantium:study-data-changed";
const TOKEN_CHANGED_EVENT = "atlantium:token-changed";

// Resuelve la base de la API en tiempo de ejecucion:
// - Desplegada (Vercel, Render, Caddy...): MISMO origen (rutas relativas). El
//   servidor reenvia /api/* al backend real (rewrites de Next en Vercel y
//   Render; Caddy en docker), asi el navegador nunca habla directamente con
//   otro dominio y no puede fallar por CORS ni por conexiones cruzadas.
// - Sirviendo en el puerto 3000 (dev) se apunta al backend en :8000 del mismo host.
export function resolveApiBase(): string {
  if (typeof window !== "undefined") {
    const { protocol, hostname, port } = window.location;
    if (port === "3000") {
      return `${protocol}//${hostname}:8000`;
    }
    return "";
  }
  const configured = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "";
  return configured || "http://localhost:8000";
}

// Base de la API (para peticiones que no pasan por `request`, como la subida
// por trozos con XMLHttpRequest).
export function apiBase(): string {
  return resolveApiBase();
}

// URL del WebSocket de sincronizacion en tiempo real. Se conecta DIRECTO al
// backend (NEXT_PUBLIC_API_URL) cuando esta configurado, porque los proxies
// HTTP no garantizan el reenvio de conexiones WebSocket de larga duracion;
// sin URL configurada se usa el mismo origen (dev/Caddy).
export function realtimeUrl(): string {
  if (typeof window === "undefined") return "";
  const configured = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "";
  const base =
    configured &&
    !configured.includes("localhost") &&
    !configured.includes("127.0.0.1")
      ? configured
      : resolveApiBase();
  const origin = (base || window.location.origin).replace(/^http/, "ws");
  return `${origin}/api/v1/ws`;
}

// El servidor valida el JWT. Aquí solo usamos el identificador para separar
// datos locales. Una pestaña ya abierta no debe adoptar otra cuenta en caliente.
export function sessionAccountId(token: string | null): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const { sub } = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof sub === "string" && sub.trim() ? sub : null;
  } catch {
    return null;
  }
}

let tabAccountId: string | null = null;

function storedToken() {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export const tokenStore = {
  // Solo al arrancar o al autenticarse explícitamente en esta pestaña.
  bindTab() {
    tabAccountId = sessionAccountId(storedToken());
  },
  localAccountId() {
    return tabAccountId ?? sessionAccountId(tokenStore.get());
  },
  get(): string | null {
    const token = storedToken();
    return tabAccountId && sessionAccountId(token) !== tabAccountId ? null : token;
  },
  set(token: string) {
    window.localStorage.setItem(TOKEN_KEY, token);
    tabAccountId = sessionAccountId(token);
    window.dispatchEvent(new Event(TOKEN_CHANGED_EVENT));
  },
  clear() {
    if (tabAccountId && !tokenStore.get()) return;
    window.localStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent(new Event(TOKEN_CHANGED_EVENT));
  },
  subscribe(listener: () => void): () => void {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === window.localStorage && (event.key === TOKEN_KEY || event.key === null)) {
        listener();
      }
    };
    window.addEventListener(TOKEN_CHANGED_EVENT, listener);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(TOKEN_CHANGED_EVENT, listener);
      window.removeEventListener("storage", onStorage);
    };
  },
};

export type ReadOptions = Pick<RequestInit, "cache" | "signal"> & { requireLocalCopy?: boolean };

export async function downloadAuthenticated(path: string, filename: string, errorMessage: string) {
  const token = tokenStore.get();
  let response: Response;
  try {
    response = await fetch(`${resolveApiBase()}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
  } catch {
    throw new ApiError(0, "No se pudo iniciar la descarga. Comprueba tu conexión.");
  }
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: "Vuelve a iniciar sesión para descargar el archivo.",
      403: "No tienes permiso para descargar el archivo.",
      404: "El archivo ya no está disponible.",
      502: "El almacenamiento no está disponible temporalmente. Vuelve a intentarlo.",
      503: "El almacenamiento no está disponible temporalmente. Vuelve a intentarlo.",
      504: "Se agotó el tiempo de descarga. Vuelve a intentarlo.",
    };
    throw new ApiError(response.status, messages[response.status] ?? errorMessage);
  }
  // Estas descargas siempre piden el archivo completo, sin rangos.
  const incomplete = "Descarga incompleta. Vuelve a intentarlo.";
  if (response.status === 206) throw new ApiError(206, incomplete);
  const blob = await response.blob().catch(() => {
    throw new ApiError(0, "Se interrumpió la descarga. Comprueba tu conexión.");
  });
  const length = response.headers.get("Content-Length");
  const encoding = response.headers.get("Content-Encoding");
  if (length !== null && (!encoding || encoding === "identity") && blob.size !== Number(length)) {
    throw new ApiError(0, incomplete);
  }

  if (token !== tokenStore.get()) throw new ApiError(0, "La sesión ha cambiado. Repite la descarga.");
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = filename;
    window.document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    // Permitir al navegador iniciar la descarga antes de liberar la URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export async function request<T>(
  path: string,
  { requireLocalCopy, ...options }: RequestInit & ReadOptions = {},
): Promise<T> {
  const token = tokenStore.get();
  const method = (options.method ?? "GET").toUpperCase();
  // Los recibos y la presencia requieren datos vivos. Una respuesta guardada
  // tampoco puede confirmar que se haya enviado una mutación sin conexión.
  const cacheOwner = method === "GET" && options.cache !== "no-store" &&
    !path.startsWith("/api/v1/chat/") && !path.includes("/assignments")
    ? sessionAccountId(token)
    : null;
  const sessionIsCurrent = () => tokenStore.get() === token;
  async function fallback() {
    if (requireLocalCopy || !cacheOwner || !sessionIsCurrent()) return null;
    const cached = await readCachedApiResponse<T>(path, cacheOwner);
    if (!cached || !sessionIsCurrent()) return null;
    window.dispatchEvent(
      new CustomEvent(LOCAL_CACHE_EVENT, { detail: { path, savedAt: cached.savedAt } }),
    );
    return cached;
  }
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  let response: Response;
  try {
    response = await fetch(`${resolveApiBase()}${path}`, { ...options, headers });
  } catch {
    const cached = await fallback();
    if (cached) return cached.data;
    throw new ApiError(
      0,
      "No se pudo contactar con el servidor. Conéctate una vez para guardar una copia local.",
    );
  }

  // Invalidar el índice del buscador tras una escritura confirmada, incluidas las bajas 204.
  if (response.ok && method !== "GET" && typeof window !== "undefined" &&
      /^\/api\/v1\/(tasks|courses|notebooks)(\/|$)/.test(path) && path !== "/api/v1/tasks/overdue-prompts") {
    window.dispatchEvent(new Event(STUDY_DATA_CHANGED));
  }
  if (response.status === 204 && !requireLocalCopy) return undefined as T;

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // Respuesta no JSON (p. ej. un error 500 en texto plano): se maneja abajo.
      data = null;
    }
  }

  if (!response.ok) {
    // El servidor puede estar despertando (Render) o caido: si ya hay copia
    // local, es mejor mostrar los datos guardados que una pantalla de error.
    if ([502, 503, 504].includes(response.status)) {
      const cached = await fallback();
      if (cached) return cached.data;
    }
    const structuredCode = extractErrorCode(data);
    throw new ApiError(response.status, extractErrorMessage(response.status, data), structuredCode);
  }

  const saved = cacheOwner && data !== null && sessionIsCurrent() &&
    await cacheApiResponse(path, data, cacheOwner, sessionIsCurrent);
  if (requireLocalCopy && !saved) throw new ApiError(0, "No se pudo guardar la copia en el navegador.");
  if (method === "GET" && !sessionIsCurrent()) throw new ApiError(0, "La sesión ha cambiado.");
  return data as T;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & ReadOptions = {},
): Promise<T> {
  return request<T>(path, options);
}
