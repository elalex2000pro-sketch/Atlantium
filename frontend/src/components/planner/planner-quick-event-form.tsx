"use client";

import type * as React from "react";
import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { selectClass } from "@/lib/planner";
import { lockBodyScroll } from "@/lib/scroll-lock";
import type { Course } from "@/lib/types";
import { cn } from "@/lib/utils";

export type QuickEventType = "exam" | "task" | "important_date";

const QUICK_EVENT_TABS: { id: QuickEventType; label: string }[] = [
  { id: "exam", label: "Examen" },
  { id: "task", label: "Tarea" },
  { id: "important_date", label: "Fecha importante" },
];

type Props = {
  open: boolean;
  onClose: () => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  allowMotion: boolean;
  motionDuration: number;
  setQuickType: Dispatch<SetStateAction<QuickEventType>>;
  quickType: QuickEventType;
  addQuickEvent: (event: React.FormEvent) => Promise<void>;
  quickTitleRef: RefObject<HTMLInputElement>;
  quickTitle: string;
  setQuickTitle: Dispatch<SetStateAction<string>>;
  quickDate: string;
  setQuickDate: Dispatch<SetStateAction<string>>;
  quickTime: string;
  setQuickTime: Dispatch<SetStateAction<string>>;
  quickCourseId: string;
  setQuickCourseId: Dispatch<SetStateAction<string>>;
  courses: Course[];
  quickNotes: string;
  setQuickNotes: Dispatch<SetStateAction<string>>;
  quickBusy: boolean;
};

export function PlannerQuickEventForm({
  open,
  onClose,
  triggerRef,
  allowMotion,
  motionDuration,
  setQuickType,
  quickType,
  addQuickEvent,
  quickTitleRef,
  quickTitle,
  setQuickTitle,
  quickDate,
  setQuickDate,
  quickTime,
  setQuickTime,
  quickCourseId,
  setQuickCourseId,
  courses,
  quickNotes,
  setQuickNotes,
  quickBusy,
}: Props) {
  const dialogRef = useRef<HTMLElement>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        wasOpenRef.current = false;
        triggerRef?.current?.focus({ preventScroll: true });
      }
      return;
    }

    wasOpenRef.current = true;
    const releaseScroll = lockBodyScroll();
    const frame = window.requestAnimationFrame(() => {
      quickTitleRef.current?.focus({ preventScroll: true });
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const items = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((item) => item.getClientRects().length > 0);
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      if (
        event.shiftKey
          ? document.activeElement === first || document.activeElement === dialogRef.current
          : document.activeElement === last
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("keydown", onKeyDown);
      releaseScroll();
    };
  }, [open, onClose, quickTitleRef, triggerRef]);

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="planner-quick-event-backdrop"
          initial={allowMotion ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          exit={allowMotion ? { opacity: 0 } : { opacity: 0 }}
          transition={{ duration: allowMotion ? motionDuration * 0.85 : 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/35 p-3 pb-[calc(var(--mobile-nav-offset)+0.75rem)] backdrop-blur-sm sm:p-4 sm:pb-4"
        >
          <motion.section
            ref={dialogRef}
            id="planner-quick-event"
            role="dialog"
            aria-modal="true"
            aria-labelledby="planner-quick-event-title"
            tabIndex={-1}
            initial={allowMotion ? { opacity: 0, y: 12, scale: 0.98 } : false}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={allowMotion ? { opacity: 0, y: 8, scale: 0.98 } : { opacity: 0 }}
            transition={{ duration: allowMotion ? motionDuration : 0, ease: [0.22, 1, 0.36, 1] }}
            onClick={(event) => event.stopPropagation()}
            className="ws-surface max-h-[85dvh] w-full max-w-[calc(100vw-1.5rem)] overflow-y-auto !bg-white/95 p-5 shadow-lg outline-none dark:!bg-[#202020]/95 sm:max-w-md"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="planner-quick-event-title"
                  className="text-[17px] font-semibold tracking-[-0.02em] text-[#1f1f1d] dark:text-[#eeeeec]"
                >
                  Añadir al calendario
                </h2>
                <p className="mt-0.5 text-[12px] text-[#787774] dark:text-[#8f8e8a]">
                  Crea un examen, una tarea o una fecha señalada.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                data-touch-compact=""
                onClick={onClose}
                aria-label="Cerrar formulario de evento"
                className="h-8 w-8 rounded-[7px] text-[#787774] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:text-[#eeeeec]"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="mt-3.5 grid grid-cols-3 gap-0.5 rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]">
              {QUICK_EVENT_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-touch-compact=""
                  onClick={() => setQuickType(tab.id)}
                  aria-pressed={quickType === tab.id}
                  className={cn(
                    "rounded-[5px] px-2 py-1.5 text-[11.5px] font-medium transition-colors",
                    quickType === tab.id
                      ? "bg-white text-[#1f1f1d] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-[#2a2a28] dark:text-[#eeeeec]"
                      : "text-[#787774] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:text-[#eeeeec]",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <form onSubmit={addQuickEvent} className="mt-3.5 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="quick-event-title">Título</Label>
                <Input
                  id="quick-event-title"
                  ref={quickTitleRef}
                  value={quickTitle}
                  onChange={(event) => setQuickTitle(event.target.value)}
                  placeholder={
                    quickType === "exam"
                      ? "Examen de Redes"
                      : quickType === "task"
                        ? "Entregar práctica"
                        : "Matrícula, defensa, aviso..."
                  }
                  maxLength={300}
                />
              </div>

              <div className={cn("grid gap-2.5", quickType === "task" && "grid-cols-2")}>
                <div className="space-y-1.5">
                  <Label htmlFor="quick-event-date">Fecha</Label>
                  <Input
                    id="quick-event-date"
                    type="date"
                    value={quickDate}
                    onChange={(event) => setQuickDate(event.target.value)}
                    required
                    className="tabular"
                  />
                </div>
                {quickType === "task" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="quick-event-time">Hora</Label>
                    <Input
                      id="quick-event-time"
                      type="time"
                      value={quickTime}
                      onChange={(event) => setQuickTime(event.target.value)}
                      className="tabular"
                    />
                  </div>
                )}
              </div>

              {quickType !== "important_date" && (
                <div className="space-y-1.5">
                  <Label htmlFor="quick-event-course">Asignatura</Label>
                  <select
                    id="quick-event-course"
                    className={selectClass}
                    value={quickCourseId}
                    onChange={(event) => setQuickCourseId(event.target.value)}
                  >
                    <option value="">Sin asignatura</option>
                    {courses.map((course) => (
                      <option key={course.id} value={course.id}>
                        {course.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="quick-event-notes">Notas</Label>
                <Input
                  id="quick-event-notes"
                  value={quickNotes}
                  onChange={(event) => setQuickNotes(event.target.value)}
                  placeholder="Opcional"
                  maxLength={500}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 rounded-[7px] text-[12px]"
                  onClick={onClose}
                >
                  Cancelar
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!quickTitle.trim() || quickBusy}
                  className="h-8 rounded-[7px] bg-[#1f1f1d] px-3 text-[12px] font-medium text-[#fcfbfa] hover:bg-[#32322f] dark:bg-[#eeeeec] dark:text-[#1f1f1d] dark:hover:bg-[#d8d8d4]"
                >
                  {quickBusy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {quickType === "exam"
                    ? "Añadir examen"
                    : quickType === "task"
                      ? "Añadir tarea"
                      : "Guardar fecha"}
                </Button>
              </div>
            </form>
          </motion.section>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
