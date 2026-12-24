"use client";

import { useCallback, useEffect, useState } from "react";
import { Cloud, Database, Download, Loader2, RefreshCw } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { SettingRow, SettingsCard } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { formatBytes, percentLabel, usageRatio } from "@/lib/storage-usage";
import type { AccountDataSummary, StorageUsage } from "@/lib/types";
import styles from "./data-center-card.module.css";

interface DataCenterCardProps {
  onError?: (message: string) => void;
}

const SUMMARY_ITEMS: { key: keyof AccountDataSummary; label: string }[] = [
  { key: "courses", label: "Asignaturas" },
  { key: "tasks", label: "Tareas" },
  { key: "grades", label: "Notas y exámenes" },
  { key: "notebooks", label: "Cuadernos" },
  { key: "flashcards", label: "Tarjetas de repaso" },
  { key: "office_documents", label: "Documentos Office" },
  { key: "documents", label: "Archivos subidos" },
  { key: "focus_sessions", label: "Sesiones de enfoque" },
];

export function DataCenterCard({ onError }: DataCenterCardProps) {
  const { user } = useAuth();
  const [summary, setSummary] = useState<AccountDataSummary | null>(null);
  const [usage, setUsage] = useState<StorageUsage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyExport, setBusyExport] = useState<"json" | "tasks" | "notebooks" | null>(null);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user?.id) return;
    setLoading(true);
    setError(null);
    try {
      const [summaryData, usageData] = await Promise.all([
        api.exportDataSummary(),
        api.storageUsage().catch(() => null),
      ]);
      setSummary(summaryData);
      setUsage(usageData);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo consultar el resumen en la nube.");
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    setSummary(null);
    setUsage(null);
    void load();
  }, [load]);

  const runExport = async (kind: "json" | "tasks" | "notebooks") => {
    setBusyExport(kind);
    setExportFeedback(null);
    try {
      if (kind === "json") {
        await api.exportAccountJson();
        setExportFeedback("Copia completa descargada (atlantium-mis-datos.json).");
      } else if (kind === "tasks") {
        await api.exportTasksExcel();
        setExportFeedback("Tareas exportadas en formato .xlsx.");
      } else {
        await api.exportNotebooksExcel();
        setExportFeedback("Cuadernos exportados en formato .xlsx.");
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setExportFeedback(null);
      onError?.(message);
    } finally {
      setBusyExport(null);
    }
  };

  const totalUsedBytes = usage ? usage.used_bytes + usage.reserved_bytes : 0;
  const usedRatio = usage ? Math.min(100, Math.round(usageRatio(usage) * 100)) : 0;

  return (
    <SettingsCard
      id="setting-data-center"
      icon={Database}
      title="Centro de datos (Mis datos)"
      description="Resumen de tus datos sincronizados en la nube y exportación completa sin contraseñas ni claves."
      className="settings-group-flush"
    >
      <div className="space-y-3 p-3.5" data-data-center="true">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-slate-700 dark:text-white/80">
            <Cloud className="h-3.5 w-3.5 text-[#0a84ff]" />
            <span>Inventario en la nube</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-[11px]"
            disabled={loading}
            onClick={() => void load()}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Actualizar
          </Button>
        </div>

        {error && !summary && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300/50 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-700 dark:border-rose-400/25 dark:text-rose-200"
          >
            <span>{error}</span>
            <Button type="button" size="sm" variant="outline" onClick={() => void load()}>
              Reintentar
            </Button>
          </div>
        )}

        {summary && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-data-center-summary="true">
            {SUMMARY_ITEMS.map(({ key, label }) => (
              <div
                key={key}
                className="rounded-xl border border-slate-200/80 bg-white/55 px-2.5 py-2 backdrop-blur-md dark:border-white/[0.08] dark:bg-white/[0.03]"
              >
                <p className="text-[10px] leading-3.5 text-slate-500 dark:text-white/45">{label}</p>
                <p className="mt-0.5 text-[14px] font-semibold tabular-nums text-slate-800 dark:text-white/90">
                  {summary[key]}
                </p>
              </div>
            ))}
          </div>
        )}

        {usage && (
          <div
            className="rounded-xl border border-slate-200/80 bg-white/55 px-3 py-2.5 backdrop-blur-md dark:border-white/[0.08] dark:bg-white/[0.03]"
            data-data-center-quota="true"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-slate-700 dark:text-white/80">
                Espacio en la nube
              </span>
              <span className="tabular-nums text-slate-600 dark:text-white/60">
                {formatBytes(totalUsedBytes)} de {formatBytes(usage.limit_bytes)} ({percentLabel(usage)})
              </span>
            </div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/10">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{ width: `${usedRatio}%` }}
              />
            </div>
          </div>
        )}
      </div>

      <SettingRow
        id="setting-export"
        className={styles.exportRow}
        title="Exportar tu información"
        description="Descarga una copia completa en JSON o exporta tareas y cuadernos a Excel (.xlsx). Para tus PDF y subrayados locales usa la copia .zip de abajo."
      >
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="default"
            className="h-auto !min-h-11 whitespace-normal px-3 py-2 text-sm leading-snug"
            disabled={busyExport !== null}
            onClick={() => void runExport("json")}
          >
            {busyExport === "json" ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" />
            )}
            Copia completa (JSON)
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-auto !min-h-11 whitespace-normal px-3 py-2 text-sm leading-snug"
            disabled={busyExport !== null}
            onClick={() => void runExport("tasks")}
          >
            Tareas (.xlsx)
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-auto !min-h-11 whitespace-normal px-3 py-2 text-sm leading-snug"
            disabled={busyExport !== null}
            onClick={() => void runExport("notebooks")}
          >
            Cuadernos (.xlsx)
          </Button>
        </div>
      </SettingRow>

      {exportFeedback && (
        <p
          role="status"
          className="px-3.5 pb-3 text-sm text-emerald-700 dark:text-emerald-300"
        >
          {exportFeedback}
        </p>
      )}
    </SettingsCard>
  );
}
