"use client";

import { Clock } from "lucide-react";

import type { ExamDialogMode } from "@/components/exam-dialog";
import {
  PRIORITY_COLOR,
  WEEKDAYS,
  examCountdown,
  longDate,
  parseKey,
  weekdayIndex,
  type EnrichedClassEvent,
  type PlannerDetailItem,
} from "@/lib/planner";
import type { Course, Grade, ImportantDate, Task, TimetableEntry } from "@/lib/types";
import { cn } from "@/lib/utils";

export type MonthCellData = {
  day: number;
  key: string;
  inCurrentMonth: boolean;
};

type Props = {
  monthCells: MonthCellData[];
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

function chipTime(iso?: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getHours() === 0 && date.getMinutes() === 0) return null;
  return date.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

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
    <div className="ws-surface mt-3 overflow-hidden" data-planner-month-grid>
      <div
        className={cn(
          "grid min-w-0 border-b border-[var(--ws-border)] bg-black/[0.015] dark:bg-white/[0.02]",
          hideWeekends ? "grid-cols-5" : "grid-cols-7",
        )}
      >
        {headers.map((day) => (
          <div
            key={day}
            className="px-2.5 py-2 text-left text-[11.5px] font-medium text-muted-foreground"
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
        {visibleCells.map((cell) => {
          const cellDate = parseKey(cell.key);
          const dayTasks = tasksByDay.get(cell.key) ?? [];
          const dayEvents = eventsByDay.get(cell.key) ?? [];
          const dayExams = examsByDay.get(cell.key) ?? [];
          const dayImportant = importantByDay.get(cell.key) ?? [];
          const dayClasses =
            showClasses && cell.inCurrentMonth && cellDate
              ? entries.filter((entry) => entry.day_of_week === weekdayIndex(cellDate))
              : [];

          type Chip = {
            id: string;
            label: string;
            color: string;
            time?: string | null;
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
                color: course?.color?.trim() || PRIORITY_COLOR[task.priority] || "#2563eb",
                time: chipTime(task.due_at),
                onClick: (trigger: HTMLElement) =>
                  onOpenDetail({ kind: "task", task }, trigger),
              };
            }),
            ...dayEvents.map((event) => ({
              id: `class-event-${event.id}`,
              label: event.title,
              color: event.is_exam ? "#dc2626" : "#0ea5e9",
              time: chipTime(event.start_at),
              onClick: (trigger: HTMLElement) =>
                onOpenDetail({ kind: "class_event", event }, trigger),
            })),
          ];

          const visible = chips.slice(0, maxVisibleChips);
          const extra = chips.length - visible.length;
          const selected = cell.key === selectedDay;
          const todayCell = cell.key === todayKey;
          const pastCell = cell.key < todayKey;
          const weekendCell = cellDate ? weekdayIndex(cellDate) >= 5 : false;

          return (
            <div
              key={cell.key}
              onClick={() => openDay(cell.key)}
              className={cn(
                "flex min-h-[64px] min-w-0 cursor-pointer flex-col p-1.5 transition-colors sm:min-h-[112px] sm:p-2 md:min-h-[126px]",
                !cell.inCurrentMonth
                  ? "bg-black/[0.025] hover:bg-black/[0.04] dark:bg-[#171717] dark:hover:bg-[#1e1e1e]"
                  : weekendCell
                    ? "bg-[#f8f7f4]/80 hover:bg-black/[0.02] dark:bg-[#1c1c1c] dark:hover:bg-white/[0.025]"
                    : "bg-white/85 hover:bg-black/[0.015] dark:bg-[#202020] dark:hover:bg-white/[0.025]",
                selected && !todayCell && cell.inCurrentMonth && "ring-1 ring-inset ring-black/[0.1] dark:ring-white/[0.14]",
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
                aria-label={`${longDate(cell.key)}: ${dayExams.length} ${dayExams.length === 1 ? "examen" : "exámenes"}, ${dayTasks.length} ${dayTasks.length === 1 ? "tarea" : "tareas"}, ${dayImportant.length + dayEvents.length} ${dayImportant.length + dayEvents.length === 1 ? "otro hito" : "otros hitos"}`}
                title={chips.length > 0 ? chips.map((chip) => chip.label).join(" · ") : `Abrir ${longDate(cell.key)}`}
                className="flex w-fit items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  className={cn(
                    "inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12px] font-medium leading-none tabular-nums transition-colors",
                    todayCell
                      ? "bg-primary font-semibold text-primary-foreground"
                      : !cell.inCurrentMonth
                        ? "text-muted-foreground/40"
                        : pastCell
                          ? "text-muted-foreground/70"
                          : selected
                            ? "bg-black/[0.08] font-semibold text-foreground dark:bg-white/[0.14]"
                            : "text-foreground/90",
                  )}
                >
                  {cell.day}
                </span>
              </button>

              <div className="mt-1.5 hidden min-h-0 flex-1 flex-col gap-1 sm:flex">
                {visible.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      chip.onClick(event.currentTarget);
                    }}
                    style={{
                      borderLeftColor: chip.color,
                      backgroundColor: `${chip.color}16`,
                    }}
                    className={cn(
                      "flex w-full min-w-0 items-center gap-1.5 rounded-[5px] border-l-[2.5px] px-1.5 py-0.5 text-left text-[11px] font-medium leading-4 text-foreground/90 transition-[filter,opacity] hover:brightness-95 dark:hover:brightness-110",
                      (pastCell || !cell.inCurrentMonth) && "opacity-60",
                    )}
                  >
                    {chip.time ? (
                      <span className="shrink-0 text-[10px] font-normal tabular-nums text-muted-foreground">
                        {chip.time}
                      </span>
                    ) : null}
                    <span className="min-w-0 flex-1 truncate">{chip.label}</span>
                    {chip.badge ? (
                      <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">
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
                    className="px-1 text-left text-[10.5px] font-medium tabular-nums text-muted-foreground transition-colors hover:text-foreground"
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
                      className={cn("h-1.5 w-1.5 rounded-full", (pastCell || !cell.inCurrentMonth) && "opacity-50")}
                      style={{ backgroundColor: chip.color }}
                    />
                  ))}
                  {chips.length > 4 ? (
                    <span className="text-[9.5px] tabular-nums text-muted-foreground">
                      +{chips.length - 4}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {dayClasses.length > 0 ? (
                <span className="mt-1 hidden items-center gap-1 truncate border-t border-[var(--ws-border)] pt-1 text-[10px] tabular-nums text-muted-foreground sm:flex">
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
