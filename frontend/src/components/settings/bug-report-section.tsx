"use client";

import { useEffect, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Bug, CheckCircle2, Info, Loader2, Send } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { WEB_APP_VERSION } from "@/lib/app-update";
import { cn } from "@/lib/utils";
import { SettingsCard } from "./settings-ui";

type FeedbackCategory = "bug" | "suggestion" | "other";
type FeedbackPlatform = "web" | "desktop";

const MIN_MESSAGE_LENGTH = 10;
const MAX_MESSAGE_LENGTH = 2000;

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

function detectRoute(): string {
  if (typeof window !== "undefined" && window.location?.pathname) {
    return window.location.pathname.slice(0, 200);
  }
  return "/settings";
}

export function BugReportSection() {
  const prefersReducedMotion = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<FeedbackCategory>("bug");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [platform, setPlatform] = useState<FeedbackPlatform>("web");
  const [route, setRoute] = useState("/settings");

  const appVersion = WEB_APP_VERSION || "1.8.0";

  useEffect(() => {
    setPlatform(detectPlatform());
    setRoute(detectRoute());
  }, []);

  const trimmedLength = message.trim().length;

  function toggleOpen() {
    if (busy) return;
    setOpen((prev) => !prev);
    setError(null);
    if (!open) {
      setSubmitted(false);
      setPlatform(detectPlatform());
      setRoute(detectRoute());
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;

    const cleaned = message.trim();
    if (cleaned.length < MIN_MESSAGE_LENGTH) {
      setError(`Cuéntanos un poco más (mínimo ${MIN_MESSAGE_LENGTH} caracteres).`);
      return;
    }
    if (cleaned.length > MAX_MESSAGE_LENGTH) {
      setError(`El mensaje no puede superar los ${MAX_MESSAGE_LENGTH} caracteres.`);
      return;
    }

    const currentPlatform = detectPlatform();
    const currentRoute = detectRoute();

    setBusy(true);
    setError(null);
    setSubmitted(false);
    try {
      await api.submitFeedback({
        category,
        message: cleaned,
        route: currentRoute,
        app_version: appVersion,
        platform: currentPlatform,
      });
      setMessage("");
      setCategory("bug");
      setSubmitted(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No se pudo enviar tu reporte ahora mismo. Inténtalo de nuevo en unos momentos.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsCard
      icon={Bug}
      id="setting-feedback"
      title="Reportar un fallo"
      description="Avísanos si algo no funciona bien o envíanos una sugerencia sin salir de la app."
      action={
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={toggleOpen}
          disabled={busy}
          aria-expanded={open}
          data-feedback-toggle="true"
          className="h-7 px-2.5 text-[11px]"
        >
          <Bug className="h-3.5 w-3.5" />
          {open ? "Cerrar" : "Reportar un fallo"}
        </Button>
      }
    >
      <div className="max-w-full space-y-3">
        {!open && submitted && (
          <p
            role="status"
            data-feedback-success="true"
            className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11.5px] leading-4 text-emerald-700 dark:text-emerald-300"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            Gracias, hemos recibido tu reporte.
          </p>
        )}

        <AnimatePresence initial={false}>
          {open && (
            <motion.form
              key="feedback-form"
              noValidate
              initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.16 }}
              onSubmit={(event) => void handleSubmit(event)}
              className="max-w-full space-y-3 rounded-xl border border-slate-200/80 bg-white/55 p-3.5 backdrop-blur-md dark:border-white/[0.08] dark:bg-white/[0.03]"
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
                        disabled={busy}
                        aria-pressed={active}
                        onClick={() => {
                          setCategory(option.value);
                          if (error) setError(null);
                        }}
                        className={cn(
                          "rounded-lg border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                          active
                            ? "border-[#0a84ff]/45 bg-[#0a84ff]/12 text-[#0b63c7] dark:border-[#0a84ff]/40 dark:bg-[#0a84ff]/20 dark:text-[#9dcaff]"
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
                  <Label htmlFor="feedback-message" className="text-[11.5px]">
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
                  id="feedback-message"
                  rows={4}
                  value={message}
                  onChange={(event) => {
                    setMessage(event.target.value);
                    if (error) setError(null);
                    if (submitted) setSubmitted(false);
                  }}
                  placeholder="Describe brevemente qué estabas haciendo y qué ha fallado (mínimo 10 caracteres)."
                  disabled={busy}
                  data-feedback-message="true"
                  className="w-full max-w-full resize-y rounded-xl border border-slate-300/70 bg-white/80 px-3 py-2 text-[12.5px] leading-5 text-slate-800 placeholder:text-slate-400 focus:border-[#0a84ff]/60 focus:outline-none focus:ring-2 focus:ring-[#0a84ff]/20 disabled:opacity-60 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/90 dark:placeholder:text-white/30"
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
                  ) y ruta actual (<span className="font-mono text-[10px]">{route}</span>). No se
                  incluyen contraseñas ni apuntes.
                </p>
              </div>

              {error && (
                <p
                  role="alert"
                  data-feedback-error="true"
                  className="rounded-lg border border-rose-300/60 bg-rose-500/10 px-3 py-2 text-[11px] leading-4 text-rose-700 dark:border-rose-400/25 dark:text-rose-200"
                >
                  {error}
                </p>
              )}

              {submitted && (
                <p
                  role="status"
                  data-feedback-success="true"
                  className="flex items-center gap-2 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11px] leading-4 text-emerald-700 dark:text-emerald-300"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Gracias, hemos recibido tu reporte.
                </p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  disabled={busy}
                  data-feedback-submit="true"
                  className="h-8 px-3 text-[11.5px]"
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Send className="h-3.5 w-3.5" />
                  )}
                  {busy ? "Enviando…" : "Enviar reporte"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={toggleOpen}
                  className="h-8 px-2.5 text-[11.5px]"
                >
                  Cancelar
                </Button>
              </div>
            </motion.form>
          )}
        </AnimatePresence>
      </div>
    </SettingsCard>
  );
}
