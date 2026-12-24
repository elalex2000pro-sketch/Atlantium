"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Bug, CheckCircle2, Info, Loader2, Send, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { WEB_APP_VERSION } from "@/lib/app-update";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { cn } from "@/lib/utils";

type FeedbackCategory = "bug" | "suggestion" | "other";
type FeedbackPlatform = "web" | "desktop";

const MIN_MESSAGE_LENGTH = 10;
const MAX_MESSAGE_LENGTH = 2000;
const AUTO_CLOSE_MS = 1500;

const CATEGORY_OPTIONS: { value: FeedbackCategory; label: string }[] = [
  { value: "bug", label: "Fallo o error" },
  { value: "suggestion", label: "Sugerencia" },
  { value: "other", label: "Otro" },
];

function detectPlatform(): FeedbackPlatform {
  if (typeof window !== "undefined" && Boolean(window.autopilotDesktop)) {
    return "desktop";
  }
  return "web";
}

export function BugReportButton({
  className,
  compact = false,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
}: {
  className?: string;
  compact?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
}) {
  const pathname = usePathname();
  const prefersReducedMotion = useReducedMotion();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const autoCloseTimerRef = useRef<number | null>(null);
  const wasOpenRef = useRef(false);

  const [mounted, setMounted] = useState(false);
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const setOpen = useCallback(
    (next: boolean) => {
      if (!isControlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );
  const [category, setCategory] = useState<FeedbackCategory>("bug");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [platform, setPlatform] = useState<FeedbackPlatform>("web");
  const [route, setRoute] = useState("/");
  const [appVersion, setAppVersion] = useState(WEB_APP_VERSION || "1.8.0");

  useEffect(() => {
    setMounted(true);
    return () => {
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
    };
  }, []);

  const clearAutoCloseTimer = useCallback(() => {
    if (autoCloseTimerRef.current !== null) {
      window.clearTimeout(autoCloseTimerRef.current);
      autoCloseTimerRef.current = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    if (submitting) return;
    clearAutoCloseTimer();
    setOpen(false);
  }, [submitting, clearAutoCloseTimer, setOpen]);

  const handleOpen = useCallback(() => {
    clearAutoCloseTimer();
    setError(null);
    setSubmitted(false);
    setPlatform(detectPlatform());
    setRoute((pathname || "/").slice(0, 200));
    setOpen(true);

    // Intenta leer /version.json para reflejar la versión publicada más reciente.
    void fetch("/version.json", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { version?: unknown } | null) => {
        if (data && typeof data.version === "string" && data.version.trim()) {
          setAppVersion(data.version.trim());
        }
      })
      .catch(() => {
        // Fallback seguro a WEB_APP_VERSION ya inicializado.
      });
  }, [clearAutoCloseTimer, pathname, setOpen]);

  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        triggerRef.current?.focus({ preventScroll: true });
      }
      return;
    }

    setPlatform(detectPlatform());
    setRoute((pathname || "/").slice(0, 200));
    wasOpenRef.current = true;
    const releaseScroll = lockBodyScroll();
    const frame = window.requestAnimationFrame(() => {
      textareaRef.current?.focus({ preventScroll: true });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (submitting) return;
        event.preventDefault();
        handleClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      releaseScroll();
    };
  }, [open, submitting, handleClose]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const cleaned = message.trim();
    if (cleaned.length < MIN_MESSAGE_LENGTH) {
      setError(`Cuéntanos un poco más (mínimo ${MIN_MESSAGE_LENGTH} caracteres).`);
      return;
    }
    if (cleaned.length > MAX_MESSAGE_LENGTH) {
      setError(`El mensaje no puede superar los ${MAX_MESSAGE_LENGTH} caracteres.`);
      return;
    }

    setSubmitting(true);
    setError(null);
    setSubmitted(false);

    try {
      await api.submitFeedback({
        category,
        message: cleaned,
        route,
        app_version: appVersion,
        platform,
      });
      setMessage("");
      setCategory("bug");
      setSubmitted(true);
      clearAutoCloseTimer();
      autoCloseTimerRef.current = window.setTimeout(() => {
        autoCloseTimerRef.current = null;
        setOpen(false);
      }, AUTO_CLOSE_MS);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo enviar tu reporte ahora mismo. Inténtalo de nuevo en unos momentos.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const trimmedLength = message.trim().length;
  const allowMotion = !prefersReducedMotion;

  return (
    <>
      {!hideTrigger ? (
        <Button
          ref={triggerRef}
          type="button"
          variant="ghost"
          size="icon"
          onClick={handleOpen}
          aria-label="Reportar un fallo"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Reportar un fallo"
          data-touch-compact={compact ? "" : undefined}
          className={cn(
            "text-slate-500 hover:bg-slate-200/60 hover:text-slate-800 dark:text-white/50 dark:hover:bg-white/10 dark:hover:text-white",
            className,
          )}
        >
          <Bug className="h-4 w-4" strokeWidth={1.7} />
        </Button>
      ) : null}

      {mounted
        ? createPortal(
            <AnimatePresence>
              {open ? (
                <motion.div
                  key="bug-report-backdrop"
                  initial={allowMotion ? { opacity: 0 } : false}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: allowMotion ? 0.16 : 0 }}
                  onClick={handleClose}
                  className="fixed inset-0 z-[85] flex items-center justify-center bg-slate-950/35 p-3 pb-[calc(var(--mobile-nav-offset)+0.75rem)] backdrop-blur-sm sm:p-4 sm:pb-4"
                >
                  <motion.section
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="bug-report-modal-title"
                    initial={allowMotion ? { opacity: 0, y: 12, scale: 0.98 } : false}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={allowMotion ? { opacity: 0, y: 8, scale: 0.98 } : { opacity: 0 }}
                    transition={{
                      duration: allowMotion ? 0.2 : 0,
                      ease: [0.22, 1, 0.36, 1],
                    }}
                    onClick={(event) => event.stopPropagation()}
                    className="ws-surface max-h-[85dvh] w-full max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-2xl border border-black/[0.08] !bg-white/95 p-5 shadow-xl outline-none backdrop-blur-xl dark:border-white/[0.1] dark:!bg-[#1e1e1e]/95 sm:max-w-md"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary dark:bg-primary/15">
                          <Bug className="h-4 w-4" strokeWidth={1.7} />
                        </span>
                        <div>
                          <h2
                            id="bug-report-modal-title"
                            className="text-[15.5px] font-semibold leading-tight text-slate-900 dark:text-white"
                          >
                            Reportar un fallo
                          </h2>
                          <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-white/55">
                            Envíanos un error o sugerencia sin salir de esta pantalla.
                          </p>
                        </div>
                      </div>
                      <Button
                        ref={closeButtonRef}
                        type="button"
                        variant="ghost"
                        size="icon"
                        data-touch-compact=""
                        disabled={submitting}
                        onClick={handleClose}
                        aria-label="Cerrar"
                        className="h-8 w-8 shrink-0 rounded-[8px] text-slate-500 hover:bg-black/[0.05] hover:text-slate-800 dark:text-white/55 dark:hover:bg-white/[0.08] dark:hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>

                    <form
                      noValidate
                      onSubmit={(event) => void handleSubmit(event)}
                      className="mt-4 space-y-3.5"
                    >
                      <div className="space-y-1.5">
                        <span className="text-[11.5px] font-medium text-slate-700 dark:text-white/75">
                          Tipo de aviso
                        </span>
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de aviso">
                          {CATEGORY_OPTIONS.map((option) => {
                            const active = category === option.value;
                            return (
                              <button
                                key={option.value}
                                type="button"
                                disabled={submitting}
                                aria-pressed={active}
                                onClick={() => {
                                  setCategory(option.value);
                                  if (error) setError(null);
                                }}
                                className={cn(
                                  "rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                                  active
                                    ? "border-black/[0.12] bg-black/[0.08] text-foreground dark:border-white/[0.14] dark:bg-white/[0.14] dark:text-white"
                                    : "border-slate-300/60 bg-white/60 text-slate-600 hover:bg-slate-100/80 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-white/65 dark:hover:bg-white/[0.06]",
                                )}
                              >
                                {option.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="global-feedback-message" className="text-[11.5px]">
                            ¿Qué ha ocurrido?
                          </Label>
                          <span
                            className={cn(
                              "text-[10.5px] tabular-nums",
                              trimmedLength > MAX_MESSAGE_LENGTH
                                ? "text-rose-600 dark:text-rose-300"
                                : "text-slate-400 dark:text-white/35",
                            )}
                          >
                            {trimmedLength} / {MAX_MESSAGE_LENGTH}
                          </span>
                        </div>
                        <textarea
                          ref={textareaRef}
                          id="global-feedback-message"
                          rows={4}
                          value={message}
                          onChange={(event) => {
                            setMessage(event.target.value);
                            if (error) setError(null);
                            if (submitted) setSubmitted(false);
                          }}
                          placeholder="Describe brevemente qué estabas haciendo y qué ha fallado (mínimo 10 caracteres)."
                          disabled={submitting}
                          className="w-full max-w-full resize-none rounded-xl border border-slate-300/70 bg-white/80 px-3 py-2 text-[12.5px] leading-5 text-slate-800 placeholder:text-slate-400 focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-ring/20 disabled:opacity-60 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/90 dark:placeholder:text-white/30"
                        />
                      </div>

                      <div className="flex items-start gap-2 rounded-lg border border-slate-200/70 bg-slate-100/60 px-2.5 py-2 text-[10.5px] leading-4 text-slate-600 dark:border-white/[0.06] dark:bg-white/[0.025] dark:text-white/50">
                        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-white/40" />
                        <p className="min-w-0">
                          Se adjuntarán automáticamente solo estos datos técnicos mínimos: versión (
                          <span className="font-medium">{appVersion}</span>), plataforma (
                          <span className="font-medium">
                            {platform === "desktop" ? "Escritorio" : "Web"}
                          </span>
                          ) y pantalla actual (<span className="font-mono text-[10px]">{route}</span>). No
                          se incluyen contraseñas ni apuntes.
                        </p>
                      </div>

                      {error && (
                        <p
                          role="alert"
                          className="rounded-lg border border-rose-300/60 bg-rose-500/10 px-3 py-2 text-[11px] leading-4 text-rose-700 dark:border-rose-400/25 dark:text-rose-200"
                        >
                          {error}
                        </p>
                      )}

                      {submitted && (
                        <p
                          role="status"
                          className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11px] leading-4 text-emerald-700 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          Gracias, hemos recibido tu reporte.
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={submitting}
                          onClick={handleClose}
                          className="h-8 px-2.5 text-[11.5px]"
                        >
                          {submitted ? "Cerrar" : "Cancelar"}
                        </Button>
                        {!submitted && (
                          <Button
                            type="submit"
                            size="sm"
                            disabled={submitting}
                            className="h-8 px-3 text-[11.5px]"
                          >
                            {submitting ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Send className="h-3.5 w-3.5" />
                            )}
                            {submitting ? "Enviando…" : "Enviar reporte"}
                          </Button>
                        )}
                      </div>
                    </form>
                  </motion.section>
                </motion.div>
              ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}
    </>
  );
}
