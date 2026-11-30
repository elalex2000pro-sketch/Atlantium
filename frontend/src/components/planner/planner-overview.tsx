"use client";

import { ChevronRight, FileText, Loader2, Sparkles, Trash2, Users, X } from "lucide-react";

import type { ExamDialogMode } from "@/components/exam-dialog";
import { Button } from "@/components/ui/button";
import { examDateKey } from "@/lib/exams";
import {
  MONTHS,
  PRIORITY_COLOR,
  examCountdown,
  formatEventRange,
  formatTaskTime,
  longDate,
  type EnrichedClassEvent,
  type PlannerDetailItem,
} from "@/lib/planner";
import type { Course, Grade, ImportantDate, Task } from "@/lib/types";

type Props = {
  showSelectedDay: boolean;
  selectedDay: string;
  todayKey: string;
  density: "essential" | "detailed";
  onChangeViewDay: () => void;
  onClose: () => void;
  selectedExams: Grade[];
  selectedTasks: Task[];
  selectedImportantDates: ImportantDate[];
  selectedEvents: EnrichedClassEvent[];
  importantDates: ImportantDate[];
  removeImportantDate: (id: string) => Promise<void>;
  deletingImportantId: string | null;
  upcomingExams: Grade[];
  courseById: Map<string, Course>;
  openExamDialog: (mode: ExamDialogMode, exam: Grade) => void;
  onOpenDetail: (item: PlannerDetailItem, trigger?: HTMLElement | null) => void;
};

export function PlannerOverview({
  showSelectedDay,
  selectedDay,
  todayKey,
  density,
  onChangeViewDay,
  onClose,
  selectedExams,
  selectedTasks,
  selectedImportantDates,
  selectedEvents,
  importantDates,
  removeImportantDate,
  deletingImportantId,
  upcomingExams,
  courseById,
  openExamDialog,
  onOpenDetail,
}: Props) {
  const isDetailed = density === "detailed";
  const hasSelectedItems =
    selectedExams.length > 0 ||
    selectedTasks.length > 0 ||
    selectedImportantDates.length > 0 ||
    selectedEvents.length > 0;

  return (
    <div className="space-y-3.5">
      <div className="flex items-center justify-between gap-2 px-1">
        <div>
          <h2 className="text-[14px] font-semibold text-slate-900 dark:text-white">
            Agenda
          </h2>
          {isDetailed && (
            <p className="text-[11px] text-slate-500 dark:text-white/45">
              Resumen del día y próximos hitos
            </p>
          )}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClose}
          aria-label="Cerrar agenda"
          className="h-7 w-7 rounded-lg text-slate-500 hover:text-slate-900 dark:text-white/50 dark:hover:text-white"
        >
          <X className="h-4 w-4" />
        </Button>
      </div>

      {showSelectedDay && (
        <section className="app-glass-soft rounded-2xl border border-black/[0.07] p-4 dark:border-white/[0.08]">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400 dark:text-white/35">
                Día seleccionado
              </p>
              <h3 className="mt-0.5 truncate text-[13.5px] font-semibold text-slate-900 dark:text-white/95">
                {longDate(selectedDay)}
              </h3>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="h-7 shrink-0 px-2.5 text-[11.5px]"
              onClick={onChangeViewDay}
            >
              Ver agenda
            </Button>
          </div>

          {!hasSelectedItems ? (
            <p className="mt-3 rounded-xl bg-black/[0.025] px-2.5 py-2.5 text-[11px] text-slate-500 dark:bg-white/[0.03] dark:text-white/40">
              Sin eventos registrados para este día.
            </p>
          ) : (
            <ul className="mt-3 space-y-1.5">
              {selectedExams.map((exam) => {
                const course = exam.course_id ? courseById.get(exam.course_id) : undefined;
                const accent = course?.color?.trim() || "#d92b22";
                const countdown = examCountdown(examDateKey(exam), todayKey);
                return (
                  <li key={`sel-exam-${exam.id}`}>
                    <button
                      type="button"
                      onClick={() => openExamDialog("edit", exam)}
                      style={{ borderLeftColor: accent }}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-black/[0.05] border-l-[3px] bg-white/55 px-2.5 py-1.5 text-left transition-colors hover:bg-white/80 dark:border-white/[0.07] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                    >
                      <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-900 dark:text-white/90">
                        {exam.title}
                      </span>
                      {countdown && (
                        <span className="shrink-0 rounded bg-rose-500/12 px-1.5 py-0.5 text-[9.5px] font-semibold text-rose-700 dark:text-rose-300">
                          {countdown.label}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}

              {selectedTasks.map((task) => {
                const course = task.course_id ? courseById.get(task.course_id) : undefined;
                const accent = course?.color?.trim() || PRIORITY_COLOR[task.priority] || "#0066FF";
                const dueTime = formatTaskTime(task.due_at);
                return (
                  <li key={`sel-task-${task.id}`}>
                    <button
                      type="button"
                      onClick={(e) => onOpenDetail({ kind: "task", task }, e.currentTarget)}
                      style={{ borderLeftColor: accent }}
                      className="flex w-full items-center gap-2 rounded-lg border border-black/[0.05] border-l-[3px] bg-white/55 px-2.5 py-1.5 text-left transition-colors hover:bg-white/80 dark:border-white/[0.07] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                    >
                      <FileText className="h-3.5 w-3.5 shrink-0" style={{ color: accent }} />
                      <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-900 dark:text-white/90">
                        {task.title}
                      </span>
                      {dueTime && (
                        <span className="shrink-0 text-[10px] tabular-nums text-slate-500 dark:text-white/45">
                          {dueTime}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}

              {selectedImportantDates.map((event) => (
                <li key={`sel-imp-${event.id}`}>
                  <button
                    type="button"
                    onClick={(e) => onOpenDetail({ kind: "important", event }, e.currentTarget)}
                    className="flex w-full items-center gap-2 rounded-lg border border-amber-500/20 border-l-[3px] border-l-amber-500 bg-amber-500/[0.08] px-2.5 py-1.5 text-left transition-colors hover:bg-amber-500/[0.14]"
                  >
                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" />
                    <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-amber-900 dark:text-amber-200">
                      {event.title}
                    </span>
                  </button>
                </li>
              ))}

              {selectedEvents.map((event) => (
                <li key={`sel-evt-${event.id}`}>
                  <button
                    type="button"
                    onClick={(e) => onOpenDetail({ kind: "class_event", event }, e.currentTarget)}
                    className="flex w-full items-center gap-2 rounded-lg border border-cyan-500/20 border-l-[3px] border-l-cyan-500 bg-cyan-500/[0.08] px-2.5 py-1.5 text-left transition-colors hover:bg-cyan-500/[0.14]"
                  >
                    <Users className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-300" />
                    <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-900 dark:text-white/90">
                      {event.title}
                    </span>
                    <span className="shrink-0 text-[10px] tabular-nums text-slate-500 dark:text-white/45">
                      {formatEventRange(event)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="app-glass-soft rounded-2xl border border-black/[0.07] p-4 dark:border-white/[0.08]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-semibold text-slate-900 dark:text-white/95">
            Próximos exámenes
          </h3>
          <span className="rounded-md bg-rose-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:text-rose-300">
            {upcomingExams.length}
          </span>
        </div>

        {upcomingExams.length === 0 ? (
          <p className="mt-2.5 rounded-xl bg-black/[0.025] px-2.5 py-2.5 text-[11px] text-slate-500 dark:bg-white/[0.03] dark:text-white/40">
            No hay exámenes próximos con los filtros actuales.
          </p>
        ) : (
          <ul className="mt-2.5 space-y-1">
            {upcomingExams.map((exam) => {
              const key = examDateKey(exam) ?? "";
              const countdown = examCountdown(key, todayKey);
              const course = exam.course_id ? courseById.get(exam.course_id) : undefined;
              return (
                <li key={exam.id}>
                  <button
                    type="button"
                    onClick={() => openExamDialog("edit", exam)}
                    className="group flex w-full items-center gap-2 rounded-xl px-1.5 py-1.5 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.04]"
                  >
                    <span className="flex h-8 w-8 shrink-0 flex-col items-center justify-center rounded-lg bg-rose-500/10 text-[8px] font-semibold uppercase leading-none text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                      <span className="text-[11.5px] tabular-nums">{key.slice(8, 10)}</span>
                      <span>{MONTHS[Number(key.slice(5, 7)) - 1]?.slice(0, 3)}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium text-slate-800 dark:text-white/90">
                        {exam.title}
                      </span>
                      {isDetailed && (
                        <span className="block truncate text-[10px] text-slate-500 dark:text-white/40">
                          {course?.name ?? "Sin asignatura"}
                        </span>
                      )}
                    </span>
                    {countdown && (
                      <span className="shrink-0 rounded-md bg-rose-500/12 px-1.5 py-0.5 text-[9.5px] font-semibold text-rose-700 dark:text-rose-300">
                        {countdown.label}
                      </span>
                    )}
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 dark:text-white/25" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="app-glass-soft rounded-2xl border border-black/[0.07] p-4 dark:border-white/[0.08]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13.5px] font-semibold text-slate-900 dark:text-white/95">
            Fechas importantes
          </h3>
          <span className="rounded-md bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:text-amber-300">
            {importantDates.length}
          </span>
        </div>
        {importantDates.length === 0 ? (
          <p className="mt-2.5 rounded-xl bg-black/[0.025] px-2.5 py-2.5 text-[11px] text-slate-500 dark:bg-white/[0.03] dark:text-white/40">
            Sin fechas señaladas con los filtros actuales.
          </p>
        ) : (
          <ul className="mt-2.5 space-y-1">
            {importantDates.slice(0, 5).map((event) => (
              <li
                key={event.id}
                className="flex items-center gap-2 rounded-xl px-1.5 py-1.5 hover:bg-black/[0.03] dark:hover:bg-white/[0.03]"
              >
                <button
                  type="button"
                  onClick={(e) => onOpenDetail({ kind: "important", event }, e.currentTarget)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="flex h-7 w-7 shrink-0 flex-col items-center justify-center rounded-lg bg-amber-500/12 text-[8px] font-semibold uppercase leading-none text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                    <span className="text-[11px] tabular-nums">{event.date.slice(8, 10)}</span>
                    <span>{MONTHS[Number(event.date.slice(5, 7)) - 1]?.slice(0, 3)}</span>
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-800 dark:text-white/85">
                    {event.title}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void removeImportantDate(event.id)}
                  disabled={deletingImportantId === event.id}
                  aria-label={`Eliminar ${event.title}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-30 dark:text-white/35 dark:hover:text-rose-300"
                >
                  {deletingImportantId === event.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
