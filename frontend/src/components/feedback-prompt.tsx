"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, Loader2, MessageSquareHeart, Send, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { WEB_APP_VERSION } from "@/lib/app-update";
import {
  dismissFeedbackPrompt,
  isExcludedFeedbackRoute,
  markFeedbackPromptSubmitted,
  optOutFeedbackPrompt,
  recordFeedbackSession,
  shouldShowFeedbackPrompt,
} from "@/lib/feedback-prompt";
import { hasCompletedOnboarding } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

const MIN_MESSAGE_LENGTH = 10;
const MAX_MESSAGE_LENGTH = 2000;
const SHOW_DELAY_MS = 2500;
const AUTO_HIDE_MS = 1600;

function detectPlatform(): "web" | "desktop" {
  if (typeof window !== "undefined" && Boolean(window.autopilotDesktop)) {
    return "desktop";
  }
  return "web";
}

export function FeedbackPrompt({
  userId,
  reduceMotion = false,
}: {
  userId: string;
  reduceMotion?: boolean;
}) {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const autoHideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (autoHideTimerRef.current !== null) {
        window.clearTimeout(autoHideTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    recordFeedbackSession(userId);
  }, [userId]);

  useEffect(() => {
    if (!userId || isExcludedFeedbackRoute(pathname)) {
      setVisible(false);
      return;
    }
    const timer = window.setTimeout(() => {
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const eligible = shouldShowFeedbackPrompt({
        userId,
        pathname,
        onboardingCompleted: hasCompletedOnboarding(),
      });
      if (eligible) setVisible(true);
    }, SHOW_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [pathname, userId]);

  const handleLater = useCallback(() => {
    if (submitting) return;
    dismissFeedbackPrompt(userId);
    setVisible(false);
    setExpanded(false);
    setError(null);
  }, [submitting, userId]);

  const handleOptOut = useCallback(() => {
    if (submitting) return;
    optOutFeedbackPrompt(userId);
    setVisible(false);
    setExpanded(false);
    setError(null);
  }, [submitting, userId]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      handleLater();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleLater, visible]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = message.trim();
    if (cleaned.length < MIN_MESSAGE_LENGTH) {
      setError(`Escribe al menos ${MIN_MESSAGE_LENGTH} caracteres.`);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await api.submitFeedback({
        category: "suggestion",
        message: cleaned,
        route: (pathname || "/").slice(0, 200),
        app_version: WEB_APP_VERSION || "1.8.0",
        platform: detectPlatform(),
      });
      markFeedbackPromptSubmitted(userId);
      setMessage("");
      setSubmitted(true);
      if (autoHideTimerRef.current !== null) {
        window.clearTimeout(autoHideTimerRef.current);
      }
      autoHideTimerRef.current = window.setTimeout(() => {
        autoHideTimerRef.current = null;
        setVisible(false);
        setExpanded(false);
        setSubmitted(false);
      }, AUTO_HIDE_MS);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar ahora. Inténtalo más tarde.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {visible ? (
        <motion.aside
          key="feedback-prompt"
          role="region"
          aria-label="Pregunta opcional de opinión"
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.98 }}
          transition={{ duration: reduceMotion ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          className={cn(
            "fixed right-4 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-[var(--ws-border)] bg-background/85 p-3.5 shadow-lg backdrop-blur-xl",
            "bottom-[calc(var(--mobile-nav-offset)+0.75rem)] md:bottom-5",
          )}
        >
          {submitted ? (
            <div className="flex items-center gap-2.5 py-1 text-sm font-medium text-foreground">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden />
              <span>¡Gracias por tu opinión!</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
                    <MessageSquareHeart className="h-4 w-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold leading-snug text-foreground">
                      ¿Qué mejorarías en Atlantium?
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Opcional · nos ayuda a priorizar el piloto.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLater}
                  aria-label="Cerrar por ahora"
                  className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/[0.08]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>

              {expanded ? (
                <form onSubmit={handleSubmit} className="space-y-2">
                  <label htmlFor="feedback-prompt-input" className="sr-only">
                    Tu sugerencia opcional
                  </label>
                  <textarea
                    id="feedback-prompt-input"
                    value={message}
                    onChange={(event) => {
                      setMessage(event.target.value);
                      if (error) setError(null);
                    }}
                    maxLength={MAX_MESSAGE_LENGTH}
                    rows={3}
                    placeholder="Cuéntanos qué echas en falta o qué resulta incómodo…"
                    className="w-full resize-none rounded-xl border border-[var(--ws-border)] bg-background/70 px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  {error ? (
                    <p role="alert" className="text-xs text-destructive">
                      {error}
                    </p>
                  ) : null}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] tabular-nums text-muted-foreground">
                      {message.trim().length}/{MAX_MESSAGE_LENGTH}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={handleLater} disabled={submitting}>
                        Más tarde
                      </Button>
                      <Button type="submit" size="sm" className="h-7 gap-1 px-2.5 text-xs" disabled={submitting}>
                        {submitting ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Send className="h-3 w-3" aria-hidden />}
                        Enviar
                      </Button>
                    </div>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={handleOptOut}
                    className="text-[11px] text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    No volver a mostrar
                  </button>
                  <div className="flex items-center gap-1.5">
                    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={handleLater}>
                      Más tarde
                    </Button>
                    <Button type="button" size="sm" className="h-7 px-2.5 text-xs" onClick={() => setExpanded(true)}>
                      Opinar
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </motion.aside>
      ) : null}
    </AnimatePresence>
  );
}
