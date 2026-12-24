"use client";

import { ChevronRight, FileText, Flag, Loader2, Trash2, Users, X } from "lucide-react";

import type { ExamDialogMode } from "@/components/exam-dialog";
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
import { formatDurationEs } from "@/lib/utils";

export type PlannerWeekSummary = {
  label: string;
  exams: number;
  tasks: number;
  otherEvents: number;
  estimatedMinutes: number;
};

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
  weekSummary?: PlannerWeekSummary | null;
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
  weekSummary,
}: Props) {
  const isDetailed = density === "detailed";
  const hasSelectedItems =
    selectedExams.length > 0 ||
    selectedTasks.length > 0 ||
    selectedImportantDates.length > 0 ||
    selectedEvents.length > 0;

  return (
    <div className="ws-surface divide-y divide-black/[0.06] overflow-hidden dark:divide-white/[0.07]">
      <div className="flex items-center justify-between gap-2 px-4 py-3.5">
        <div className="min-w-0">
          <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
            Agenda
          </h2>
          {isDetailed ? (
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Resumen del día y próximos hitos
            </p>
          ) : null}
        </div>
        <button
          type="button"
          data-touch-compact
          onClick={onClose}
          aria-label="Cerrar agenda"
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground dark:hover:bg-white/[0.06]"
        >
          <X className="h-4 w-4" strokeWidth={1.7} />
        </button>
      </div>

      {weekSummary ? (
        <section className="p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold tracking-[-0.01em] text-foreground">
              Resumen de la semana
            </h3>
            <span className="truncate text-[11px] text-muted-foreground">
              {weekSummary.label}
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-3 gap-2">
            <div className="rounded-[7px] border border-[var(--ws-border)] bg-black/[0.015] px-2.5 py-2 dark:bg-white/[0.025]">
              <p className="text-[10.5px] text-muted-foreground">Exámenes</p>
              <p className="mt-0.5 text-[14px] font-semibold tabular-nums text-foreground">
                {weekSummary.exams}
              </p>
            </div>
            <div className="rounded-[7px] border border-[var(--ws-border)] bg-black/[0.015] px-2.5 py-2 dark:bg-white/[0.025]">
              <p className="text-[10.5px] text-muted-foreground">Tareas</p>
              <p className="mt-0.5 text-[14px] font-semibold tabular-nums text-foreground">
                {weekSummary.tasks}
              </p>
            </div>
            <div className="rounded-[7px] border border-[var(--ws-border)] bg-black/[0.015] px-2.5 py-2 dark:bg-white/[0.025]">
              <p className="text-[10.5px] text-muted-foreground">Otros hitos</p>
              <p className="mt-0.5 text-[14px] font-semibold tabular-nums text-foreground">
                {weekSummary.otherEvents}
              </p>
            </div>
          </div>
          {weekSummary.estimatedMinutes > 0 ? (
            <p className="mt-2 text-[11.5px] tabular-nums text-muted-foreground">
              Tiempo estimado: {formatDurationEs(weekSummary.estimatedMinutes)}
            </p>
          ) : null}
        </section>
      ) : null}

      {showSelectedDay ? (
        <section className="p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11.5px] font-medium text-muted-foreground">
                Día seleccionado
              </p>
              <h3 className="mt-0.5 truncate text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                {longDate(selectedDay)}
              </h3>
            </div>
            <button
              type="button"
              onClick={onChangeViewDay}
              className="inline-flex h-7 shrink-0 items-center rounded-[6px] border border-black/[0.08] bg-white/60 px-2.5 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.04] hover:text-foreground dark:border-white/[0.09] dark:bg-white/[0.03] dark:hover:bg-white/[0.07]"
            >
              Ver agenda
            </button>
          </div>

          {!hasSelectedItems ? (
            <p className="mt-2.5 text-[12px] text-muted-foreground">
              Sin eventos registrados para este día.
            </p>
          ) : (
            <ul className="mt-3 space-y-1">
              {selectedExams.map((exam) => {
                const course = exam.course_id ? courseById.get(exam.course_id) : undefined;
                const accent = course?.color?.trim() || "#dc2626";
                const countdown = examCountdown(examDateKey(exam), todayKey);
                return (
                  <li key={`sel-exam-${exam.id}`}>
                    <button
                      type="button"
                      onClick={() => openExamDialog("edit", exam)}
                      style={{ borderLeftColor: accent }}
                      className="ws-row flex w-full items-center justify-between gap-2 border-l-[3px] px-2.5 py-1.5 text-left"
                    >
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                        {exam.title}
                      </span>
                      {countdown ? (
                        <span className="shrink-0 rounded-[5px] bg-rose-500/12 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-rose-700 dark:text-rose-300">
                          {countdown.label}
                        </span>
                      ) : null}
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
                      className="ws-row flex w-full items-center gap-2 border-l-[3px] px-2.5 py-1.5 text-left"
                    >
                      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.7} />
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                        {task.title}
                      </span>
                      {dueTime ? (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {dueTime}
                        </span>
                      ) : null}
                    </button>
                  </li>
                );
              })}

              {selectedImportantDates.map((event) => (
                <li key={`sel-imp-${event.id}`}>
                  <button
                    type="button"
                    onClick={(e) => onOpenDetail({ kind: "important", event }, e.currentTarget)}
                    className="ws-row flex w-full items-center gap-2 border-l-[3px] border-l-amber-500 px-2.5 py-1.5 text-left"
                  >
                    <Flag className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" strokeWidth={1.7} />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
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
                    className="ws-row flex w-full items-center gap-2 border-l-[3px] border-l-sky-500 px-2.5 py-1.5 text-left"
                  >
                    <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.7} />
                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground">
                      {event.title}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                      {formatEventRange(event)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      <section className="p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
            Próximos exámenes
          </h3>
          <span className="rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground dark:bg-white/[0.07]">
            {upcomingExams.length}
          </span>
        </div>

        {upcomingExams.length === 0 ? (
          <p className="mt-2.5 text-[12px] text-muted-foreground">
            No hay exámenes próximos con los filtros actuales.
          </p>
        ) : (
          <ul className="mt-2.5 space-y-0.5">
            {upcomingExams.map((exam) => {
              const key = examDateKey(exam) ?? "";
              const countdown = examCountdown(key, todayKey);
              const course = exam.course_id ? courseById.get(exam.course_id) : undefined;
              return (
                <li key={exam.id}>
                  <button
                    type="button"
                    onClick={() => openExamDialog("edit", exam)}
                    className="ws-row group flex w-full items-center gap-2.5 px-1.5 py-1.5 text-left"
                  >
                    <span className="flex h-8 w-8 shrink-0 flex-col items-center justify-center rounded-[6px] bg-rose-500/10 font-mono leading-none text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
                      <span className="text-[11.5px] font-semibold tabular-nums">{key.slice(8, 10)}</span>
                      <span className="text-[9.5px]">{MONTHS[Number(key.slice(5, 7)) - 1]?.slice(0, 3)}</span>
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-medium text-foreground">
                        {exam.title}
                      </span>
                      {isDetailed ? (
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {course?.name ?? "Sin asignatura"}
                        </span>
                      ) : null}
                    </span>
                    {countdown ? (
                      <span className="shrink-0 rounded-[5px] bg-rose-500/12 px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-rose-700 dark:text-rose-300">
                        {countdown.label}
                      </span>
                    ) : null}
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5" strokeWidth={1.7} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-foreground">
            Fechas importantes
          </h3>
          <span className="rounded-[5px] bg-black/[0.045] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground dark:bg-white/[0.07]">
            {importantDates.length}
          </span>
        </div>
        {importantDates.length === 0 ? (
          <p className="mt-2.5 text-[12px] text-muted-foreground">
            Sin fechas señaladas con los filtros actuales.
          </p>
        ) : (
          <ul className="mt-2.5 space-y-0.5">
            {importantDates.slice(0, 5).map((event) => (
              <li
                key={event.id}
                className="ws-row flex items-center gap-2 px-1.5 py-1.5"
              >
                <button
                  type="button"
                  onClick={(e) => onOpenDetail({ kind: "important", event }, e.currentTarget)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <span className="flex h-7 w-7 shrink-0 flex-col items-center justify-center rounded-[6px] bg-amber-500/12 font-mono leading-none text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                    <span className="text-[11px] font-semibold tabular-nums">{event.date.slice(8, 10)}</span>
                    <span className="text-[9px]">{MONTHS[Number(event.date.slice(5, 7)) - 1]?.slice(0, 3)}</span>
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground/90">
                    {event.title}
                  </span>
                </button>
                <button
                  type="button"
                  data-touch-compact
                  onClick={() => void removeImportantDate(event.id)}
                  disabled={deletingImportantId === event.id}
                  aria-label={`Eliminar ${event.title}`}
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-30 dark:hover:text-rose-300"
                >
                  {deletingImportantId === event.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" strokeWidth={1.7} />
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
