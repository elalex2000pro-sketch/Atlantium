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
  markedDayKeys,
  onShiftWeek,
  density = "detailed",
  selectedDayKey,
  onSelectDay,
  animate = true,
  motionDuration = 0.2,
  variants = DASHBOARD_ITEM,
  embedded = false,
  showPreview = false,
}: {
  month: string;
  days: WeekDay[];
  items: CalendarItem[];
  markedDayKeys?: ReadonlySet<string>;
  onShiftWeek: (delta: number) => void;
  density?: "essential" | "detailed";
  selectedDayKey?: string;
  onSelectDay?: (key: string) => void;
  animate?: boolean;
  motionDuration?: number;
  variants?: Variants;
  embedded?: boolean;
  showPreview?: boolean;
}) {
  const isDetailed = density === "detailed";
  const activeKey = selectedDayKey ?? days.find((day) => day.isToday)?.key;

  return (
    <motion.section
      variants={variants}
      data-panel-id="calendar"
      className={cn(
        "flex flex-col",
        embedded
          ? "border-b border-black/[0.06] pb-4 dark:border-white/[0.08]"
          : "app-glass rounded-[14px] p-4",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <CalendarDays className="h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" strokeWidth={1.8} />
          <div className="min-w-0">
            <h2 className="truncate text-[14.5px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-slate-100">
              Calendario
            </h2>
            {isDetailed ? (
              <p className="truncate text-[11.5px] text-slate-500 dark:text-slate-400">{month}</p>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onShiftWeek(-1)}
            aria-label="Semana anterior"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-black/[0.07] bg-white/60 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onShiftWeek(1)}
            aria-label="Semana siguiente"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-black/[0.07] bg-white/60 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-slate-300 dark:hover:bg-white/[0.1] dark:hover:text-white"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-7 gap-1">
        {days.map((day) => {
          const isSelected = day.key === activeKey && !day.isPast;
          const disabled = Boolean(day.isPast);
          const hasBlocks = Boolean(markedDayKeys?.has(day.key));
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
                "relative flex min-w-0 flex-col items-center gap-1 rounded-[10px] py-1.5 text-center transition-colors",
                disabled
                  ? "cursor-not-allowed opacity-35"
                  : "hover:bg-black/[0.04] dark:hover:bg-white/[0.06]",
              )}
            >
              {isSelected ? (
                animate ? (
                  <motion.span
                    layoutId="dashboard-week-day-active"
                    transition={{ duration: motionDuration, ease: [0.22, 1, 0.36, 1] }}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-[10px] border border-primary/35 bg-primary/10 dark:bg-primary/15"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-[10px] border border-primary/35 bg-primary/10 dark:bg-primary/15"
                  />
                )
              ) : null}
              <span className="relative z-10 text-[10.5px] font-medium uppercase tracking-[0.04em] text-slate-500 dark:text-slate-400">
                {day.weekday}
              </span>
              <span
                className={cn(
                  "relative z-10 flex h-6 w-6 items-center justify-center rounded-full font-mono text-[12.5px] font-semibold tabular-nums",
                  day.isToday
                    ? "bg-primary text-primary-foreground"
                    : isSelected
                      ? "text-primary dark:text-white"
                      : "text-slate-700 dark:text-slate-200",
                )}
              >
                {day.day}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "relative z-10 h-1 w-1 rounded-full transition-opacity",
                  hasBlocks && !disabled
                    ? isSelected
                      ? "bg-primary opacity-100"
                      : "bg-slate-400 opacity-80 dark:bg-slate-400"
                    : "opacity-0",
                )}
              />
            </button>
          );
        })}
      </div>

      {days.some((day) => day.isPast) ? (
        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
          Solo se muestran bloques desde hoy según tu plan actual.
        </p>
      ) : null}

      {showPreview && !embedded ? (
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
