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
      className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"
    >
      <div className="min-w-0">
        <h1 className="text-[28px] font-semibold leading-[1.1] tracking-[-0.03em] text-slate-900 dark:text-white sm:text-[32px]">
          {isDetailed ? `${greeting}, ${name}.` : greeting}
        </h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-md border border-black/[0.06] bg-white/60 px-2 py-0.5 text-[11.5px] font-medium text-slate-600 backdrop-blur-xl dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-white/60">
            {dateLabel}
          </span>
          {isDetailed ? (
            <p className="text-[12.5px] text-slate-500 dark:text-white/50">
              {taskCount > 0
                ? `${taskCount} pendiente${taskCount === 1 ? "" : "s"} · ${planProgress}% del plan`
                : "Sin tareas pendientes hoy"}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {urgentCount > 0 ? (
          <span className="inline-flex h-7 items-center rounded-md border border-rose-500/20 bg-rose-500/10 px-2 text-[11px] font-semibold text-rose-700 dark:border-rose-400/20 dark:text-rose-300">
            {urgentCount} urgente{urgentCount === 1 ? "" : "s"}
          </span>
        ) : null}
        <Link
          href="/planner"
          className="inline-flex h-8 touch-manipulation items-center gap-1 rounded-lg border border-black/[0.08] bg-white/70 px-3 text-[12px] font-medium text-slate-700 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.11] dark:hover:text-white"
        >
          Abrir planificador
          <ArrowUpRight className="h-3.5 w-3.5" />
        </Link>
      </div>
    </motion.header>
  );
}
