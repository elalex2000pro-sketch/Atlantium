"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ArrowUpRight } from "lucide-react";

import { DASHBOARD_ITEM } from "@/lib/dashboard";

export function DashboardHero({
  dateLabel,
  greeting,
  name,
  taskCount,
  planProgress,
  urgentCount,
  density = "detailed",
  variants = DASHBOARD_ITEM,
}: {
  dateLabel: string;
  greeting: string;
  name: string;
  taskCount: number;
  planProgress: number;
  impulse?: string;
  urgentCount: number;
  density?: "essential" | "detailed";
  variants?: Variants;
}) {
  const isDetailed = density === "detailed";

  return (
    <motion.header
      variants={variants}
      data-dashboard-hero
      data-panel-id="hero"
      className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
    >
      <div className="min-w-0">
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.06] bg-white/55 px-2.5 py-1 text-[11px] font-medium text-slate-600 backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.06] dark:text-white/60">
          {dateLabel}
        </span>
        <h1 className="mt-1.5 text-[28px] font-semibold leading-[1.08] tracking-[-0.035em] text-slate-900 dark:text-white sm:text-[34px]">
          {isDetailed ? `${greeting}, ${name}.` : greeting}
        </h1>
        {isDetailed ? (
          <p className="mt-1.5 text-[13px] leading-5 text-slate-600 dark:text-white/60">
            {taskCount > 0
              ? `Tienes ${taskCount} tarea${taskCount === 1 ? "" : "s"} pendiente${
                  taskCount === 1 ? "" : "s"
                } · ${planProgress}% del plan de hoy completado.`
              : "No tienes tareas pendientes hoy."}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {urgentCount > 0 ? (
          <span className="inline-flex h-8 items-center rounded-lg border border-rose-500/20 bg-rose-500/10 px-2.5 text-[11px] font-semibold text-rose-700 dark:border-rose-400/20 dark:text-rose-300">
            {urgentCount} urgente{urgentCount === 1 ? "" : "s"}
          </span>
        ) : null}
        <Link
          href="/planner"
          className="inline-flex h-9 touch-manipulation items-center gap-1.5 rounded-lg bg-primary px-3.5 text-[12px] font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
        >
          Abrir planificador
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </motion.header>
  );
}
