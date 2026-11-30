"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";

import { DASHBOARD_ITEM, PRIORITY_COLOR, formatTime } from "@/lib/dashboard";
import { cn } from "@/lib/utils";

type WeekDay = { key: string; weekday: string; day: number; isToday: boolean; isPast?: boolean };
type CalendarItem = { start_at: string; title: string; priority: string };

export function WeekCalendar({
  month,
  days,
  items,
  onShiftWeek,
  density = "detailed",
  selectedDayKey,
  onSelectDay,
  animate = true,
  motionDuration = 0.2,
  variants = DASHBOARD_ITEM,
  embedded = false,
}: {
  month: string;
  days: WeekDay[];
  items: CalendarItem[];
  onShiftWeek: (delta: number) => void;
  density?: "essential" | "detailed";
  selectedDayKey?: string;
  onSelectDay?: (key: string) => void;
  animate?: boolean;
  motionDuration?: number;
  variants?: Variants;
  embedded?: boolean;
}) {
  const isDetailed = density === "detailed";
  const activeKey = selectedDayKey ?? days.find((day) => day.isToday)?.key;

  return (
    <motion.section
      variants={variants}
      data-panel-id="calendar"
      className={cn(
        "flex flex-col",
        embedded ? "pb-4 border-b border-black/[0.06] dark:border-white/[0.08]" : "app-glass rounded-2xl p-4 sm:p-5",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <CalendarDays className="h-4 w-4 shrink-0 text-slate-500 dark:text-white/55" strokeWidth={1.8} />
          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">
              {isDetailed ? `Agenda académica · ${month}` : "Tu agenda"}
            </h2>
            {!isDetailed ? (
              <p className="text-[11px] text-slate-500 dark:text-white/45">{month}</p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onShiftWeek(-1)}
            aria-label="Semana anterior"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/[0.07] bg-white/60 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/10 dark:bg-white/[0.05] dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onShiftWeek(1)}
            aria-label="Semana siguiente"
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-black/[0.07] bg-white/60 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/10 dark:bg-white/[0.05] dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-7 gap-1">
        {days.map((day) => {
          const isSelected = day.key === activeKey && !day.isPast;
          const disabled = Boolean(day.isPast);
          return (
            <button
              key={day.key}
              type="button"
              disabled={disabled}
              title={disabled ? "No hay historial de días anteriores en esta vista" : undefined}
              onClick={() => {
                if (!disabled) onSelectDay?.(day.key);
              }}
              aria-pressed={isSelected}
              className={cn(
                "relative flex min-w-0 flex-col items-center gap-1 rounded-lg py-1.5 text-center transition-colors",
                disabled
                  ? "cursor-not-allowed opacity-40"
                  : "hover:bg-black/[0.035] dark:hover:bg-white/[0.05]",
              )}
            >
              {isSelected ? (
                animate ? (
                  <motion.span
                    layoutId="dashboard-week-day-active"
                    transition={{ duration: motionDuration, ease: "easeOut" }}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-primary/12 ring-1 ring-primary/25 dark:bg-primary/20"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-primary/12 ring-1 ring-primary/25 dark:bg-primary/20"
                  />
                )
              ) : null}
              <span className="relative z-10 text-[9.5px] font-medium uppercase tracking-[0.06em] text-slate-500 dark:text-white/45">
                {day.weekday}
              </span>
              <span
                className={cn(
                  "relative z-10 flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-semibold tabular-nums",
                  day.isToday
                    ? "bg-primary text-primary-foreground"
                    : isSelected
                      ? "text-primary dark:text-white"
                      : "text-slate-700 dark:text-white/75",
                )}
              >
                {day.day}
              </span>
            </button>
          );
        })}
      </div>

      {days.some((day) => day.isPast) ? (
        <p className="mt-2 text-[10.5px] text-slate-500 dark:text-white/40">
          Solo se muestran bloques desde hoy según tu plan actual.
        </p>
      ) : null}

      {!embedded ? (
        <>
          <div className="mt-3 min-h-0 flex-1 space-y-1 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            {items.length > 0 ? (
              items.map((item, index) => (
                <div
                  key={`${item.start_at}-${item.title}-${index}`}
                  className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: PRIORITY_COLOR[item.priority] ?? "#8e8e93" }}
                  />
                  <span className="w-10 shrink-0 text-[10.5px] font-medium tabular-nums text-slate-500 dark:text-white/45">
                    {formatTime(item.start_at)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-slate-700 dark:text-white/80">
                    {item.title}
                  </span>
                </div>
              ))
            ) : (
              <p className="rounded-lg border border-dashed border-black/[0.08] px-3 py-2.5 text-[11px] leading-4 text-slate-500 dark:border-white/10 dark:text-white/45">
                Sin bloques en esta semana.
              </p>
            )}
          </div>

          <Link
            href="/planner"
            className="mt-3 inline-flex items-center gap-1 text-[11.5px] font-semibold text-slate-600 transition-colors hover:text-slate-900 dark:text-white/55 dark:hover:text-white"
          >
            Ver calendario completo
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </>
      ) : null}
    </motion.section>
  );
}
