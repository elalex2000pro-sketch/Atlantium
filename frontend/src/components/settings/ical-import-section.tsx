"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Link2,
  Loader2,
  Upload,
  X,
} from "lucide-react";

import { SettingsCard } from "@/components/settings/settings-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

const MAX_ICS_FILE_BYTES = 2 * 1024 * 1024; // 2 MiB
const GOOGLE_CALENDAR_SETTINGS_URL = "https://calendar.google.com/calendar/u/0/r/settings";

interface GoogleClassroomNoticeModalProps {
  open: boolean;
  busy?: boolean;
  onClose: () => void;
  onContinueGoogle: () => void;
  onUseManualIcal: () => void;
}

export function GoogleClassroomNoticeModal({
  open,
  busy = false,
  onClose,
  onContinueGoogle,
  onUseManualIcal,
}: GoogleClassroomNoticeModalProps) {
  const [mounted, setMounted] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const prefersReducedMotion = useReducedMotion();
  const allowMotion = !prefersReducedMotion;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    const frameId = window.requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.cancelAnimationFrame(frameId);
    };
  }, [open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <motion.div
          key="google-classroom-notice-backdrop"
          initial={allowMotion ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: allowMotion ? 0.16 : 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/35 p-3 pb-[calc(var(--mobile-nav-offset)+0.75rem)] backdrop-blur-sm sm:p-4 sm:pb-4"
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-labelledby="google-classroom-notice-title"
            initial={allowMotion ? { opacity: 0, y: 12, scale: 0.98 } : false}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={allowMotion ? { opacity: 0, y: 8, scale: 0.98 } : { opacity: 0 }}
            transition={{
              duration: allowMotion ? 0.2 : 0,
              ease: [0.22, 1, 0.36, 1],
            }}
            onClick={(event) => event.stopPropagation()}
            className="ws-surface max-h-[85dvh] w-full max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-black/[0.08] !bg-white/95 p-5 shadow-xl outline-none backdrop-blur-xl dark:border-white/[0.1] dark:!bg-[#181b22]/95 sm:max-w-md"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                  <AlertCircle className="h-4 w-4" strokeWidth={1.8} />
                </span>
                <h2
                  id="google-classroom-notice-title"
                  className="text-[15px] font-semibold leading-tight text-slate-900 dark:text-white"
                >
                  Antes de conectar Google Classroom
                </h2>
              </div>
              <Button
                ref={closeButtonRef}
                type="button"
                variant="ghost"
                size="icon"
                onClick={onClose}
                aria-label="Cerrar aviso"
                className="h-7 w-7 shrink-0 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-white/55 dark:hover:bg-white/10 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="mt-3.5 space-y-2.5 text-[12.5px] leading-relaxed text-slate-600 dark:text-white/75">
              <p>
                Algunos institutos bloquean la conexión automática con Google. Si al iniciar sesión
                te aparece un aviso de acceso bloqueado por tu administrador, vuelve a esta pantalla
                y usa el método manual con calendario (.ics).
              </p>
              <p className="rounded-xl border border-black/[0.06] bg-black/[0.025] px-3 py-2 text-[11.5px] text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-white/65">
                Con el método manual solo necesitas pegar el enlace de tu calendario o subir un
                archivo <span className="font-medium text-slate-800 dark:text-white">.ics</span>, sin
                permisos de administrador.
              </p>
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onUseManualIcal}
                className="h-9 justify-center text-[12px]"
              >
                <CalendarPlus className="h-3.5 w-3.5" />
                Usar método manual (.ics)
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={onContinueGoogle}
                disabled={busy}
                className="h-9 justify-center text-[12px]"
              >
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="h-3.5 w-3.5" />
                )}
                Continuar con Google
              </Button>
            </div>
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

interface IcalImportSectionProps {
  id?: string;
  sectionRef?: RefObject<HTMLDivElement>;
  highlighted?: boolean;
  onImported?: () => void;
}

function formatImportSummary(result: {
  imported: number;
  already_present: number;
  skipped_past: number;
  total_found: number;
}): string {
  if (result.total_found === 0) {
    return "El calendario es válido, pero no contenía entregas para importar.";
  }

  let mainText: string;
  if (result.imported > 0) {
    const importedLabel =
      result.imported === 1 ? "Se importó 1 entrega nueva" : `Se importaron ${result.imported} entregas nuevas`;
    if (result.already_present > 0) {
      const existingLabel =
        result.already_present === 1
          ? "1 ya existía en tu Planificador"
          : `${result.already_present} ya existían en tu Planificador`;
      mainText = `${importedLabel} (${existingLabel}).`;
    } else {
      mainText = `${importedLabel} en tu Planificador.`;
    }
  } else if (result.already_present > 0) {
    mainText =
      result.already_present === 1
        ? "La entrega de este calendario ya existía en tu Planificador."
        : `Todas las entregas ya existían en tu Planificador (${result.already_present} comprobadas).`;
  } else {
    mainText = "No se encontraron entregas nuevas para importar.";
  }

  if (result.skipped_past > 0) {
    const skippedLabel =
      result.skipped_past === 1
        ? "Se omitió 1 entrega antigua de hace más de 30 días."
        : `Se omitieron ${result.skipped_past} entregas antiguas de hace más de 30 días.`;
    return `${mainText} ${skippedLabel}`;
  }

  return mainText;
}

export function IcalImportSection({
  id = "setting-ical-import",
  sectionRef,
  highlighted = false,
  onImported,
}: IcalImportSectionProps) {
  const [url, setUrl] = useState("");
  const [busyMode, setBusyMode] = useState<"url" | "file" | null>(null);
  const [guideOpen, setGuideOpen] = useState(true);
  const [feedback, setFeedback] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const busy = busyMode !== null;

  async function handleUrlSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = url.trim();
    if (!cleaned) {
      setFeedback({
        tone: "error",
        text: "Pega primero el enlace secreto de tu calendario (.ics).",
      });
      return;
    }
    if (!cleaned.toLowerCase().startsWith("https://")) {
      setFeedback({
        tone: "error",
        text: "El enlace debe empezar por https:// para importarlo de forma segura.",
      });
      return;
    }

    setBusyMode("url");
    setFeedback(null);
    try {
      const result = await api.importIcal({ url: cleaned });
      setFeedback({
        tone: "success",
        text: formatImportSummary(result),
      });
      if (result.imported > 0) {
        onImported?.();
      }
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof ApiError
            ? err.message
            : "No se pudo importar el calendario desde ese enlace.",
      });
    } finally {
      setBusyMode(null);
    }
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (file.size > MAX_ICS_FILE_BYTES) {
      setFeedback({
        tone: "error",
        text: "El archivo supera el tamaño máximo permitido (2 MB).",
      });
      return;
    }

    setBusyMode("file");
    setFeedback(null);
    try {
      const content = await file.text();
      if (!content.trim()) {
        setFeedback({
          tone: "error",
          text: "El archivo seleccionado está vacío.",
        });
        return;
      }
      const result = await api.importIcal({ ics_content: content });
      setFeedback({
        tone: "success",
        text: formatImportSummary(result),
      });
      if (result.imported > 0) {
        onImported?.();
      }
    } catch (err) {
      setFeedback({
        tone: "error",
        text:
          err instanceof ApiError
            ? err.message
            : "No se pudo leer o importar el archivo .ics seleccionado.",
      });
    } finally {
      setBusyMode(null);
    }
  }

  return (
    <div
      ref={sectionRef}
      className={cn(
        "rounded-2xl transition-shadow duration-300",
        highlighted && "ring-2 ring-[#0a84ff]/45 ring-offset-2 ring-offset-transparent",
      )}
    >
      <SettingsCard
        id={id}
        icon={CalendarPlus}
        title="Importar calendario (.ics)"
        description="Alternativa manual si tu instituto bloquea Google Classroom, o para traer entregas desde Google Calendar, Moodle u Outlook."
      >
        <div className="space-y-3.5">
          <div className="rounded-xl border border-black/[0.06] bg-black/[0.02] p-3 dark:border-white/[0.08] dark:bg-white/[0.03]">
            <button
              type="button"
              onClick={() => setGuideOpen((prev) => !prev)}
              aria-expanded={guideOpen}
              className="flex w-full items-center justify-between gap-2 text-left text-[11.5px] font-medium text-slate-800 dark:text-white/90"
            >
              <span>Cómo obtener tu calendario en 3 pasos</span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform dark:text-white/50",
                  guideOpen && "rotate-180",
                )}
              />
            </button>

            {guideOpen && (
              <div className="mt-2.5 space-y-2.5">
                <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-4 text-slate-600 dark:text-white/65">
                  <li>
                    Abre los ajustes de tu calendario (Google Calendar, Moodle o Outlook) y entra en
                    el calendario de tus clases.
                  </li>
                  <li>
                    Copia la <span className="font-medium text-slate-800 dark:text-white/90">dirección secreta en formato iCal</span>{" "}
                    o descarga el archivo <span className="font-medium text-slate-800 dark:text-white/90">.ics</span>.
                  </li>
                  <li>
                    Pega ese enlace abajo o sube el archivo para añadir tus entregas al Planificador.
                  </li>
                </ol>
                <div>
                  <Button variant="outline" size="sm" className="h-7 px-2.5 text-[11px]" asChild>
                    <a
                      href={GOOGLE_CALENDAR_SETTINGS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Abrir ajustes de Google Calendar
                    </a>
                  </Button>
                </div>
              </div>
            )}
          </div>

          <form onSubmit={handleUrlSubmit} noValidate className="space-y-2">
            <Label htmlFor="ical-secret-url" className="text-[11px]">
              Opción 1: pegar enlace secreto (.ics)
            </Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <Link2
                  aria-hidden
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-white/35"
                />
                <Input
                  id="ical-secret-url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  disabled={busy}
                  className="h-8 pl-8 text-[12px]"
                />
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={busy}
                className="h-8 shrink-0 px-3 text-[11.5px]"
              >
                {busyMode === "url" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CalendarPlus className="h-3.5 w-3.5" />
                )}
                {busyMode === "url" ? "Importando..." : "Importar entregas"}
              </Button>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="space-y-0.5">
              <p className="text-[11px] font-medium text-slate-800 dark:text-white/85">
                Opción 2: subir archivo desde tu dispositivo
              </p>
              <p className="text-[10.5px] text-slate-500 dark:text-white/45">
                Formato compatible: .ics (máximo 2 MB). No duplica entregas ya guardadas.
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ics,text/calendar"
              onChange={(event) => void handleFileChange(event)}
              className="hidden"
              aria-label="Seleccionar archivo .ics"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className="h-8 shrink-0 px-3 text-[11.5px]"
            >
              {busyMode === "file" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              {busyMode === "file" ? "Importando..." : "Subir archivo .ics"}
            </Button>
          </div>

          {feedback && (
            <div
              role={feedback.tone === "error" ? "alert" : "status"}
              aria-live="polite"
              className={cn(
                "flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] leading-4",
                feedback.tone === "success"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                  : "border-destructive/30 bg-destructive/10 text-destructive",
              )}
            >
              {feedback.tone === "success" ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              ) : (
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}
        </div>
      </SettingsCard>
    </div>
  );
}
