"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CalendarRange,
  Database,
  Download,
  Loader2,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import {
  LEGACY_DATA_CHANGED_EVENT,
  getLegacyDataSummary,
  purgeAllLegacyData,
  recoverVerifiedLegacyTimetable,
  type LegacyDataSummary,
  type LegacyTimetableRecoveryResult,
} from "@/lib/legacy-recovery";
import {
  exportLibraryBackup,
  importLibraryBackup,
  type ExportLibraryBackupResult,
  type ImportLibraryBackupResult,
} from "@/lib/library-backup";
import { getLocalCacheStats, type LocalCacheStats } from "@/lib/local-cache";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./settings-ui";

interface ScopedFeedback {
  ownerId: string;
  tone: "success" | "info" | "error";
  text: string;
}

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

function formatRecoveryMessage(result: LegacyTimetableRecoveryResult): {
  tone: "success" | "info" | "error";
  text: string;
} {
  if (result.status === "corrupt") {
    return {
      tone: "error",
      text:
        result.error ??
        "Los datos del horario antiguo no tienen un formato válido. No se ha modificado ni borrado nada.",
    };
  }
  if (result.status === "aborted") {
    return {
      tone: "info",
      text: "La recuperación se detuvo porque cambió la sesión activa.",
    };
  }
  if (result.status === "error") {
    const prefix =
      result.recovered > 0
        ? `Se ${result.recovered === 1 ? "recuperó 1 franja" : `recuperaron ${result.recovered} franjas`} antes de interrumpirse. `
        : "";
    return {
      tone: "error",
      text: `${prefix}${result.error ?? "No se pudo completar la recuperación del horario."}`,
    };
  }
  if (result.status === "empty") {
    return {
      tone: "info",
      text: "No se encontraron franjas en el horario local antiguo.",
    };
  }

  const parts: string[] = [];
  if (result.recovered > 0) {
    parts.push(
      `Se ${
        result.recovered === 1
          ? "recuperó 1 franja verificada"
          : `recuperaron ${result.recovered} franjas verificadas`
      } en tu horario.`,
    );
    if (result.alreadyPresent > 0) {
      parts.push(
        `${
          result.alreadyPresent === 1
            ? "1 franja verificable ya existía"
            : `${result.alreadyPresent} franjas verificables ya existían`
        } y no se ${result.alreadyPresent === 1 ? "duplicó" : "duplicaron"}.`,
      );
    }
  } else if (result.alreadyPresent > 0) {
    parts.push(
      `${
        result.alreadyPresent === 1
          ? "Tu franja verificable ya estaba"
          : `Tus ${result.alreadyPresent} franjas verificables ya estaban`
      } en tu horario; no se crearon duplicados.`,
    );
  } else {
    parts.push("No se encontró ninguna franja verificable perteneciente a tu cuenta.");
  }

  const quarantined = result.unverifiedQuarantined + result.invalidSkipped;
  if (quarantined > 0) {
    parts.push(
      `${
        quarantined === 1
          ? "Queda 1 franja no verificable en cuarentena."
          : `Quedan ${quarantined} franjas no verificables en cuarentena.`
      }`,
    );
  }

  return {
    tone: result.recovered > 0 ? "success" : "info",
    text: parts.join(" "),
  };
}

function formatBackupExportMessage(result: ExportLibraryBackupResult): {
  tone: "success" | "info" | "error";
  text: string;
} {
  if (result.status === "empty") {
    return {
      tone: "info",
      text:
        result.error ??
        "No tienes libros locales en tu Biblioteca para exportar.",
    };
  }
  if (result.status === "aborted") {
    return {
      tone: "info",
      text: "La exportación se detuvo porque cambió la sesión activa.",
    };
  }
  if (result.status === "error") {
    return {
      tone: "error",
      text:
        result.error ??
        "No se pudo exportar la copia de seguridad de tu Biblioteca.",
    };
  }

  const parts: string[] = [
    `Copia exportada (${pluralize(result.exportedBooks, "libro", "libros")}${
      result.exportedHighlights > 0
        ? ` y ${pluralize(result.exportedHighlights, "subrayado", "subrayados")}`
        : ""
    }).`,
  ];
  if (result.skippedMissingFiles > 0) {
    parts.push(
      `${pluralize(result.skippedMissingFiles, "libro sin archivo PDF disponible se omitió", "libros sin archivo PDF disponible se omitieron")}.`,
    );
  }
  return {
    tone: "success",
    text: parts.join(" "),
  };
}

function formatBackupImportMessage(result: ImportLibraryBackupResult): {
  tone: "success" | "info" | "error";
  text: string;
} {
  if (result.status === "invalid") {
    return {
      tone: "error",
      text:
        result.error ??
        "El archivo seleccionado no es una copia de seguridad válida de Biblioteca.",
    };
  }
  if (result.status === "aborted") {
    return {
      tone: "info",
      text: "La restauración se detuvo porque cambió la sesión activa.",
    };
  }
  if (result.status === "quota") {
    const prefix =
      result.imported > 0
        ? `Se ${result.imported === 1 ? "importó 1 libro" : `importaron ${result.imported} libros`} antes de llenarse el espacio disponible. `
        : "";
    return {
      tone: "error",
      text: `${prefix}${result.error ?? "No queda espacio suficiente en este dispositivo."}`,
    };
  }
  if (result.status === "error") {
    const prefix =
      result.imported > 0
        ? `Se ${result.imported === 1 ? "importó 1 libro" : `importaron ${result.imported} libros`} antes del error. `
        : "";
    return {
      tone: "error",
      text: `${prefix}${result.error ?? "No se pudo restaurar la copia de seguridad."}`,
    };
  }
  if (result.status === "already_present") {
    if (result.alreadyPresent > 0) {
      return {
        tone: "info",
        text: `${
          result.alreadyPresent === 1
            ? "El libro de la copia ya estaba"
            : `Los ${result.alreadyPresent} libros de la copia ya estaban`
        } en tu Biblioteca; no se duplicaron ni se sobrescribieron tus notas ni subrayados.`,
      };
    }
    return {
      tone: "info",
      text: "La copia de seguridad no contenía libros nuevos para restaurar.",
    };
  }

  const parts: string[] = [
    `Se ${
      result.imported === 1
        ? "restauró 1 libro"
        : `restauraron ${result.imported} libros`
    }${
      result.highlightsRestored > 0
        ? ` y ${pluralize(result.highlightsRestored, "subrayado", "subrayados")}`
        : ""
    } en tu Biblioteca.`,
  ];
  if (result.alreadyPresent > 0) {
    parts.push(
      `${
        result.alreadyPresent === 1
          ? "1 libro ya existía"
          : `${result.alreadyPresent} libros ya existían`
      } y se conservó sin sobrescribir.`,
    );
  }
  if (result.skippedInvalid > 0) {
    parts.push(
      `${pluralize(result.skippedInvalid, "entrada no válida se omitió", "entradas no válidas se omitieron")}.`,
    );
  }
  if (result.highlightsFailed > 0) {
    parts.push(
      `No se pudieron guardar ${pluralize(result.highlightsFailed, "subrayado", "subrayados")} por un problema en el almacén local.`,
    );
  }
  return {
    tone: "success",
    text: parts.join(" "),
  };
}

export function LocalStorageStatus() {
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<LocalCacheStats | null>(null);
  const [legacySummary, setLegacySummary] = useState<LegacyDataSummary | null>(null);
  const [recoveringOwnerId, setRecoveringOwnerId] = useState<string | null>(null);
  const [purgingOwnerId, setPurgingOwnerId] = useState<string | null>(null);
  const [confirmPurgeOwnerId, setConfirmPurgeOwnerId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<ScopedFeedback | null>(null);
  const [exportingOwnerId, setExportingOwnerId] = useState<string | null>(null);
  const [importingOwnerId, setImportingOwnerId] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<ScopedFeedback | null>(null);

  const accountId = useAuth().user?.id ?? null;
  const activeAccountIdRef = useRef<string | null>(accountId);
  activeAccountIdRef.current = accountId;
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  const refreshLegacySummary = useCallback(async () => {
    const summary = await getLegacyDataSummary();
    setLegacySummary(summary);
  }, []);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void getLocalCacheStats(accountId ?? undefined).then((data) => {
      if (live) setStats(data);
    });
    return () => {
      live = false;
    };
  }, [accountId, open]);

  useEffect(() => {
    let live = true;
    void getLegacyDataSummary().then((summary) => {
      if (live) setLegacySummary(summary);
    });

    const handleChanged = () => {
      void getLegacyDataSummary().then((summary) => {
        if (live) setLegacySummary(summary);
      });
    };
    window.addEventListener(LEGACY_DATA_CHANGED_EVENT, handleChanged);
    return () => {
      live = false;
      window.removeEventListener(LEGACY_DATA_CHANGED_EVENT, handleChanged);
    };
  }, [accountId]);

  const recovering = Boolean(accountId && recoveringOwnerId === accountId);
  const purging = Boolean(accountId && purgingOwnerId === accountId);
  const visibleFeedback = accountId && feedback?.ownerId === accountId ? feedback : null;
  const showPurgeConfirm = Boolean(accountId && confirmPurgeOwnerId === accountId);
  const hasLegacyData = Boolean(accountId && legacySummary?.hasAny);
  const exportingBackup = Boolean(accountId && exportingOwnerId === accountId);
  const importingBackup = Boolean(accountId && importingOwnerId === accountId);
  const backupBusy = exportingBackup || importingBackup;
  const visibleBackupFeedback =
    accountId && backupFeedback?.ownerId === accountId ? backupFeedback : null;

  async function handleExportLibraryBackup() {
    const ownerId = activeAccountIdRef.current;
    if (!ownerId || backupBusy) return;
    setExportingOwnerId(ownerId);
    setBackupFeedback(null);
    try {
      const result = await exportLibraryBackup(ownerId, {
        isCurrentAccount: () => activeAccountIdRef.current === ownerId,
      });
      if (activeAccountIdRef.current !== ownerId) return;
      setBackupFeedback({ ownerId, ...formatBackupExportMessage(result) });
    } finally {
      setExportingOwnerId((current) => (current === ownerId ? null : current));
    }
  }

  async function handleImportLibraryBackupFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    const ownerId = activeAccountIdRef.current;
    if (!file || !ownerId || backupBusy) return;
    setImportingOwnerId(ownerId);
    setBackupFeedback(null);
    try {
      const result = await importLibraryBackup(ownerId, file, {
        isCurrentAccount: () => activeAccountIdRef.current === ownerId,
      });
      if (activeAccountIdRef.current !== ownerId) return;
      setBackupFeedback({ ownerId, ...formatBackupImportMessage(result) });
      if (open && result.imported > 0) {
        const refreshedStats = await getLocalCacheStats(ownerId);
        if (activeAccountIdRef.current === ownerId) setStats(refreshedStats);
      }
    } finally {
      setImportingOwnerId((current) => (current === ownerId ? null : current));
    }
  }

  async function handleRecoverTimetable() {
    const ownerId = activeAccountIdRef.current;
    if (!ownerId || recovering || purging) return;
    setRecoveringOwnerId(ownerId);
    setFeedback(null);
    try {
      const result = await recoverVerifiedLegacyTimetable(ownerId, {
        isCurrentAccount: () => activeAccountIdRef.current === ownerId,
      });
      if (activeAccountIdRef.current !== ownerId) return;
      const formatted = formatRecoveryMessage(result);
      setFeedback({ ownerId, ...formatted });
      await refreshLegacySummary();
    } finally {
      setRecoveringOwnerId((current) => (current === ownerId ? null : current));
    }
  }

  async function handleConfirmPurge() {
    const ownerId = activeAccountIdRef.current;
    if (!ownerId || purging || recovering) return;
    setPurgingOwnerId(ownerId);
    setFeedback(null);
    try {
      const result = await purgeAllLegacyData();
      if (activeAccountIdRef.current !== ownerId) return;
      setConfirmPurgeOwnerId(null);
      await refreshLegacySummary();
      if (open) {
        const refreshedStats = await getLocalCacheStats(ownerId);
        if (activeAccountIdRef.current === ownerId) setStats(refreshedStats);
      }
      if (result.ok) {
        setFeedback({
          ownerId,
          tone: "success",
          text: "Se han eliminado todos los datos locales antiguos de este dispositivo. Tus datos actuales permanecen intactos.",
        });
      } else {
        setFeedback({
          ownerId,
          tone: "error",
          text: result.error ?? "No se pudieron eliminar todos los datos antiguos.",
        });
      }
    } finally {
      setPurgingOwnerId((current) => (current === ownerId ? null : current));
    }
  }

  const categoryItems: Array<{ key: string; label: string }> = [];
  if (legacySummary) {
    if (legacySummary.pdfs > 0) {
      categoryItems.push({
        key: "pdfs",
        label: pluralize(legacySummary.pdfs, "PDF local", "PDFs locales"),
      });
    }
    if (legacySummary.highlights > 0) {
      categoryItems.push({
        key: "highlights",
        label: pluralize(legacySummary.highlights, "subrayado", "subrayados"),
      });
    } else if (legacySummary.highlightsCorrupt) {
      categoryItems.push({
        key: "highlights-corrupt",
        label: "Subrayados antiguos (formato no legible)",
      });
    }
    if (legacySummary.canvasBoards > 0) {
      categoryItems.push({
        key: "canvas",
        label: pluralize(legacySummary.canvasBoards, "pizarra local", "pizarras locales"),
      });
    }
    if (legacySummary.timetableEntries > 0) {
      categoryItems.push({
        key: "timetable",
        label: pluralize(
          legacySummary.timetableEntries,
          "franja de horario antiguo",
          "franjas de horario antiguo",
        ),
      });
    } else if (legacySummary.timetableCorrupt) {
      categoryItems.push({
        key: "timetable-corrupt",
        label: "Horario antiguo (formato no legible)",
      });
    }
  }

  return (
    <>
      <SettingsCard
        icon={Database}
        title="Almacenamiento local"
        id="setting-local-storage"
        description="Información del navegador o aplicación de escritorio que estás usando."
        collapsible
        onToggle={setOpen}
      >
        {stats ? (
          <dl className="grid gap-2 text-sm">
            <div>
              <dt className="inline font-medium">Registros guardados para esta cuenta </dt>
              <dd className="inline">{stats.entries}</dd>
            </div>
            <div>
              <dt className="inline font-medium">Borradores de Cuadernos </dt>
              <dd className="inline">{stats.drafts}</dd>
            </div>
            <div>
              <dt className="inline font-medium">Uso estimado del sitio </dt>
              <dd className="inline">
                {stats.usageBytes === null
                  ? "No disponible"
                  : new Intl.NumberFormat("es", {
                      maximumFractionDigits: 2,
                      style: "unit",
                      unit: "megabyte",
                    }).format(stats.usageBytes / 1_000_000)}
              </dd>
            </div>
            <div>
              <dt className="inline font-medium">Último registro guardado </dt>
              <dd className="inline">
                {stats.lastSavedAt
                  ? new Date(stats.lastSavedAt).toLocaleString("es")
                  : "Sin copia registrada"}
              </dd>
            </div>
          </dl>
        ) : (
          <p role="status">Consultando almacenamiento…</p>
        )}
      </SettingsCard>

      {accountId ? (
        <SettingsCard
          icon={BookOpen}
          title="Copia de seguridad de Biblioteca"
          id="setting-library-backup"
          description="Exporta y restaura tus PDFs locales, notas, marcapáginas y subrayados en un archivo .zip."
        >
          <div data-library-backup-panel className="space-y-3">
            <p className="text-[12px] leading-5 text-slate-600 dark:text-white/65">
              Tus PDFs, notas, marcapáginas y subrayados viven solo en este dispositivo. Puedes
              exportarlos en un archivo .zip para guardarlos o restaurarlos en otro navegador u
              ordenador.
            </p>

            <input
              ref={backupFileInputRef}
              type="file"
              accept=".zip,application/zip"
              aria-label="Seleccionar archivo .zip de copia de seguridad de Biblioteca"
              className="sr-only"
              onChange={(event) => void handleImportLibraryBackupFile(event)}
              data-library-backup-input
            />

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={backupBusy}
                onClick={() => void handleExportLibraryBackup()}
                className="h-8 px-3 text-[11.5px]"
              >
                {exportingBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {exportingBackup ? "Exportando biblioteca…" : "Exportar biblioteca (.zip)"}
              </Button>

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={backupBusy}
                onClick={() => backupFileInputRef.current?.click()}
                className="h-8 px-3 text-[11.5px]"
              >
                {importingBackup ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Upload className="h-3.5 w-3.5" />
                )}
                {importingBackup ? "Restaurando copia…" : "Restaurar desde copia (.zip)"}
              </Button>
            </div>

            {visibleBackupFeedback && (
              <div
                role="status"
                aria-live="polite"
                data-library-backup-feedback
                className={cn(
                  "flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] leading-4 backdrop-blur-md",
                  visibleBackupFeedback.tone === "success"
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : visibleBackupFeedback.tone === "error"
                      ? "border-rose-300/60 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:text-rose-200"
                      : "border-slate-300/50 bg-slate-100/65 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-white/75",
                )}
              >
                <span className="min-w-0 flex-1">{visibleBackupFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setBackupFeedback(null)}
                  aria-label="Cerrar aviso"
                  className="shrink-0 rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </SettingsCard>
      ) : null}

      {hasLegacyData ? (
        <SettingsCard
          icon={Archive}
          title="Datos locales anteriores"
          id="setting-legacy-data"
          description="Datos guardados en este dispositivo antes de separar el almacenamiento por cuenta."
        >
          <div data-legacy-recovery-panel className="space-y-3">
            <p className="text-[12px] leading-5 text-slate-600 dark:text-white/65">
              Por privacidad permanecen en cuarentena y no se muestran ni se asignan automáticamente
              a ninguna cuenta. Solo se muestra el recuento general por categoría.
            </p>

            {categoryItems.length > 0 && (
              <ul
                aria-label="Resumen agregado de datos antiguos"
                className="flex flex-wrap gap-2"
              >
                {categoryItems.map((item) => (
                  <li
                    key={item.key}
                    className="rounded-lg border border-slate-300/50 bg-white/55 px-2.5 py-1 text-[11.5px] font-medium text-slate-700 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.04] dark:text-white/75"
                  >
                    {item.label}
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {legacySummary?.hasLegacyTimetable && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={recovering || purging}
                  onClick={() => void handleRecoverTimetable()}
                  className="h-8 px-3 text-[11.5px]"
                >
                  {recovering ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CalendarRange className="h-3.5 w-3.5" />
                  )}
                  {recovering ? "Verificando horario…" : "Recuperar horarios verificables"}
                </Button>
              )}

              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={recovering || purging || showPurgeConfirm}
                onClick={() => {
                  setFeedback(null);
                  setConfirmPurgeOwnerId(accountId);
                }}
                className="h-8 border-rose-300/60 px-3 text-[11.5px] text-rose-700 hover:bg-rose-500/10 hover:text-rose-800 dark:border-rose-400/25 dark:text-rose-300 dark:hover:bg-rose-500/15 dark:hover:text-rose-200"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Eliminar datos antiguos del dispositivo
              </Button>
            </div>

            {legacySummary?.hasLegacyTimetable && (
              <p className="text-[11px] leading-4 text-slate-500 dark:text-white/45">
                La recuperación comprueba cada franja con tus asignaturas y tu horario actual. Las
                franjas sin propietario demostrable permanecen en cuarentena sin borrarse.
              </p>
            )}

            {showPurgeConfirm && (
              <div
                role="alertdialog"
                aria-labelledby="legacy-purge-confirm-title"
                aria-describedby="legacy-purge-confirm-desc"
                data-legacy-purge-confirm
                className="space-y-2.5 rounded-xl border border-rose-300/60 bg-rose-50/75 p-3 backdrop-blur-md dark:border-rose-400/25 dark:bg-rose-500/10"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle
                    aria-hidden
                    className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-300"
                  />
                  <div className="min-w-0 space-y-1">
                    <p
                      id="legacy-purge-confirm-title"
                      className="text-[12px] font-semibold text-rose-800 dark:text-rose-200"
                    >
                      Confirmar borrado irreversible
                    </p>
                    <p
                      id="legacy-purge-confirm-desc"
                      className="text-[11.5px] leading-4 text-rose-700/90 dark:text-rose-200/85"
                    >
                      Se eliminarán definitivamente y sin vista previa todos los datos locales
                      antiguos sin propietario asignado en este dispositivo (PDFs, subrayados,
                      pizarras y horario antiguo). Tus datos actuales de todas las cuentas no se
                      tocarán. Esta acción no se puede deshacer.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={purging}
                    onClick={() => setConfirmPurgeOwnerId(null)}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    disabled={purging}
                    onClick={() => void handleConfirmPurge()}
                    className="h-7 px-2.5 text-[11px]"
                  >
                    {purging ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    {purging ? "Eliminando…" : "Sí, eliminar todo definitivamente"}
                  </Button>
                </div>
              </div>
            )}

            {visibleFeedback && (
              <div
                role={visibleFeedback.tone === "error" ? "alert" : "status"}
                aria-live="polite"
                data-legacy-recovery-feedback
                className={cn(
                  "flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] leading-4",
                  visibleFeedback.tone === "success"
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : visibleFeedback.tone === "error"
                      ? "border-rose-300/60 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:text-rose-200"
                      : "border-slate-300/50 bg-slate-100/65 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-white/75",
                )}
              >
                <span className="min-w-0 flex-1">{visibleFeedback.text}</span>
                <button
                  type="button"
                  onClick={() => setFeedback(null)}
                  aria-label="Cerrar aviso"
                  className="shrink-0 rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </SettingsCard>
      ) : visibleFeedback ? (
        <div
          role={visibleFeedback.tone === "error" ? "alert" : "status"}
          aria-live="polite"
          data-legacy-recovery-feedback
          className={cn(
            "flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] leading-5 backdrop-blur-md",
            visibleFeedback.tone === "success"
              ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
              : visibleFeedback.tone === "error"
                ? "border-rose-300/60 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:text-rose-200"
                : "border-slate-300/50 bg-slate-100/65 text-slate-700 dark:border-white/10 dark:bg-white/[0.04] dark:text-white/75",
          )}
        >
          <span className="min-w-0 flex-1">{visibleFeedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Cerrar aviso"
            className="shrink-0 rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}
    </>
  );
}
