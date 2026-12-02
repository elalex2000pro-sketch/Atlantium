"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ArrowUpRight } from "lucide-react";

import { DASHBOARD_ITEM, PRIORITY_COLOR, formatTime, isNow } from "@/lib/dashboard";
import { cn, formatMinutes } from "@/lib/utils";

type HorizonBlock = {
  task_id: string;
  title: string;
  start_at: string;
  end_at: string;
  priority: string;
  course_name?: string | null;
  completed?: boolean;
};

function currentTimePosition(items: HorizonBlock[]): number | null {
  if (items.length === 0) return null;
  const starts = items.map((item) => new Date(item.start_at).getTime());
  const ends = items.map((item) => new Date(item.end_at).getTime());
  const minTime = Math.min(...starts);
  const maxTime = Math.max(...ends);
  if (!Number.isFinite(minTime) || !Number.isFinite(maxTime) || maxTime <= minTime) {
    return null;
  }
  const now = Date.now();
  if (now < minTime || now > maxTime) return null;
  return Math.max(2, Math.min(98, ((now - minTime) / (maxTime - minTime)) * 100));
}

export function DashboardHero({
  dateLabel,
  greeting,
  name,
  taskCount,
  planProgress,
  urgentCount,
  todayItems = [],
  totalMinutes = 0,
  averageGrade = null,
  nextExamDays = null,
  density = "detailed",
  animate = true,
  motionDuration = 0.28,
  variants = DASHBOARD_ITEM,
}: {
  dateLabel: string;
  greeting: string;
  name: string;
  taskCount: number;
  planProgress: number;
  impulse?: string;
  urgentCount: number;
  todayItems?: HorizonBlock[];
  totalMinutes?: number;
  averageGrade?: string | null;
  nextExamDays?: number | null;
  density?: "essential" | "detailed";
  animate?: boolean;
  motionDuration?: number;
  variants?: Variants;
}) {
  const isDetailed = density === "detailed";
  const blockCount = todayItems.length;
  const needlePercent = currentTimePosition(todayItems);
  const firstStart = blockCount > 0 ? formatTime(todayItems[0].start_at) : null;
  const lastEnd = blockCount > 0 ? formatTime(todayItems[blockCount - 1].end_at) : null;
  const progressWidth = `${Math.max(0, Math.min(100, planProgress))}%`;

  return (
    <motion.div variants={variants} className="space-y-3">
      <header
        data-dashboard-hero
        data-panel-id="hero"
        className="flex flex-col gap-2.5 sm:flex-row sm:items-end sm:justify-between"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center rounded-md border border-black/[0.06] bg-white/65 px-2 py-0.5 text-[11.5px] font-medium text-slate-600 backdrop-blur-xl dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-slate-300">
              {dateLabel}
            </span>
            {blockCount > 0 ? (
              <span className="text-[12px] font-medium text-slate-500 dark:text-slate-400">
                {blockCount} bloque{blockCount === 1 ? "" : "s"} hoy
              </span>
            ) : null}
          </div>
          <h1 className="mt-1 text-[26px] font-semibold leading-[1.12] tracking-[-0.03em] text-slate-900 dark:text-slate-100 sm:text-[30px]">
            {isDetailed ? `${greeting}, ${name}.` : greeting}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {urgentCount > 0 ? (
            <span className="inline-flex h-7 items-center rounded-md border border-rose-500/20 bg-rose-500/10 px-2.5 text-[11.5px] font-medium tabular-nums text-rose-700 dark:border-rose-400/20 dark:text-rose-300">
              {urgentCount} urgente{urgentCount === 1 ? "" : "s"}
            </span>
          ) : null}
          {isDetailed && nextExamDays !== null && nextExamDays >= 0 ? (
            <span className="inline-flex h-7 items-center rounded-md border border-black/[0.07] bg-black/[0.03] px-2.5 text-[11.5px] font-medium tabular-nums text-slate-600 dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-slate-300">
              {nextExamDays === 0
                ? "Examen hoy"
                : nextExamDays === 1
                  ? "Examen mañana"
                  : `Examen en ${nextExamDays} d`}
            </span>
          ) : null}
          <Link
            href="/planner"
            className="inline-flex h-8 touch-manipulation items-center gap-1 rounded-lg border border-black/[0.08] bg-white/75 px-3 text-[12px] font-medium text-slate-700 transition-colors hover:bg-white hover:text-slate-950 dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-slate-200 dark:hover:bg-white/[0.11] dark:hover:text-white"
          >
            Abrir planificador
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      {/* Cinta de Horizonte Diario: resumen visual compacto de bloques, tareas y progreso */}
      <div className="app-glass rounded-[14px] p-3.5 sm:p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
          <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[20px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-slate-900 dark:text-slate-100">
                {totalMinutes > 0 ? formatMinutes(totalMinutes) : "0m"}
              </span>
              <span className="text-[12px] text-slate-500 dark:text-slate-400">
                planificados hoy
              </span>
            </div>

            <div className="flex items-baseline gap-1.5">
              <span className="text-[20px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-slate-900 dark:text-slate-100">
                {taskCount}
              </span>
              <span className="text-[12px] text-slate-500 dark:text-slate-400">
                activa{taskCount === 1 ? "" : "s"}
              </span>
            </div>

            <div className="flex items-baseline gap-1.5">
              <span className="text-[20px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-slate-900 dark:text-slate-100">
                {planProgress}%
              </span>
              <span className="text-[12px] text-slate-500 dark:text-slate-400">
                del plan
              </span>
            </div>

            {isDetailed && averageGrade && averageGrade !== "—" ? (
              <div className="hidden items-baseline gap-1.5 sm:flex">
                <span className="text-[20px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-slate-900 dark:text-slate-100">
                  {averageGrade}
                </span>
                <span className="text-[12px] text-slate-500 dark:text-slate-400">
                  media
                </span>
              </div>
            ) : null}
          </div>

          {firstStart && lastEnd ? (
            <span className="hidden font-mono text-[11.5px] tabular-nums text-slate-500 dark:text-slate-400 sm:inline">
              {firstStart} – {lastEnd}
            </span>
          ) : null}
        </div>

        {blockCount > 0 ? (
          <div className="relative mt-3 rounded-[10px] border border-black/[0.06] bg-black/[0.025] p-1.5 dark:border-white/[0.07] dark:bg-white/[0.03]">
            <div className="grid gap-1.5 sm:grid-cols-3">
              {todayItems.slice(0, 3).map((item) => {
                const color = PRIORITY_COLOR[item.priority] ?? "#3b82f6";
                const current = isNow(item);
                return (
                  <motion.div
                    key={`horizon-${item.task_id}-${item.start_at}`}
                    whileHover={animate ? { y: -1 } : undefined}
                    transition={{ type: "spring", stiffness: 420, damping: 32 }}
                    className={cn(
                      "flex min-w-0 items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 transition-colors",
                      current
                        ? "border-primary/35 bg-primary/[0.08] dark:border-primary/40 dark:bg-primary/[0.14]"
                        : "border-black/[0.05] bg-white/75 dark:border-white/[0.07] dark:bg-white/[0.04]",
                    )}
                    style={{ borderLeftWidth: "3px", borderLeftColor: color }}
                  >
                    <span
                      className={cn(
                        "min-w-0 truncate text-[12px] font-medium",
                        item.completed
                          ? "text-slate-400 line-through dark:text-slate-500"
                          : "text-slate-800 dark:text-slate-100",
                      )}
                    >
                      {item.title}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {formatTime(item.start_at)}
                    </span>
                  </motion.div>
                );
              })}
            </div>
            {needlePercent !== null ? (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-0 top-0 hidden w-[2px] rounded-full bg-primary sm:block"
                style={{ left: `${needlePercent}%` }}
              >
                <span className="absolute -left-[3px] -top-1 h-2 w-2 rounded-full bg-primary ring-2 ring-white dark:ring-slate-900" />
              </span>
            ) : null}
          </div>
        ) : (
          <div className="mt-3 flex items-center gap-3">
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={planProgress}
              aria-label="Progreso del plan diario"
              className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.09]"
            >
              <div
                className="h-full rounded-full bg-primary"
                style={{
                  width: progressWidth,
                  transition: animate ? `width ${motionDuration}s ease-out` : "none",
                }}
              />
            </div>
            <span className="shrink-0 text-[11.5px] text-slate-500 dark:text-slate-400">
              {taskCount > 0 ? "Sin bloques hoy" : "Día despejado"}
            </span>
          </div>
        )}
      </div>
    </motion.div>
  );
}
