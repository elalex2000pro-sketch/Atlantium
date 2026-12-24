"use client";

import Link from "next/link";
import { useCallback, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";

import { api } from "@/lib/api";
import type { SyncLog } from "@/lib/types";
import { useVisiblePolling } from "@/hooks/use-visible-polling";
import { cn } from "@/lib/utils";

const PROVIDER_LABEL: Record<string, string> = {
  moodle: "Moodle",
  google_classroom: "Google Classroom",
  all: "Todas",
};

const STATUS_LABEL = { success: "Correcta", partial: "Parcial", error: "Error" };

function relativeTime(iso: string | null): string {
  if (!iso) return "nunca";
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "hace instantes";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  return `hace ${Math.round(hours / 24)} d`;
}

/**
 * Panel de sincronizacion: dispara un sync manual y muestra el estado en vivo
 * (ultima ejecucion por proveedor, con auto-refresco cada 20s).
 */
export function SyncStatus({
  onSynced,
  compact = false,
  collapsed = false,
}: {
  onSynced?: () => void;
  compact?: boolean;
  collapsed?: boolean;
}) {
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const pending = useRef<Promise<void> | null>(null);
  const syncingRef = useRef(false);

  const refresh = useCallback(() => {
    if (pending.current) return pending.current;
    pending.current = api.syncStatus().then(setLogs).catch(() => {
      /* silencio: el indicador no debe romper la UI */
    }).finally(() => { pending.current = null; });
    return pending.current;
  }, []);

  const poll = useCallback(() => {
    if (!syncingRef.current) void refresh();
  }, [refresh]);
  useVisiblePolling(poll, 20_000);

  const handleSync = useCallback(async () => {
    if (syncingRef.current) return;
    syncingRef.current = true;
    setSyncing(true);
    setMessage(null);
    try {
      const results = await api.triggerSync("all");
      const summary = results
        .map((r) => `${PROVIDER_LABEL[r.provider]}: +${r.created} ~${r.updated} -${r.removed}`)
        .join(" · ");
      setMessage(summary || "Sincronizado");
      // Si había una lectura anterior a la sincronización, esperar su fin.
      await pending.current;
      await refresh();
      onSynced?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Error al sincronizar");
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [refresh, onSynced]);

  const status = logs[0]?.status;
  const lastSync = logs[0]?.finished_at ?? logs[0]?.started_at ?? null;
  const isError = status === "error";
  const isPartial = status === "partial";

  const detail = syncing
    ? "Sincronizando…"
    : message ?? (status ? `${STATUS_LABEL[status]} · ${relativeTime(lastSync)}` : "Sin historial");

  if (compact) {
    // En estado normal/vacío se mantiene sumamente discreto; si hay error destaca en ámbar/rosa.
    const dotClass = syncing
      ? "bg-primary animate-pulse"
      : isError
        ? "bg-rose-500"
        : isPartial
          ? "bg-amber-500"
          : status === "success"
            ? "bg-emerald-500/80"
            : "bg-muted-foreground/40";

    const label = isError
      ? `Error de sincronización (${relativeTime(lastSync)})`
      : isPartial
        ? `Sincronización parcial (${relativeTime(lastSync)})`
        : status === "success"
          ? `Sincronizado ${relativeTime(lastSync)}`
          : "Sincronización sin historial";

    return (
      <div
        className={cn(
          "flex min-h-[28px] items-center gap-1.5 rounded-[7px] px-[var(--sidebar-item-px)] py-0.5 text-[length:var(--sidebar-submeta-font-size)]",
          collapsed && "justify-center px-0",
          isError
            ? "text-rose-600 dark:text-rose-400"
            : isPartial
              ? "text-amber-700 dark:text-amber-400"
              : "text-muted-foreground/80",
        )}
      >
        <Link
          href="/settings?tab=integrations"
          title={`${label} · Abrir integraciones`}
          aria-label={label}
          className={cn(
            "flex min-w-0 items-center gap-2 rounded-[5px] outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
            !collapsed && "flex-1",
          )}
        >
          <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", dotClass)} />
          {!collapsed ? (
            <span className="truncate" role="status">
              {syncing ? "Sincronizando…" : isError ? "Error al sincronizar" : isPartial ? "Sync parcial" : status === "success" ? `Sync · ${relativeTime(lastSync)}` : "Sin sincronizar"}
            </span>
          ) : null}
        </Link>
        {!collapsed ? (
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            title="Sincronizar ahora"
            aria-label="Sincronizar ahora"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-current opacity-70 transition-all hover:bg-black/[0.05] hover:opacity-100 disabled:opacity-40 dark:hover:bg-white/[0.07]"
          >
            {syncing ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <RefreshCw className="h-3 w-3" strokeWidth={1.8} />
            )}
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <section
      className={cn(
        "flex items-center justify-between gap-2",
        isError ? "text-rose-600 dark:text-rose-400" : isPartial ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground",
      )}
      aria-label="Sincronización"
    >
      <p className="flex min-w-0 items-center gap-1.5 text-[12px]">
        {isError ? (
          <AlertCircle aria-hidden className="h-3.5 w-3.5 shrink-0" />
        ) : status === "success" ? (
          <CheckCircle2 aria-hidden className="h-3.5 w-3.5 shrink-0 text-emerald-600/80 dark:text-emerald-400/80" />
        ) : null}
        <span className="shrink-0 font-medium">Sincronización</span>
        <span aria-hidden="true" className="opacity-40">·</span>
        <span role="status" className="truncate" title={detail}>{detail}</span>
      </p>
      <button
        type="button"
        onClick={handleSync}
        disabled={syncing}
        title="Sincronizar ahora"
        aria-label="Sincronizar ahora"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-current transition-colors hover:bg-black/[0.045] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.06]"
      >
        {syncing ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.7} />
        )}
      </button>
    </section>
  );
}
