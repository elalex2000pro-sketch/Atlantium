"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Sparkles, X } from "lucide-react";

import { SurveyCard } from "@/components/surveys/survey-card";
import type { SurveyPublic } from "@/lib/admin-api";
import { lockBodyScroll } from "@/lib/scroll-lock";

interface SurveyEntryModalProps {
  survey: SurveyPublic | null;
  onCompleted: (surveyId: string, action: "answered" | "skipped") => void;
  onCloseTemporary: (surveyId: string) => void;
}

/**
 * Ventana emergente Liquid Glass para encuestas activas al entrar en la app.
 * Descartable con Escape, X o «Omitir» (al responder u omitir no se repite).
 */
export function SurveyEntryModal({
  survey,
  onCompleted,
  onCloseTemporary,
}: SurveyEntryModalProps) {
  const [mounted, setMounted] = useState(false);
  const reduced = useReducedMotion();

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!survey) return;
    const unlock = lockBodyScroll();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseTemporary(survey.id);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      unlock();
    };
  }, [survey, onCloseTemporary]);

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {survey ? (
        <div
          key="survey-entry-overlay"
          className="fixed inset-0 z-[95] flex items-center justify-center p-4"
          role="presentation"
        >
          <motion.div
            key="survey-entry-backdrop"
            initial={reduced ? { opacity: 1 } : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.18 }}
            onClick={() => onCloseTemporary(survey.id)}
            className="absolute inset-0 bg-slate-950/45 backdrop-blur-sm dark:bg-black/65"
            aria-hidden
          />

          <motion.div
            key={`survey-entry-dialog-${survey.id}`}
            role="dialog"
            aria-modal="true"
            aria-label={survey.title}
            initial={reduced ? false : { opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="ws-surface relative z-10 max-h-[85dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-3xl border border-black/[0.08] bg-white/95 p-5 shadow-2xl backdrop-blur-2xl dark:border-white/[0.12] dark:bg-[#1e1e20]/95"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2.5 py-1 text-[11.5px] font-medium text-primary">
                <Sparkles className="h-3.5 w-3.5" />
                Encuesta rápida
              </span>
              <button
                type="button"
                onClick={() => onCloseTemporary(survey.id)}
                aria-label="Cerrar encuesta"
                className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <SurveyCard
              compact
              survey={survey}
              onCompleted={(id, action) => {
                window.setTimeout(() => onCompleted(id, action), 450);
              }}
            />
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
