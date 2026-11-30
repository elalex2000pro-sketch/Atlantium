"use client";

import { Clock } from "lucide-react";

import type { ExamDialogMode } from "@/components/exam-dialog";
import {
  PRIORITY_COLOR,
  WEEKDAYS,
  examCountdown,
  longDate,
  weekdayIndex,
  type EnrichedClassEvent,
  type PlannerDetailItem,
} from "@/lib/planner";
import type { Course, Grade, ImportantDate, Task, TimetableEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

type Props = {
  monthCells: ({ day: number; key: string } | null)[];
  tasksByDay: Map<string, Task[]>;
  eventsByDay: Map<string, EnrichedClassEvent[]>;
  examsByDay: Map<string, Grade[]>;
  importantByDay: Map<string, ImportantDate[]>;
  entries: TimetableEntry[];
  showClasses: boolean;
  hideWeekends: boolean;
  density: "essential" | "detailed";
  courseById: Map<string, Course>;
  cursor: Date;
  selectedDay: string;
  todayKey: string;
  selectDay: (key: string) => void;
  onOpenExam: (mode: ExamDialogMode, exam: Grade) => void;
  onOpenDetail: (item: PlannerDetailItem, trigger?: HTMLElement | null) => void;
};

export function PlannerMonthView({
  monthCells,
  tasksByDay,
  eventsByDay,
  examsByDay,
  importantByDay,
  entries,
  showClasses,
  hideWeekends,
  density,
  courseById,
  cursor,
  selectedDay,
  todayKey,
  selectDay,
  onOpenExam,
  onOpenDetail,
}: Props) {
  const isDetailed = density === "detailed";
  const headers = hideWeekends ? WEEKDAYS.slice(0, 5) : WEEKDAYS;
  const visibleCells = hideWeekends
    ? monthCells.filter((_, index) => index % 7 < 5)
    : monthCells;
  const maxVisibleChips = isDetailed ? 3 : 2;

  return (
    <div className="mt-4 pb-1" data-planner-month-grid>
      <div
        className={cn(
          "grid min-w-0 gap-1 sm:gap-1.5",
          hideWeekends ? "grid-cols-5" : "grid-cols-7",
        )}
      >
        {headers.map((day) => (
          <div
            key={day}
            className="pb-1 text-center text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-400 dark:text-white/35"
          >
            {day}
          </div>
        ))}
        {visibleCells.map((cell, index) => {
          if (!cell) {
            return (
              <div
                key={`empty-${index}`}
                className="min-h-[58px] rounded-xl border border-transparent sm:min-h-[108px] md:min-h-[122px]"
              />
            );
          }
          const dayTasks = tasksByDay.get(cell.key) ?? [];
          const dayEvents = eventsByDay.get(cell.key) ?? [];
          const dayExams = examsByDay.get(cell.key) ?? [];
          const dayImportant = importantByDay.get(cell.key) ?? [];
          const dayClasses = showClasses
            ? entries.filter(
                (entry) =>
                  entry.day_of_week ===
                  weekdayIndex(new Date(cursor.getFullYear(), cursor.getMonth(), cell.day)),
              )
            : [];

          type Chip = {
            id: string;
            label: string;
            color: string;
            badge?: string | null;
            onClick: (trigger: HTMLElement) => void;
          };

          const chips: Chip[] = [
            ...dayExams.map((exam) => {
              const course = exam.course_id ? courseById.get(exam.course_id) : undefined;
              const countdown = examCountdown(cell.key, todayKey);
              return {
                id: `exam-${exam.id}`,
                label: exam.title,
                color: course?.color?.trim() || "#d92b22",
                badge: countdown ? countdown.shortLabel : null,
                onClick: () => onOpenExam("edit", exam),
              };
            }),
            ...dayImportant.map((event) => ({
              id: `important-${event.id}`,
              label: event.title,
              color: "#C77700",
              onClick: (trigger: HTMLElement) =>
                onOpenDetail({ kind: "important", event }, trigger),
            })),
            ...dayTasks.map((task) => {
              const course = task.course_id ? courseById.get(task.course_id) : undefined;
              return {
                id: `task-${task.id}`,
                label: task.title,
                color: course?.color?.trim() || PRIORITY_COLOR[task.priority] || "#0066FF",
                onClick: (trigger: HTMLElement) =>
                  onOpenDetail({ kind: "task", task }, trigger),
              };
            }),
            ...dayEvents.map((event) => ({
              id: `class-event-${event.id}`,
              label: event.title,
              color: event.is_exam ? "#d92b22" : "#0ea5e9",
              onClick: (trigger: HTMLElement) =>
                onOpenDetail({ kind: "class_event", event }, trigger),
            })),
          ];

          const visible = chips.slice(0, maxVisibleChips);
          const extra = chips.length - visible.length;
          const selected = cell.key === selectedDay;
          const todayCell = cell.key === todayKey;
          const weekendCell =
            weekdayIndex(new Date(cursor.getFullYear(), cursor.getMonth(), cell.day)) >= 5;

          return (
            <div
              key={cell.key}
              className={cn(
                "flex min-h-[58px] min-w-0 flex-col rounded-xl border p-1.5 transition-colors sm:min-h-[108px] sm:p-2 md:min-h-[122px]",
                selected
                  ? "border-primary bg-primary/[0.055] ring-1 ring-primary/20 dark:bg-primary/[0.09]"
                  : todayCell
                    ? "border-primary/35 bg-primary/[0.03] dark:border-primary/30 dark:bg-primary/[0.06]"
                    : weekendCell
                      ? "border-black/[0.055] bg-black/[0.018] dark:border-white/[0.055] dark:bg-white/[0.015]"
                      : "border-black/[0.07] bg-white/45 dark:border-white/[0.08] dark:bg-white/[0.025]",
              )}
            >
              <button
                type="button"
                onClick={() => selectDay(cell.key)}
                aria-pressed={selected}
                aria-current={todayCell ? "date" : undefined}
                aria-label={`${longDate(cell.key)}: ${dayExams.length} exámenes, ${dayTasks.length} tareas, ${dayImportant.length} fechas importantes`}
                title={chips.length > 0 ? chips.map((chip) => chip.label).join(" · ") : undefined}
                className="flex w-full items-center justify-between gap-1 rounded-lg px-0.5 py-0.5 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
              >
                <span
                  className={cn(
                    "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[11px] font-semibold tabular-nums sm:h-6 sm:min-w-6 sm:text-[11.5px]",
                    todayCell
                      ? "bg-primary text-primary-foreground"
                      : selected
                        ? "bg-primary/15 text-primary dark:bg-primary/25 dark:text-white"
                        : "text-slate-700 dark:text-white/75",
                  )}
                >
                  {cell.day}
                </span>
                {todayCell && (
                  <span className="hidden rounded bg-primary/12 px-1 py-0.5 text-[8px] font-semibold uppercase tracking-[0.06em] text-primary dark:bg-primary/25 dark:text-white sm:inline">
                    Hoy
                  </span>
                )}
              </button>

              <div className="mt-1 hidden min-h-0 flex-1 flex-col gap-1 sm:flex">
                {visible.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={(e) => chip.onClick(e.currentTarget)}
                    className="flex w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-[10px] font-medium leading-4 transition-opacity hover:opacity-85"
                    style={{
                      backgroundColor: `color-mix(in srgb, ${chip.color} 12%, transparent)`,
                      color: chip.color,
                    }}
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: chip.color }}
                    />
                    <span className="min-w-0 flex-1 truncate">{chip.label}</span>
                    {chip.badge && (
                      <span className="shrink-0 text-[8.5px] font-semibold opacity-90">
                        {chip.badge}
                      </span>
                    )}
                  </button>
                ))}
                {extra > 0 && (
                  <button
                    type="button"
                    onClick={() => selectDay(cell.key)}
                    className="px-1 text-left text-[9.5px] font-medium text-slate-400 hover:text-slate-600 dark:text-white/35 dark:hover:text-white/60"
                  >
                    +{extra} más
                  </button>
                )}
              </div>

              {chips.length > 0 && (
                <button
                  type="button"
                  onClick={() => selectDay(cell.key)}
                  aria-hidden="true"
                  tabIndex={-1}
                  className="mt-1 flex flex-wrap items-center gap-0.5 sm:hidden"
                >
                  {chips.slice(0, 4).map((chip) => (
                    <span
                      key={chip.id}
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: chip.color }}
                    />
                  ))}
                  {chips.length > 4 && (
                    <span className="text-[7px] font-semibold text-slate-400 dark:text-white/35">
                      +{chips.length - 4}
                    </span>
                  )}
                </button>
              )}

              {dayClasses.length > 0 && (
                <span className="mt-1 hidden items-center gap-1 truncate border-t border-black/[0.05] pt-1 text-[9px] font-medium text-slate-400 dark:border-white/[0.06] dark:text-white/35 sm:flex">
                  <Clock className="h-2.5 w-2.5 shrink-0" />
                  {dayClasses.length} clase{dayClasses.length === 1 ? "" : "s"}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
