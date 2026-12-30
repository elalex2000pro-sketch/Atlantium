"use client";

import { CalendarClock, FileText, Flag, GraduationCap, Users } from "lucide-react";

import {
  PRIORITY_COLOR,
  WEEKDAYS,
  courseColor,
  examCountdown,
  formatEventRange,
  formatTaskTime,
  longDate,
  subjectName,
  timeLabel,
  timeToMinutes,
  type EnrichedClassEvent,
  type PlannerDetailItem,
} from "@/lib/planner";
import type { Course, Grade, ImportantDate, Task, TimetableEntry } from "@/lib/types";
import { cn, formatMinutes } from "@/lib/utils";
import type { ExamDialogMode } from "@/components/exam-dialog";

type Props = {
  weekDays: { date: Date; key: string; weekday: number }[];
  tasksByDay: Map<string, Task[]>;
  eventsByDay: Map<string, EnrichedClassEvent[]>;
  examsByDay: Map<string, Grade[]>;
  importantByDay: Map<string, ImportantDate[]>;
  entries: TimetableEntry[];
  showClasses: boolean;
  todayKey: string;
  selectedDay: string;
  density: "essential" | "detailed";
  courseById: Map<string, Course>;
  selectDay: (key: string) => void;
  onOpenExam: (mode: ExamDialogMode, exam: Grade) => void;
  onOpenDetail: (item: PlannerDetailItem, trigger?: HTMLElement | null) => void;
};

export function PlannerWeekView({
  weekDays,
  tasksByDay,
  eventsByDay,
  examsByDay,
  importantByDay,
  entries,
  showClasses,
  todayKey,
  selectedDay,
  density,
  courseById,
  selectDay,
  onOpenExam,
  onOpenDetail,
}: Props) {
  const isDetailed = density === "detailed";

  return (
    <div
      data-planner-week-grid
      className={cn(
        "ws-surface reading-surface mt-4 grid min-w-0 grid-cols-1 divide-y divide-black/[0.06] overflow-hidden dark:divide-white/[0.07] lg:divide-x lg:divide-y-0",
        weekDays.length <= 5 ? "lg:grid-cols-5" : "lg:grid-cols-7",
      )}
    >
      {weekDays.map((day) => {
        const dayTasks = tasksByDay.get(day.key) ?? [];
        const dayEvents = eventsByDay.get(day.key) ?? [];
        const dayExams = examsByDay.get(day.key) ?? [];
        const dayImportant = importantByDay.get(day.key) ?? [];
        const dayClasses = showClasses
          ? entries
              .filter((entry) => entry.day_of_week === day.weekday)
              .sort((a, b) => timeToMinutes(a.start_time) - timeToMinutes(b.start_time))
          : [];
        const dayIsToday = day.key === todayKey;
        const isSelected = day.key === selectedDay;
        const isWeekend = day.weekday >= 5;
        const hasAny =
          dayExams.length > 0 ||
          dayImportant.length > 0 ||
          dayTasks.length > 0 ||
          dayEvents.length > 0 ||
          dayClasses.length > 0;

        return (
          <div
            key={day.key}
            data-week-day={day.key}
            className={cn(
              "flex min-w-0 flex-col p-3 transition-colors lg:min-h-[340px] lg:p-2.5",
              isSelected
                ? "bg-primary/[0.035] dark:bg-primary/[0.06]"
                : dayIsToday
                  ? "bg-primary/[0.02] dark:bg-primary/[0.035]"
                  : isWeekend
                    ? "bg-black/[0.015] dark:bg-white/[0.015]"
                    : undefined,
            )}
          >
            <button
              type="button"
              onClick={() => selectDay(day.key)}
              aria-pressed={isSelected}
              aria-current={dayIsToday ? "date" : undefined}
              aria-label={`${longDate(day.key)}: ${dayExams.length} ${dayExams.length === 1 ? "examen" : "exámenes"}, ${dayTasks.length} ${dayTasks.length === 1 ? "tarea" : "tareas"}`}
              className={cn(
                "flex w-full items-center justify-between gap-1.5 rounded-[6px] px-1.5 py-1 text-left transition-colors hover:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/[0.05]",
                isSelected && "bg-black/[0.04] dark:bg-white/[0.06]",
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span
                  className={cn(
                    "text-[12px] font-medium",
                    dayIsToday ? "text-primary" : "text-muted-foreground",
                  )}
                >
                  {WEEKDAYS[day.weekday]}
                </span>
                {dayIsToday ? (
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden="true" />
                ) : null}
              </span>
              <span
                className={cn(
                  "flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full px-1 font-mono text-[12px] font-medium tabular-nums",
                  dayIsToday
                    ? "bg-primary font-semibold text-primary-foreground"
                    : isSelected
                      ? "font-semibold text-foreground"
                      : "text-foreground/85",
                )}
              >
                {day.date.getDate()}
              </span>
            </button>

            <div className="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
              {dayExams.map((exam) => {
                const course = exam.course_id ? courseById.get(exam.course_id) : undefined;
                const accent = course?.color?.trim() || "#dc2626";
                const countdown = examCountdown(day.key, todayKey);
                return (
                  <button
                    key={`exam-${exam.id}`}
                    type="button"
                    onClick={() => onOpenExam("edit", exam)}
                    style={{ borderLeftColor: accent }}
                    className="w-full min-w-0 rounded-[7px] border border-black/[0.06] border-l-[3px] bg-black/[0.025] px-2 py-1.5 text-left transition-colors hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/[0.08] dark:bg-white/[0.035] dark:hover:bg-white/[0.07]"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium leading-4 text-foreground">
                        <GraduationCap className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.7} />
                        <span className="truncate">{exam.title}</span>
                      </span>
                      {countdown ? (
                        <span className="shrink-0 rounded-[5px] bg-rose-500/12 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-rose-700 dark:text-rose-300">
                          {countdown.shortLabel}
                        </span>
                      ) : null}
                    </div>
                    {isDetailed ? (
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        {course?.name ?? "Examen"}
                        {exam.weight !== null ? ` · ${exam.weight}%` : ""}
                      </p>
                    ) : null}
                  </button>
                );
              })}

              {dayImportant.map((event) => (
                <button
                  key={`important-${event.id}`}
                  type="button"
                  onClick={(e) => onOpenDetail({ kind: "important", event }, e.currentTarget)}
                  className="w-full min-w-0 rounded-[7px] border border-black/[0.06] border-l-[3px] border-l-amber-500 bg-black/[0.025] px-2 py-1.5 text-left transition-colors hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/[0.08] dark:bg-white/[0.035] dark:hover:bg-white/[0.07]"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium leading-4 text-foreground">
                    <Flag className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-300" strokeWidth={1.7} />
                    <span className="truncate">{event.title}</span>
                  </span>
                  {isDetailed && event.notes ? (
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {event.notes}
                    </p>
                  ) : null}
                </button>
              ))}

              {dayTasks.map((task) => {
                const course = task.course_id ? courseById.get(task.course_id) : undefined;
                const accent = course?.color?.trim() || PRIORITY_COLOR[task.priority] || "#0066FF";
                const dueTime = formatTaskTime(task.due_at);
                return (
                  <button
                    key={`task-${task.id}`}
                    type="button"
                    onClick={(e) => onOpenDetail({ kind: "task", task }, e.currentTarget)}
                    style={{ borderLeftColor: accent }}
                    className="w-full min-w-0 rounded-[7px] border border-black/[0.06] border-l-[3px] bg-black/[0.025] px-2 py-1.5 text-left transition-colors hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/[0.08] dark:bg-white/[0.035] dark:hover:bg-white/[0.07]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.7} />
                      <span className="truncate text-[12px] font-medium leading-4 text-foreground">
                        {task.title}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {dueTime ?? "Sin hora"}
                      {isDetailed ? ` · ${formatMinutes(task.estimated_minutes)}` : ""}
                      {isDetailed && course ? ` · ${course.name}` : ""}
                    </p>
                  </button>
                );
              })}

              {dayEvents.map((event) => {
                const accent = event.is_exam ? "#dc2626" : "#0ea5e9";
                return (
                  <button
                    key={`event-${event.id}`}
                    type="button"
                    onClick={(e) => onOpenDetail({ kind: "class_event", event }, e.currentTarget)}
                    style={{ borderLeftColor: accent }}
                    className="w-full min-w-0 rounded-[7px] border border-black/[0.06] border-l-[3px] bg-black/[0.025] px-2 py-1.5 text-left transition-colors hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/[0.08] dark:bg-white/[0.035] dark:hover:bg-white/[0.07]"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {event.is_exam ? (
                        <CalendarClock className="h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-300" strokeWidth={1.7} />
                      ) : (
                        <Users className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.7} />
                      )}
                      <span className="truncate text-[12px] font-medium leading-4 text-foreground">
                        {event.title}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {formatEventRange(event)}
                      {isDetailed && event.class_name ? ` · ${event.class_name}` : ""}
                    </p>
                  </button>
                );
              })}

              {dayClasses.map((entry) => {
                const course = entry.course_id ? courseById.get(entry.course_id) : undefined;
                const color = courseColor(entry, course);
                const name = subjectName(entry, course);
                return (
                  <button
                    key={`class-${entry.id}`}
                    type="button"
                    onClick={(e) => onOpenDetail({ kind: "timetable", entry }, e.currentTarget)}
                    style={{ borderLeftColor: color }}
                    className="w-full min-w-0 rounded-[7px] border border-black/[0.06] border-l-[3px] bg-black/[0.025] px-2 py-1.5 text-left transition-colors hover:bg-black/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/[0.08] dark:bg-white/[0.035] dark:hover:bg-white/[0.07]"
                  >
                    <span className="block truncate text-[12px] font-medium text-foreground">
                      {name}
                    </span>
                    <span className="block truncate font-mono text-[10.5px] tabular-nums text-muted-foreground">
                      {timeLabel(entry.start_time)}–{timeLabel(entry.end_time)}
                      {isDetailed && entry.location ? ` · ${entry.location}` : ""}
                    </span>
                  </button>
                );
              })}

              {!hasAny && isDetailed ? (
                <p className="px-1.5 py-2 text-[11.5px] text-muted-foreground/65">
                  Sin eventos
                </p>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}
