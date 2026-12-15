"use client";

import type * as React from "react";
import { useLayoutEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Loader2, Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { overdueHint, selectClass } from "@/lib/planner";
import { lockBodyScroll } from "@/lib/scroll-lock";
import type { Course, TaskPriority } from "@/lib/types";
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
  quickMinutes: string;
  setQuickMinutes: Dispatch<SetStateAction<string>>;
  quickPriority: TaskPriority | "";
  setQuickPriority: Dispatch<SetStateAction<TaskPriority | "">>;
  quickError: string | null;
  setQuickError: Dispatch<SetStateAction<string | null>>;
  quickCourseId: string;
  setQuickCourseId: Dispatch<SetStateAction<string>>;
  courses: Course[];
  quickNotes: string;
  setQuickNotes: Dispatch<SetStateAction<string>>;
  quickBusy: boolean;
};

export function PlannerQuickEventForm(props: Props) {
  return (
    <AnimatePresence>
      {props.open ? <QuickEventDialog key="planner-quick-event" {...props} /> : null}
    </AnimatePresence>
  );
}

function QuickEventDialog({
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
  quickMinutes,
  setQuickMinutes,
  quickPriority,
  setQuickPriority,
  quickError,
  setQuickError,
  quickCourseId,
  setQuickCourseId,
  courses,
  quickNotes,
  setQuickNotes,
  quickBusy,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = triggerRef?.current;
    const releaseScroll = lockBodyScroll();
    dialog.showModal();
    quickTitleRef.current?.focus({ preventScroll: true });
    return () => {
      dialog.close();
      releaseScroll();
      trigger?.focus({ preventScroll: true });
    };
  }, [quickTitleRef, triggerRef]);

  const close = () => {
    if (!quickBusy) onClose();
  };
  const inputStyle = "min-w-0 rounded-[9px] px-2.5 text-base sm:text-sm";
  const labelStyle = "text-[13px] font-medium text-foreground";
  const warning = quickType === "task" ? overdueHint(quickDate, quickTime) : null;
  return (
    <motion.dialog
      ref={dialogRef}
      id="planner-quick-event"
      aria-labelledby="planner-quick-event-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      initial={allowMotion ? { opacity: 0, y: 12, scale: 0.98 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={allowMotion ? { opacity: 0, y: 8, scale: 0.98 } : { opacity: 0 }}
      transition={{ duration: allowMotion ? motionDuration : 0, ease: [0.22, 1, 0.36, 1] }}
      className="ws-surface m-auto max-h-[calc(100dvh-20px)] w-[calc(100%-20px)] max-w-[474px] overflow-hidden rounded-[18px] !bg-white/[0.98] p-0 text-foreground shadow-2xl backdrop:bg-slate-950/40 backdrop:backdrop-blur-sm dark:!bg-[#202124]/[0.98]"
    >
      <form
        className="flex max-h-[calc(100dvh-22px)] flex-col"
        onChange={() => {
          if (quickError) setQuickError(null);
        }}
        onSubmit={addQuickEvent}
        aria-busy={quickBusy}
      >
        <div className="flex shrink-0 items-center justify-between gap-2 pl-4 pr-2 pt-2 sm:pl-6 sm:pr-3 sm:pt-3">
          <h2 id="planner-quick-event-title" className="text-[17px] font-semibold tracking-[-0.02em]">
            Añadir al calendario
          </h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={close}
            disabled={quickBusy}
            aria-label="Cerrar formulario de evento"
            className="h-10 w-10 rounded-full text-muted-foreground"
          >
            <X className="h-[18px] w-[18px]" />
          </Button>
        </div>

        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-4 pt-2 sm:px-6 sm:pb-5">
          <fieldset className="min-w-0 space-y-3" disabled={quickBusy}>
            <div className="grid grid-cols-[0.85fr_0.8fr_1.35fr] gap-0.5 rounded-[11px] bg-slate-500/[0.09] p-1 dark:bg-white/[0.08]">
              {QUICK_EVENT_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setQuickError(null);
                    setQuickType(tab.id);
                  }}
                  aria-pressed={quickType === tab.id}
                  className={cn(
                    "min-h-9 rounded-[8px] px-1 py-1 text-[12px] font-medium leading-tight transition-colors focus-visible:outline-ring sm:text-[13px]",
                    quickType === tab.id
                      ? "bg-white text-blue-700 shadow-sm dark:bg-white/[0.12] dark:text-blue-200"
                      : "text-slate-600 hover:text-foreground dark:text-slate-300",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <Label htmlFor="quick-event-title" className={labelStyle}>
                Título
              </Label>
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
                      : "Matrícula, defensa, aviso…"
                }
                maxLength={300}
                className={inputStyle}
                required
              />
            </div>

            {quickType !== "important_date" && (
              <div className="min-w-0 space-y-1">
                <Label className={labelStyle} htmlFor="quick-event-course">
                  Asignatura
                </Label>
                <select
                  id="quick-event-course"
                  className={cn(selectClass, inputStyle)}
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

            <div className={cn("grid gap-2.5", quickType === "task" && "grid-cols-[1.25fr_1fr]")}>
              <div className="min-w-0 space-y-1">
                <Label className={labelStyle} htmlFor="quick-event-date">
                  Fecha
                </Label>
                <Input
                  id="quick-event-date"
                  type="date"
                  min="1000-01-01"
                  max="9999-12-31"
                  value={quickDate}
                  onChange={(event) => setQuickDate(event.target.value)}
                  required
                  className={cn(inputStyle, "tabular px-1 text-[14px] sm:px-2.5")}
                />
              </div>
              {quickType === "task" && (
                <div className="min-w-0 space-y-1">
                  <Label className={labelStyle} htmlFor="quick-event-time">
                    Hora
                  </Label>
                  <Input
                    id="quick-event-time"
                    type="time"
                    value={quickTime}
                    onChange={(event) => setQuickTime(event.target.value)}
                    className={cn(inputStyle, "tabular px-1 text-[14px] sm:px-2.5")}
                  />
                </div>
              )}
            </div>

            {warning && (
              <p role="status" className="text-[13px] text-amber-800 dark:text-amber-200">
                {warning}
              </p>
            )}

            {quickType === "task" && (
              <div className="grid grid-cols-[1fr_1.25fr] gap-2.5">
                <div className="min-w-0 space-y-1">
                  <Label className={labelStyle} htmlFor="quick-event-minutes">
                    Duración
                  </Label>
                  <div className="relative">
                    <Input
                      id="quick-event-minutes"
                      aria-label="Duración en minutos"
                      type="number"
                      inputMode="numeric"
                      min={5}
                      max={2400}
                      required
                      value={quickMinutes}
                      onChange={(event) => setQuickMinutes(event.target.value)}
                      className={cn(inputStyle, "pr-10 tabular-nums")}
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-[12px] text-muted-foreground"
                    >
                      min
                    </span>
                  </div>
                </div>
                <div className="min-w-0 space-y-1">
                  <Label className={labelStyle} htmlFor="quick-event-priority">
                    Prioridad
                  </Label>
                  <select
                    id="quick-event-priority"
                    className={cn(selectClass, inputStyle, "px-1 text-[14px] sm:px-2.5")}
                    value={quickPriority}
                    onChange={(event) => setQuickPriority(event.target.value as TaskPriority | "")}
                  >
                    <option value="">Automática</option>
                    <option value="urgent">Urgente</option>
                    <option value="long_project">Proyecto largo</option>
                    <option value="short_task">Tarea corta</option>
                  </select>
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label htmlFor="quick-event-notes" className={labelStyle}>
                Notas
              </Label>
              <textarea
                id="quick-event-notes"
                value={quickNotes}
                onChange={(event) => setQuickNotes(event.target.value)}
                placeholder="Opcional"
                maxLength={500}
                rows={2}
                className={cn(selectClass, inputStyle, "h-auto min-h-14 resize-y py-2")}
              />
            </div>
          </fieldset>
        </div>

        <div className="shrink-0 border-t border-black/[0.07] px-3 py-2.5 dark:border-white/[0.09] sm:px-6 sm:py-3.5">
          {quickError && (
            <p
              role="alert"
              className="mb-2 max-h-[16dvh] overflow-y-auto px-1 text-[13px] text-rose-700 dark:text-rose-300"
            >
              {quickError}
            </p>
          )}
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={quickBusy}
              className="h-10 rounded-[9px] px-3 text-[13px]"
              onClick={close}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={!quickTitle.trim() || quickBusy}
              className="h-10 rounded-[9px] bg-[#075dcc] px-3 text-[13px] font-medium text-white hover:bg-[#064fac] dark:bg-blue-300 dark:text-slate-950 dark:hover:bg-blue-200"
            >
              {quickBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              {quickType === "exam"
                ? "Añadir examen"
                : quickType === "task"
                  ? "Añadir tarea"
                  : "Guardar fecha"}
            </Button>
          </div>
        </div>
      </form>
    </motion.dialog>
  );
}
