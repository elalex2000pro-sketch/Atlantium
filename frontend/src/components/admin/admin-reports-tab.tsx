"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, FileSpreadsheet, Loader2, RefreshCw, Save, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  adminApi,
  downloadAdminFile,
  type AdminReport,
  type ReportPriority,
  type ReportStatus,
  type SheetsStatus,
} from "@/lib/admin-api";
import { cn } from "@/lib/utils";

const STATUS_LABELS: Record<ReportStatus, string> = {
  open: "Abierto",
  in_review: "En revisión",
  planned: "Planificado",
  resolved: "Resuelto",
  duplicate: "Duplicado",
  dismissed: "Descartado",
};

const PRIORITY_LABELS: Record<ReportPriority, string> = {
  low: "Baja",
  normal: "Normal",
  high: "Alta",
  critical: "Crítica",
};

const CATEGORY_LABELS: Record<string, string> = {
  bug: "Fallo", suggestion: "Sugerencia", other: "Otro",
};
const SYNC_LABELS: Record<string, string> = {
  pending: "En cola", pending_config: "Sin configurar", synced: "Sincronizado", failed: "Error de sincronización",
};

const STATUS_STYLES: Record<string, string> = {
  open: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  in_review: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  planned: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  resolved: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  duplicate: "bg-slate-500/15 text-slate-700 dark:text-slate-300",
  dismissed: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
};

export function AdminReportsTab() {
  const [items, setItems] = useState<AdminReport[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [sheets, setSheets] = useState<SheetsStatus | null>(null);
  const [statusFilter, setStatusFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestId = useRef(0);
  const [busy, setBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Campos editables del reporte seleccionado
  const [draftStatus, setDraftStatus] = useState<ReportStatus>("open");
  const [draftPriority, setDraftPriority] = useState<ReportPriority>("normal");
  const [draftDuplicateOf, setDraftDuplicateOf] = useState("");
  const [draftNotes, setDraftNotes] = useState("");
  const [draftResolution, setDraftResolution] = useState("");

  const load = useCallback(async () => {
    const request = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const [reportsRes, sheetsRes] = await Promise.all([
        adminApi.reports({
          status: statusFilter || undefined,
          category: categoryFilter || undefined,
          priority: priorityFilter || undefined,
          search: search || undefined,
        }),
        adminApi.sheetsStatus().catch(() => null),
      ]);
      if (request !== requestId.current) return;
      setItems(reportsRes.items);
      setCounts(reportsRes.counts);
      if (sheetsRes) setSheets(sheetsRes);
    } catch (err) {
      if (request !== requestId.current) return;
      setError(err instanceof Error ? err.message : "No se pudieron cargar los reportes.");
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }, [statusFilter, categoryFilter, priorityFilter, search]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = items.find((r) => r.id === selectedId) ?? null;

  function selectReport(report: AdminReport) {
    setSelectedId(report.id);
    setDraftStatus(report.status);
    setDraftPriority(report.priority);
    setDraftDuplicateOf(report.duplicate_of_id ?? "");
    setDraftNotes(report.internal_notes ?? "");
    setDraftResolution(report.resolution_message ?? "");
    setError(null);
    setNotice(null);
  }

  async function saveReport() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminApi.updateReport(selected.id, {
        status: draftStatus,
        priority: draftPriority,
        duplicate_of_id: draftDuplicateOf.trim() || null,
        internal_notes: draftNotes,
        resolution_message: draftResolution,
      });
      setItems((curr) => curr.map((r) => (r.id === updated.id ? updated : r)));
      setNotice(
        draftResolution.trim() && draftResolution.trim() !== (selected.resolution_message ?? "").trim()
          ? "Reporte actualizado y aviso enviado a la campana del alumno."
          : "Reporte actualizado.",
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el reporte.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSyncSheets() {
    setSyncBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await adminApi.syncSheetsNow();
      setNotice(
        res.configured === false
          ? "Google Sheets aún no tiene credenciales configuradas en el servidor. Los reportes se conservan en cola."
          : `Sincronización ejecutada: ${String(res.synced ?? 0)} sincronizados, ${String(res.failed ?? 0)} fallidos.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo sincronizar con Google Sheets.");
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleExportCsv() {
    try {
      await downloadAdminFile("/api/v1/admin/reports/export.csv", "atlantium-reportes.csv");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo descargar el CSV.");
    }
  }

  return (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="rounded-xl bg-rose-500/10 px-4 py-2.5 text-[13px] text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="rounded-xl bg-emerald-500/10 px-4 py-2.5 text-[13px] text-emerald-700 dark:text-emerald-300">
          {notice}
        </p>
      ) : null}

      {/* Estado cola Google Sheets */}
      <div className="ws-surface flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--ws-border)] p-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-700 dark:text-emerald-300">
            <FileSpreadsheet className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[13.5px] font-semibold text-foreground">
              Google Sheets ·{" "}
              {sheets?.configured ? "Conectado" : "Pendiente de configurar credenciales en Render"}
            </p>
            <p className="text-[12px] text-muted-foreground">
              {sheets
                ? `En cola ${sheets.counts.pending} · Sin configurar ${sheets.counts.pending_config} · Sincronizados ${sheets.counts.synced} · Fallidos ${sheets.counts.failed}`
                : "No se pudo consultar el estado de sincronización."}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => void handleExportCsv()}>
            <Download className="mr-1.5 h-3.5 w-3.5" /> Exportar CSV
          </Button>
          <Button size="sm" disabled={syncBusy} onClick={() => void handleSyncSheets()}>
            <RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", syncBusy && "animate-spin")} />
            Sincronizar ahora
          </Button>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            aria-label="Buscar reportes"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por mensaje, ruta o correo…"
            className="w-full rounded-xl border border-[var(--ws-border)] bg-background/80 py-2 pl-9 pr-3 text-[13px] outline-none focus:ring-2 focus:ring-ring"
          />
        </div>
        <select
          aria-label="Filtrar por estado"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-[var(--ws-border)] bg-background/80 px-2.5 py-2 text-[12.5px]"
        >
          <option value="">Todos los estados</option>
          {(Object.keys(STATUS_LABELS) as ReportStatus[]).map((st) => (
            <option key={st} value={st}>
              {STATUS_LABELS[st]} ({counts[st] ?? 0})
            </option>
          ))}
        </select>
        <select
          aria-label="Filtrar por categoría"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-xl border border-[var(--ws-border)] bg-background/80 px-2.5 py-2 text-[12.5px]"
        >
          <option value="">Todas las categorías</option>
          <option value="bug">Fallo</option>
          <option value="suggestion">Sugerencia</option>
          <option value="other">Otro</option>
        </select>
        <select
          aria-label="Filtrar por prioridad"
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value)}
          className="rounded-xl border border-[var(--ws-border)] bg-background/80 px-2.5 py-2 text-[12.5px]"
        >
          <option value="">Todas las prioridades</option>
          {(Object.keys(PRIORITY_LABELS) as ReportPriority[]).map((pr) => (
            <option key={pr} value={pr}>
              {PRIORITY_LABELS[pr]}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <div className="ws-surface overflow-x-auto rounded-2xl border border-[var(--ws-border)]">
          {loading ? (
            <div className="flex items-center gap-2 p-6 text-[13px] text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando reportes…
            </div>
          ) : items.length === 0 ? (
            <p className="p-6 text-[13px] text-muted-foreground">No hay reportes con estos filtros.</p>
          ) : (
            <ul className="divide-y divide-[var(--ws-border)]">
              {items.map((rep) => (
                <li
                  key={rep.id}
                  className={cn(
                    "relative space-y-1.5 px-4 py-3 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]",
                    selectedId === rep.id && "bg-primary/[0.07]",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] font-medium",
                          STATUS_STYLES[rep.status] ?? "bg-black/5",
                        )}
                      >
                        {STATUS_LABELS[rep.status] ?? rep.status}
                      </span>
                      <span className="rounded-full border border-[var(--ws-border)] px-2 py-0.5 text-[11px] text-muted-foreground">
                        {CATEGORY_LABELS[rep.category] ?? rep.category} · {PRIORITY_LABELS[rep.priority] ?? rep.priority}
                      </span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {rep.route || "/"} · {rep.platform === "desktop" ? "Escritorio" : "Web"} {rep.app_version || ""}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={selectedId === rep.id}
                    onClick={() => selectReport(rep)}
                    className="line-clamp-2 w-full text-left text-[13px] text-foreground after:absolute after:inset-0 focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    {rep.message}
                  </button>
                  <p className="text-[11.5px] text-muted-foreground">
                    {rep.user_email} · Sheets · {SYNC_LABELS[rep.sheet_sync_status] ?? rep.sheet_sync_status}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>

        <aside className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-4">
          {!selected ? (
            <p className="py-8 text-center text-[13px] text-muted-foreground">
              Selecciona un reporte para gestionar su estado, prioridad, duplicado y respuesta al alumno.
            </p>
          ) : (
            <>
              <div>
                <p className="text-[11.5px] text-muted-foreground">
                  ID: <code>{selected.id.slice(0, 8)}</code> · {selected.user_email}
                </p>
                <p className="mt-1.5 whitespace-pre-wrap break-words rounded-xl border border-[var(--ws-border)] bg-black/[0.02] p-3 text-[13px] dark:bg-white/[0.03]">
                  {selected.message}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[12px]">
                  <span className="text-muted-foreground">Estado</span>
                  <select
                    value={draftStatus}
                    onChange={(e) => setDraftStatus(e.target.value as ReportStatus)}
                    className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                  >
                    {(Object.keys(STATUS_LABELS) as ReportStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-[12px]">
                  <span className="text-muted-foreground">Prioridad</span>
                  <select
                    value={draftPriority}
                    onChange={(e) => setDraftPriority(e.target.value as ReportPriority)}
                    className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                  >
                    {(Object.keys(PRIORITY_LABELS) as ReportPriority[]).map((pr) => (
                      <option key={pr} value={pr}>
                        {PRIORITY_LABELS[pr]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1 text-[12px]">
                <span className="text-muted-foreground">Duplicado de (UUID opcional)</span>
                <input
                  type="text"
                  value={draftDuplicateOf}
                  onChange={(e) => setDraftDuplicateOf(e.target.value)}
                  placeholder="UUID del reporte original"
                  className="w-full rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12px]"
                />
              </label>

              <label className="block space-y-1 text-[12px]">
                <span className="text-muted-foreground">Notas internas (solo admins)</span>
                <textarea
                  rows={2}
                  value={draftNotes}
                  onChange={(e) => setDraftNotes(e.target.value)}
                  className="w-full resize-none rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                />
              </label>

              <label className="block space-y-1 text-[12px]">
                <span className="text-muted-foreground">
                  Respuesta visible al alumno (se envía a su campana)
                </span>
                <textarea
                  rows={3}
                  value={draftResolution}
                  onChange={(e) => setDraftResolution(e.target.value)}
                  placeholder="Gracias por avisar, ya hemos corregido este fallo…"
                  className="w-full resize-none rounded-lg border border-[var(--ws-border)] bg-background/80 px-2.5 py-1.5 text-[12.5px]"
                />
              </label>

              <Button size="sm" disabled={busy} onClick={() => void saveReport()} className="w-full">
                {busy ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="mr-1.5 h-3.5 w-3.5" />
                )}
                Guardar triaje
              </Button>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
