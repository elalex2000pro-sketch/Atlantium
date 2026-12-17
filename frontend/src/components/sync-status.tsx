"use client";

import { useCallback, useRef, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";

import { api } from "@/lib/api";
import type { SyncLog } from "@/lib/types";
import { useVisiblePolling } from "@/hooks/use-visible-polling";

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
export function SyncStatus({ onSynced }: { onSynced?: () => void }) {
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

  const detail = syncing ? "trabajando…" : message ??
    (status ? `${STATUS_LABEL[status]} · ${relativeTime(lastSync)}` : "Sin historial");

  return (
    <section className="flex items-center justify-between gap-2 text-muted-foreground" aria-label="Sincronización">
      <p className="flex min-w-0 items-center gap-1.5 text-[12px]">
        <span className="shrink-0 font-medium text-muted-foreground">Sincronización</span>
        <span aria-hidden="true" className="opacity-40">·</span>
        <span role="status" className="truncate" title={detail}>{detail}</span>
      </p>
      <button
        type="button"
        onClick={handleSync}
        disabled={syncing}
        title="Sincronizar ahora"
        aria-label="Sincronizar ahora"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.06]"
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
