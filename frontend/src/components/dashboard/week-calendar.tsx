"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";

import { DASHBOARD_ITEM, PRIORITY_COLOR, capitalize, formatTime } from "@/lib/dashboard";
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
          ? "border-b border-black/[0.06] px-4 pb-4 pt-4 dark:border-white/[0.07] sm:px-5 sm:pt-5"
          : "ws-surface p-4",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="truncate text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
            Calendario
          </h2>
          {isDetailed ? (
            <span className="truncate text-[12px] text-muted-foreground">{month}</span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onShiftWeek(-1)}
            aria-label="Semana anterior"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground active:scale-[0.97] dark:hover:bg-white/[0.06]"
          >
            <ChevronLeft className="h-4 w-4" strokeWidth={1.7} />
          </button>
          <button
            type="button"
            onClick={() => onShiftWeek(1)}
            aria-label="Semana siguiente"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground active:scale-[0.97] dark:hover:bg-white/[0.06]"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={1.7} />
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
                "relative flex min-w-0 flex-col items-center gap-1 rounded-[8px] py-1.5 text-center transition-colors",
                disabled
                  ? "cursor-not-allowed opacity-35"
                  : "hover:bg-black/[0.035] dark:hover:bg-white/[0.045]",
              )}
            >
              {isSelected ? (
                animate ? (
                  <motion.span
                    layoutId="dashboard-week-day-active"
                    transition={{ duration: motionDuration, ease: [0.22, 1, 0.36, 1] }}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-[8px] bg-black/[0.05] ring-1 ring-black/[0.06] dark:bg-white/[0.08] dark:ring-white/[0.09]"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-[8px] bg-black/[0.05] ring-1 ring-black/[0.06] dark:bg-white/[0.08] dark:ring-white/[0.09]"
                  />
                )
              ) : null}
              <span className="relative z-10 text-[11.5px] font-normal text-muted-foreground">
                {capitalize(day.weekday)}
              </span>
              <span
                className={cn(
                  "relative z-10 flex h-6 w-6 items-center justify-center rounded-full font-mono text-[12.5px] font-medium tabular-nums",
                  day.isToday
                    ? "bg-primary font-semibold text-primary-foreground"
                    : isSelected
                      ? "font-semibold text-foreground"
                      : "text-foreground/85",
                )}
              >
                {day.day}
              </span>
              <span
                aria-hidden="true"
                className={cn(
                  "relative z-10 h-1 w-1 rounded-full transition-opacity",
                  hasBlocks && !disabled
                    ? isSelected || day.isToday
                      ? "bg-primary opacity-100"
                      : "bg-muted-foreground/70 opacity-85"
                    : "opacity-0",
                )}
              />
            </button>
          );
        })}
      </div>

      {days.some((day) => day.isPast) ? (
        <p className="mt-2.5 text-[11.5px] text-muted-foreground">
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
                  className="flex items-center gap-2.5 rounded-[7px] px-1.5 py-1.5 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: PRIORITY_COLOR[item.priority] ?? "#8e8e93" }}
                  />
                  <span className="w-10 shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {formatTime(item.start_at)}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-foreground/85">
                    {item.title}
                  </span>
                </div>
              ))
            ) : (
              <p className="py-2 text-[12px] text-muted-foreground">
                Sin bloques en esta semana.
              </p>
            )}
          </div>

          <Link
            href="/planner"
            className="mt-3 inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            Ver calendario completo
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.7} />
          </Link>
        </>
      ) : null}
    </motion.section>
  );
}
