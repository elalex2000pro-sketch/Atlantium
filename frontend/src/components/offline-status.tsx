"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, CloudOff, HardDrive, RefreshCw, WifiOff } from "lucide-react";

import { flushOfflineOutbox, OFFLINE_SYNCED_EVENT, tokenStore } from "@/lib/api";
import { LOCAL_CACHE_EVENT } from "@/lib/local-cache";
import {
  getOfflineOutboxSnapshot,
  listOutboxMutations,
  OFFLINE_OUTBOX_EVENT,
  type OfflineOutboxState,
} from "@/lib/offline-outbox";

function formatTime(value: string | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("es-ES", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// Aviso discreto cuando no hay red, se lee la copia local o hay cambios pendientes de sincronizar.
export function OfflineStatus() {
  const [offline, setOffline] = useState(false);
  const [cachedAt, setCachedAt] = useState<string | null>(null);
  const [outbox, setOutbox] = useState<OfflineOutboxState>(() => getOfflineOutboxSnapshot());
  const [justSynced, setJustSynced] = useState(false);

  useEffect(() => {
    const refreshOnline = () => setOffline(!navigator.onLine);
    refreshOnline();
    window.addEventListener("online", refreshOnline);
    window.addEventListener("offline", refreshOnline);

    const accountId = tokenStore.localAccountId();
    if (accountId) {
      void listOutboxMutations(accountId).then(() => {
        setOutbox(getOfflineOutboxSnapshot(accountId));
      });
    }

    let cacheTimer: ReturnType<typeof setTimeout> | undefined;
    const onCache = (event: Event) => {
      const detail = (event as CustomEvent<{ savedAt?: string }>).detail;
      setCachedAt(detail?.savedAt ?? new Date().toISOString());
      if (cacheTimer) clearTimeout(cacheTimer);
      cacheTimer = setTimeout(() => setCachedAt(null), 10000);
    };

    const onOutbox = (event: Event) => {
      const detail = (event as CustomEvent<OfflineOutboxState>).detail;
      if (detail) setOutbox(detail);
      else setOutbox(getOfflineOutboxSnapshot());
    };

    let syncedTimer: ReturnType<typeof setTimeout> | undefined;
    const onSynced = () => {
      setJustSynced(true);
      if (syncedTimer) clearTimeout(syncedTimer);
      syncedTimer = setTimeout(() => setJustSynced(false), 4000);
    };

    window.addEventListener(LOCAL_CACHE_EVENT, onCache);
    window.addEventListener(OFFLINE_OUTBOX_EVENT, onOutbox);
    window.addEventListener(OFFLINE_SYNCED_EVENT, onSynced);
    return () => {
      window.removeEventListener("online", refreshOnline);
      window.removeEventListener("offline", refreshOnline);
      window.removeEventListener(LOCAL_CACHE_EVENT, onCache);
      window.removeEventListener(OFFLINE_OUTBOX_EVENT, onOutbox);
      window.removeEventListener(OFFLINE_SYNCED_EVENT, onSynced);
      if (cacheTimer) clearTimeout(cacheTimer);
      if (syncedTimer) clearTimeout(syncedTimer);
    };
  }, []);

  const hasPending = outbox.pendingCount > 0;
  if (!offline && !cachedAt && !hasPending && !outbox.syncing && !justSynced) return null;

  if (!offline && !hasPending && !outbox.syncing && justSynced) {
    return (
      <div
        role="status"
        className="flex items-center gap-2 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-[11px] font-medium text-emerald-900 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-100"
      >
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0">Cambios locales sincronizados con la nube.</span>
      </div>
    );
  }

  if (!offline && (outbox.syncing || hasPending)) {
    const label = outbox.pendingCount === 1 ? "1 cambio pendiente" : `${outbox.pendingCount} cambios pendientes`;
    return (
      <div
        role="status"
        className="flex items-center gap-2 border-b border-blue-200 bg-blue-50 px-4 py-2 text-[11px] font-medium text-blue-900 dark:border-blue-500/20 dark:bg-blue-500/10 dark:text-blue-100"
      >
        <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${outbox.syncing ? "animate-spin" : ""}`} />
        <span className="min-w-0">
          {outbox.syncing
            ? `Sincronizando ${label} con el servidor…`
            : `${label} por sincronizar.${outbox.lastError ? ` ${outbox.lastError}` : ""}`}
        </span>
        {!outbox.syncing && (
          <button
            type="button"
            onClick={() => void flushOfflineOutbox()}
            className="ml-auto rounded-md border border-blue-300/70 px-2 py-0.5 text-[11px] font-semibold hover:bg-blue-100 dark:border-blue-400/30 dark:hover:bg-blue-500/20"
          >
            Sincronizar ahora
          </button>
        )}
      </div>
    );
  }

  const savedLabel = formatTime(cachedAt ?? undefined);
  const pendingSuffix =
    hasPending
      ? ` · ${outbox.pendingCount === 1 ? "1 cambio guardado" : `${outbox.pendingCount} cambios guardados`} para sincronizar al volver internet.`
      : " Puedes seguir trabajando; los cambios se sincronizarán al volver internet.";

  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[11px] font-medium text-amber-900 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-100"
    >
      {offline ? (
        <WifiOff className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <HardDrive className="h-3.5 w-3.5 shrink-0" />
      )}
      <span className="min-w-0">
        {offline
          ? `Sin conexión.${pendingSuffix}`
          : "El servidor no responde. Estás viendo una copia local guardada" +
            (cachedAt ? ` (${savedLabel}).` : ".")}
      </span>
      {!offline && <CloudOff className="ml-auto hidden h-3.5 w-3.5 sm:block" />}
    </div>
  );
}
