"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Database,
  Download,
  FileSpreadsheet,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Wifi,
} from "lucide-react";

import { usePlatform } from "@/components/platform-provider";
import { Button } from "@/components/ui/button";
import { adminApi, downloadAdminFile, type FeatureMode, type OperationsHealth } from "@/lib/admin-api";
import { cn } from "@/lib/utils";

const ACCESS_LABELS: Record<FeatureMode, string> = {
  active: "Funcionamiento normal",
  read_only: "Solo lectura",
  maintenance: "En mantenimiento",
  hidden: "Acceso oculto",
};

export function AdminOverviewTab({
  onNavigate,
}: {
  onNavigate: (tab: "users" | "features" | "reports" | "surveys" | "analytics") => void;
}) {
  const { refreshPlatform } = usePlatform();
  const [health, setHealth] = useState<OperationsHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [emergencyReason, setEmergencyReason] = useState("");
  const [emergencyEta, setEmergencyEta] = useState("");
  const [emergencyBusy, setEmergencyBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setHealth(await adminApi.operationsHealth());
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cargar el estado operativo.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleEmergency(mode: "active" | "read_only" | "maintenance") {
    const reason =
      mode === "active"
        ? emergencyReason.trim() || "Restauración normal de la plataforma"
        : emergencyReason.trim();
    if (mode !== "active" && reason.length < 3) {
      setError("Escribe un motivo breve antes de activar el interruptor de emergencia.");
      return;
    }
    setEmergencyBusy(true);
    setError(null);
    setFeedback(null);
    try {
      await adminApi.toggleEmergency({ mode, reason, eta_text: emergencyEta.trim() || null });
      setFeedback(
        mode === "active"
          ? "Plataforma reactivada para todos los alumnos."
          : `Interruptor de emergencia activado (${mode}).`,
      );
      await load();
      await refreshPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar el modo de emergencia.");
    } finally {
      setEmergencyBusy(false);
    }
  }

  async function handleExport(path: string, filename: string) {
    try {
      await downloadAdminFile(path, filename);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al exportar.");
    }
  }

  if (loading && !health) {
    return (
      <div className="flex items-center gap-2 py-12 text-[13px] text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" />
        Cargando resumen operativo…
      </div>
    );
  }

  const isEmergency = health && health.emergency_mode !== "active";

  return (
    <div className="space-y-5">
      {error ? (
        <p role="alert" className="rounded-xl bg-rose-500/10 px-4 py-2.5 text-[13px] text-rose-700 dark:text-rose-300">
          {error}
        </p>
      ) : null}
      {feedback ? (
        <p role="status" className="rounded-xl bg-emerald-500/10 px-4 py-2.5 text-[13px] text-emerald-700 dark:text-emerald-300">
          {feedback}
        </p>
      ) : null}

      {health ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              { label: "Usuarios registrados", value: health.counts.users_total, onClick: () => onNavigate("users") },
              { label: "Activos (7 días)", value: health.counts.users_active_7d, onClick: () => onNavigate("analytics") },
              { label: "Reportes abiertos", value: health.counts.reports_open, onClick: () => onNavigate("reports") },
              { label: "Encuestas activas", value: health.counts.surveys_active, onClick: () => onNavigate("surveys") },
            ].map((card) => (
              <button
                key={card.label}
                type="button"
                onClick={card.onClick}
                className="ws-surface rounded-2xl border border-[var(--ws-border)] p-4 text-left transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"
              >
                <p className="text-[12px] text-muted-foreground">{card.label}</p>
                <p className="mt-1 text-[26px] font-semibold tracking-[-0.03em] text-foreground">
                  {card.value}
                </p>
              </button>
            ))}
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Salud de servicios */}
            <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-foreground">Estado de servicios</h2>
                <Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading}>
                  <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-3 text-[13px]">
                <div className="rounded-xl border border-[var(--ws-border)] bg-black/[0.02] p-3 dark:bg-white/[0.03]">
                  <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <Database className="h-3.5 w-3.5" /> Base de datos
                  </p>
                  <p className="mt-1 font-semibold">{health.db_latency_ms} ms</p>
                </div>
                <div className="rounded-xl border border-[var(--ws-border)] bg-black/[0.02] p-3 dark:bg-white/[0.03]">
                  <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <Wifi className="h-3.5 w-3.5" /> Sockets activos
                  </p>
                  <p className="mt-1 font-semibold">{health.ws_connections}</p>
                </div>
                <div className="rounded-xl border border-[var(--ws-border)] bg-black/[0.02] p-3 dark:bg-white/[0.03]">
                  <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <HardDrive className="h-3.5 w-3.5" /> Almacenamiento ({health.storage_backend})
                  </p>
                  <p className="mt-1 font-semibold">
                    {health.counts.storage_used_mb} / {health.counts.storage_limit_mb} MB
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--ws-border)] bg-black/[0.02] p-3 dark:bg-white/[0.03]">
                  <p className="flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Google Sheets
                  </p>
                  <p className="mt-1 font-semibold">
                    {health.sheets.configured ? "Conectado" : "Pendiente de configurar"}
                  </p>
                </div>
              </div>
              <p className="text-[12px] text-muted-foreground">
                Entorno: <code className="rounded bg-black/[0.05] px-1.5 py-0.5 dark:bg-white/[0.08]">{health.environment}</code> ·
                Cola de limpieza: {health.counts.cleanup_pending} ·
                Verificación en dos pasos {health.admin_require_2fa ? "obligatoria" : "opcional"}
              </p>
            </section>

            {/* Interruptor de emergencia */}
            <section
              className={cn(
                "ws-surface space-y-3 rounded-2xl border p-5",
                isEmergency
                  ? "border-amber-400/50 bg-amber-500/[0.07]"
                  : "border-[var(--ws-border)]",
              )}
            >
              <div className="flex items-center gap-2">
                {isEmergency ? (
                  <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-300" />
                ) : (
                  <ShieldAlert className="h-5 w-5 text-muted-foreground" />
                )}
                <h2 className="text-[15px] font-semibold text-foreground">Interruptor de emergencia</h2>
              </div>
              <p className="text-[12.5px] text-muted-foreground">
                <strong>{ACCESS_LABELS[health.emergency_mode]}.</strong> El modo de emergencia bloquea las operaciones de los alumnos y mantiene disponibles el panel de administración y los reportes.
              </p>
              <input
                type="text"
                value={emergencyReason}
                onChange={(e) => setEmergencyReason(e.target.value)}
                placeholder="Motivo visible para los alumnos…"
                className="w-full rounded-xl border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-ring"
              />
              <input
                type="text"
                value={emergencyEta}
                onChange={(e) => setEmergencyEta(e.target.value)}
                placeholder="Duración estimada (opcional, ej. ~15 min)"
                className="w-full rounded-xl border border-[var(--ws-border)] bg-background/80 px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-ring"
              />
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={emergencyBusy}
                  onClick={() => void handleEmergency("read_only")}
                >
                  Solo lectura global
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={emergencyBusy}
                  onClick={() => void handleEmergency("maintenance")}
                >
                  Mantenimiento global
                </Button>
                {isEmergency ? (
                  <Button
                    size="sm"
                    disabled={emergencyBusy}
                    onClick={() => void handleEmergency("active")}
                  >
                    Restaurar normalidad
                  </Button>
                ) : null}
              </div>
            </section>
          </div>

          {/* Exportaciones e informe semanal */}
          <section className="ws-surface space-y-3 rounded-2xl border border-[var(--ws-border)] p-5">
            <h2 className="text-[15px] font-semibold text-foreground">Exportaciones e informe semanal</h2>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExport("/api/v1/admin/operations/export/users.csv", "atlantium-usuarios.csv")}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> Usuarios CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExport("/api/v1/admin/reports/export.csv", "atlantium-reportes.csv")}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> Reportes CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExport("/api/v1/admin/operations/export/analytics.csv", "atlantium-analiticas.csv")}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> Analíticas CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleExport("/api/v1/admin/operations/export/audit.csv", "atlantium-auditoria.csv")}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> Auditoría CSV
              </Button>
              <Button
                size="sm"
                onClick={() =>
                  void handleExport(
                    "/api/v1/admin/operations/weekly-report?format=markdown",
                    "atlantium-informe-semanal.md",
                  )
                }
              >
                <Download className="mr-1.5 h-3.5 w-3.5" /> Informe semanal (.md)
              </Button>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
