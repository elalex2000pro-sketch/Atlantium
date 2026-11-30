"use client";

import { CalendarClock, FileText, GraduationCap, Sparkles, Users } from "lucide-react";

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
        "mt-4 grid min-w-0 grid-cols-1 gap-2.5",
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
              "flex min-w-0 flex-col rounded-xl border p-2.5 transition-colors lg:min-h-[500px]",
              isSelected
                ? "border-primary/45 bg-primary/[0.045] ring-1 ring-primary/20 dark:border-primary/40 dark:bg-primary/[0.08]"
                : dayIsToday
                  ? "border-primary/25 bg-primary/[0.025] dark:border-primary/25 dark:bg-primary/[0.05]"
                  : isWeekend
                    ? "border-black/[0.055] bg-black/[0.018] dark:border-white/[0.06] dark:bg-white/[0.015]"
                    : "border-black/[0.07] bg-white/45 dark:border-white/[0.08] dark:bg-white/[0.025]",
            )}
          >
            <button
              type="button"
              onClick={() => selectDay(day.key)}
              aria-pressed={isSelected}
              aria-current={dayIsToday ? "date" : undefined}
              aria-label={`${longDate(day.key)}: ${dayExams.length} exámenes, ${dayTasks.length} tareas`}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1 text-left transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-white/45">
                  {WEEKDAYS[day.weekday]}
                </span>
                {dayIsToday && (
                  <span className="rounded-md bg-primary/12 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.06em] text-primary dark:bg-primary/25 dark:text-white">
                    Hoy
                  </span>
                )}
              </span>
              <span
                className={cn(
                  "flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[11.5px] font-semibold tabular-nums",
                  dayIsToday
                    ? "bg-primary text-primary-foreground"
                    : isSelected
                      ? "bg-primary/15 text-primary dark:bg-primary/25 dark:text-white"
                      : "text-slate-700 dark:text-white/75",
                )}
              >
                {day.date.getDate()}
              </span>
            </button>

            <div className="mt-2 flex min-h-0 flex-1 flex-col gap-1.5">
              {dayExams.map((exam) => {
                const course = exam.course_id ? courseById.get(exam.course_id) : undefined;
                const accent = course?.color?.trim() || "#d92b22";
                const countdown = examCountdown(day.key, todayKey);
                return (
                  <button
                    key={`exam-${exam.id}`}
                    type="button"
                    onClick={() => onOpenExam("edit", exam)}
                    style={{
                      borderLeftColor: accent,
                      backgroundColor: `color-mix(in srgb, ${accent} 10%, transparent)`,
                    }}
                    className="w-full min-w-0 rounded-lg border border-black/[0.06] border-l-[3px] px-2 py-1.5 text-left transition-colors hover:brightness-95 dark:border-white/[0.08]"
                  >
                    <div className="flex items-start justify-between gap-1.5">
                      <span className="flex min-w-0 items-center gap-1 text-[11.5px] font-semibold leading-4 text-slate-900 dark:text-white/95">
                        <GraduationCap className="h-3 w-3 shrink-0" style={{ color: accent }} />
                        <span className="truncate">{exam.title}</span>
                      </span>
                      {countdown && (
                        <span className="shrink-0 rounded bg-rose-500/15 px-1 py-0.5 text-[9px] font-semibold text-rose-700 dark:text-rose-300">
                          {countdown.shortLabel}
                        </span>
                      )}
                    </div>
                    {isDetailed && (
                      <p className="mt-0.5 truncate text-[10px] text-slate-500 dark:text-white/50">
                        {course?.name ?? "Examen"}
                        {exam.weight !== null ? ` · ${exam.weight}%` : ""}
                      </p>
                    )}
                  </button>
                );
              })}

              {dayImportant.map((event) => (
                <button
                  key={`important-${event.id}`}
                  type="button"
                  onClick={(e) => onOpenDetail({ kind: "important", event }, e.currentTarget)}
                  className="w-full min-w-0 rounded-lg border border-amber-500/20 border-l-[3px] border-l-amber-500 bg-amber-500/[0.09] px-2 py-1.5 text-left transition-colors hover:bg-amber-500/[0.15] dark:border-amber-400/20 dark:bg-amber-400/[0.08]"
                >
                  <span className="flex min-w-0 items-center gap-1 text-[11.5px] font-medium leading-4 text-amber-900 dark:text-amber-200">
                    <Sparkles className="h-3 w-3 shrink-0 text-amber-600 dark:text-amber-300" />
                    <span className="truncate">{event.title}</span>
                  </span>
                  {isDetailed && event.notes && (
                    <p className="mt-0.5 truncate text-[10px] text-amber-800/70 dark:text-amber-200/60">
                      {event.notes}
                    </p>
                  )}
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
                    style={{
                      borderLeftColor: accent,
                      backgroundColor: `color-mix(in srgb, ${accent} 9%, transparent)`,
                    }}
                    className="w-full min-w-0 rounded-lg border border-black/[0.06] border-l-[3px] px-2 py-1.5 text-left transition-colors hover:brightness-95 dark:border-white/[0.08]"
                  >
                    <div className="flex min-w-0 items-center gap-1">
                      <FileText className="h-3 w-3 shrink-0" style={{ color: accent }} />
                      <span className="truncate text-[11.5px] font-medium leading-4 text-slate-900 dark:text-white/90">
                        {task.title}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10px] tabular-nums text-slate-500 dark:text-white/50">
                      {dueTime ?? "Sin hora"}
                      {isDetailed ? ` · ${formatMinutes(task.estimated_minutes)}` : ""}
                      {isDetailed && course ? ` · ${course.name}` : ""}
                    </p>
                  </button>
                );
              })}

              {dayEvents.map((event) => {
                const accent = event.is_exam ? "#d92b22" : "#0ea5e9";
                return (
                  <button
                    key={`event-${event.id}`}
                    type="button"
                    onClick={(e) => onOpenDetail({ kind: "class_event", event }, e.currentTarget)}
                    style={{
                      borderLeftColor: accent,
                      backgroundColor: `color-mix(in srgb, ${accent} 9%, transparent)`,
                    }}
                    className="w-full min-w-0 rounded-lg border border-black/[0.06] border-l-[3px] px-2 py-1.5 text-left transition-colors hover:brightness-95 dark:border-white/[0.08]"
                  >
                    <div className="flex min-w-0 items-center gap-1">
                      {event.is_exam ? (
                        <CalendarClock className="h-3 w-3 shrink-0 text-rose-600 dark:text-rose-300" />
                      ) : (
                        <Users className="h-3 w-3 shrink-0 text-sky-600 dark:text-sky-300" />
                      )}
                      <span className="truncate text-[11.5px] font-medium leading-4 text-slate-900 dark:text-white/90">
                        {event.title}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[10px] tabular-nums text-slate-500 dark:text-white/50">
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
                    className="w-full min-w-0 rounded-lg border border-black/[0.06] border-l-[3px] bg-white/60 px-2 py-1 text-left transition-colors hover:bg-white/85 dark:border-white/[0.08] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                  >
                    <span className="block truncate text-[11px] font-medium text-slate-800 dark:text-white/85">
                      {name}
                    </span>
                    <span className="block truncate text-[9.5px] tabular-nums text-slate-500 dark:text-white/45">
                      {timeLabel(entry.start_time)}–{timeLabel(entry.end_time)}
                      {isDetailed && entry.location ? ` · ${entry.location}` : ""}
                    </span>
                  </button>
                );
              })}

              {!hasAny && isDetailed && (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-black/[0.06] px-2 py-4 text-center text-[10.5px] text-slate-400 dark:border-white/[0.07] dark:text-white/25">
                  Sin eventos
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
