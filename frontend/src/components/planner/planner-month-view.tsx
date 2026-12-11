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
  onOpenDay?: (key: string) => void;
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
  onOpenDay,
  onOpenExam,
  onOpenDetail,
}: Props) {
  const isDetailed = density === "detailed";
  const headers = hideWeekends ? WEEKDAYS.slice(0, 5) : WEEKDAYS;
  const visibleCells = hideWeekends
    ? monthCells.filter((_, index) => index % 7 < 5)
    : monthCells;
  const maxVisibleChips = isDetailed ? 3 : 2;
  const openDay = onOpenDay ?? selectDay;

  return (
    <div className="ws-surface mt-4 overflow-hidden" data-planner-month-grid>
      <div
        className={cn(
          "grid min-w-0 border-b border-black/[0.06] bg-black/[0.015] dark:border-white/[0.07] dark:bg-white/[0.02]",
          hideWeekends ? "grid-cols-5" : "grid-cols-7",
        )}
      >
        {headers.map((day) => (
          <div
            key={day}
            className="px-2 py-2 text-center text-[11.5px] font-medium text-muted-foreground"
          >
            {day}
          </div>
        ))}
      </div>

      <div
        className={cn(
          "grid min-w-0 gap-px bg-black/[0.06] dark:bg-white/[0.07]",
          hideWeekends ? "grid-cols-5" : "grid-cols-7",
        )}
      >
        {visibleCells.map((cell, index) => {
          if (!cell) {
            return (
              <div
                key={`empty-${index}`}
                className="min-h-[60px] bg-black/[0.015] dark:bg-white/[0.012] sm:min-h-[104px] md:min-h-[116px]"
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
                color: course?.color?.trim() || "#dc2626",
                badge: countdown ? countdown.shortLabel : null,
                onClick: () => onOpenExam("edit", exam),
              };
            }),
            ...dayImportant.map((event) => ({
              id: `important-${event.id}`,
              label: event.title,
              color: "#d97706",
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
              color: event.is_exam ? "#dc2626" : "#0ea5e9",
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
              onClick={() => openDay(cell.key)}
              className={cn(
                "flex min-h-[60px] min-w-0 cursor-pointer flex-col p-1.5 transition-colors sm:min-h-[104px] sm:p-2 md:min-h-[116px]",
                selected
                  ? "bg-primary/[0.045] dark:bg-primary/[0.08]"
                  : todayCell
                    ? "bg-primary/[0.025] dark:bg-primary/[0.045]"
                    : weekendCell
                      ? "bg-[#f8f7f4]/90 hover:bg-black/[0.02] dark:bg-[#1c1c1c] dark:hover:bg-white/[0.03]"
                      : "bg-white/85 hover:bg-black/[0.015] dark:bg-[#202020] dark:hover:bg-white/[0.03]",
              )}
            >
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  openDay(cell.key);
                }}
                aria-pressed={selected}
                aria-current={todayCell ? "date" : undefined}
                aria-label={`${longDate(cell.key)}: ${dayExams.length} ${dayExams.length === 1 ? "examen" : "exámenes"}, ${dayTasks.length} ${dayTasks.length === 1 ? "tarea" : "tareas"}, ${dayImportant.length} ${dayImportant.length === 1 ? "fecha importante" : "fechas importantes"}`}
                title={chips.length > 0 ? chips.map((chip) => chip.label).join(" · ") : `Abrir ${longDate(cell.key)}`}
                className="flex w-full items-center justify-between gap-1 rounded-[5px] px-0.5 py-0.5 text-left transition-colors hover:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/[0.05]"
              >
                <span
                  className={cn(
                    "flex h-6 min-w-6 items-center justify-center rounded-full px-1 font-mono text-[11.5px] font-medium tabular-nums sm:text-[12px]",
                    todayCell
                      ? "bg-primary font-semibold text-primary-foreground"
                      : selected
                        ? "bg-black/[0.07] font-semibold text-foreground dark:bg-white/[0.14]"
                        : "text-foreground/85",
                  )}
                >
                  {cell.day}
                </span>
                {todayCell ? (
                  <span className="hidden pr-1 text-[10.5px] font-medium text-primary sm:inline">
                    Hoy
                  </span>
                ) : null}
              </button>

              <div className="mt-1 hidden min-h-0 flex-1 flex-col gap-1 sm:flex">
                {visible.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      chip.onClick(event.currentTarget);
                    }}
                    className="flex w-full min-w-0 items-center gap-1.5 rounded-[5px] bg-black/[0.03] px-1.5 py-0.5 text-left text-[11px] font-medium leading-4 text-foreground/90 transition-colors hover:bg-black/[0.06] dark:bg-white/[0.045] dark:hover:bg-white/[0.09]"
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: chip.color }}
                    />
                    <span className="min-w-0 flex-1 truncate">{chip.label}</span>
                    {chip.badge ? (
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground">
                        {chip.badge}
                      </span>
                    ) : null}
                  </button>
                ))}
                {extra > 0 ? (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      openDay(cell.key);
                    }}
                    className="px-1 text-left font-mono text-[10.5px] tabular-nums text-muted-foreground transition-colors hover:text-foreground"
                  >
                    +{extra} más
                  </button>
                ) : null}
              </div>

              {chips.length > 0 ? (
                <div
                  aria-hidden="true"
                  className="mt-1 flex flex-wrap items-center gap-1 px-0.5 sm:hidden"
                >
                  {chips.slice(0, 4).map((chip) => (
                    <span
                      key={chip.id}
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: chip.color }}
                    />
                  ))}
                  {chips.length > 4 ? (
                    <span className="font-mono text-[9.5px] tabular-nums text-muted-foreground">
                      +{chips.length - 4}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {dayClasses.length > 0 ? (
                <span className="mt-1 hidden items-center gap-1 truncate border-t border-black/[0.05] pt-1 font-mono text-[10px] tabular-nums text-muted-foreground dark:border-white/[0.06] sm:flex">
                  <Clock className="h-2.5 w-2.5 shrink-0" strokeWidth={1.7} />
                  {dayClasses.length} clase{dayClasses.length === 1 ? "" : "s"}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
