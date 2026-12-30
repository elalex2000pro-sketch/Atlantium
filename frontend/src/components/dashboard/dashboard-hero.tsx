"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ChevronRight, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DASHBOARD_ITEM, formatTime } from "@/lib/dashboard";
import { formatDurationEs } from "@/lib/utils";

type HorizonBlock = {
  task_id: string;
  title: string;
  start_at: string;
  end_at: string;
  priority: string;
  course_name?: string | null;
  completed?: boolean;
};

export function DashboardHero({
  dateLabel,
  greeting,
  name,
  onCreate,
  onCreateExam,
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
  onCreate: () => void;
  onCreateExam: () => void;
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
  const firstStart = blockCount > 0 ? formatTime(todayItems[0].start_at) : null;
  const lastEnd = blockCount > 0 ? formatTime(todayItems[blockCount - 1].end_at) : null;
  const progressWidth = `${Math.max(0, Math.min(100, planProgress))}%`;

  return (
    <motion.div
      variants={variants}
      className="rounded-2xl border border-primary/15 bg-gradient-to-br from-primary/[0.09] via-white/90 to-purple-500/[0.06] px-4 py-3.5 shadow-[0_6px_24px_-14px_rgba(37,99,235,0.22)] backdrop-blur-xl dark:border-primary/25 dark:from-primary/[0.18] dark:via-[#141a2b]/90 dark:to-purple-500/[0.12] sm:px-5 sm:py-4"
    >
      <header
        data-dashboard-hero
        data-panel-id="hero"
        className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] text-muted-foreground">
            <span className="font-medium text-foreground/80">{dateLabel}</span>
            {urgentCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/[0.12] px-2 py-0.5 text-[11px] font-medium tabular-nums text-rose-700 ring-1 ring-rose-500/20 dark:text-rose-300">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                {urgentCount} urgente{urgentCount === 1 ? "" : "s"}
              </span>
            ) : null}
            {isDetailed && nextExamDays !== null && nextExamDays >= 0 ? (
              <span className="hidden items-center gap-1.5 rounded-full bg-primary/[0.11] px-2 py-0.5 text-[11px] font-medium tabular-nums text-primary ring-1 ring-primary/20 sm:inline-flex">
                {nextExamDays === 0
                  ? "Examen hoy"
                  : nextExamDays === 1
                    ? "Examen mañana"
                    : `Examen en ${nextExamDays} días`}
              </span>
            ) : null}
          </div>

          <h1 className="mt-1.5 text-[26px] leading-[1.15] tracking-[-0.025em] [overflow-wrap:anywhere] sm:text-[28px]">
            <span className="font-normal text-muted-foreground">{greeting}</span>
            {isDetailed ? (
              <>
                <span className="font-normal text-muted-foreground">{", "}</span>
                <span className="font-semibold text-foreground">{name}</span>
              </>
            ) : null}
          </h1>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          <Button
            type="button"
            size="sm"
            onClick={onCreate}
            aria-haspopup="dialog"
            className="h-8 rounded-[9px] px-3.5 text-[12.5px] shadow-[0_4px_14px_-4px_rgba(37,99,235,0.55)]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
            Nueva tarea
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={onCreateExam}
            aria-haspopup="dialog"
            className="h-8 rounded-[9px] border border-primary/15 bg-white/80 px-3 text-[12.5px] hover:bg-white dark:bg-white/[0.08] dark:hover:bg-white/[0.12]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Nuevo examen
          </Button>
          <Link
            href="/planner"
            className="inline-flex h-8 touch-manipulation items-center gap-1 rounded-[9px] px-2 text-[12.5px] font-medium text-primary transition-colors hover:bg-primary/[0.08]"
          >
            Abrir planificador
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.9} />
          </Link>
        </div>
      </header>

      {/* Resumen diario con anillo de progreso y cifras tabulares vivas */}
      <div className={`mt-3.5 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-primary/10 pt-3 text-[13px] ${blockCount ? "flex" : "hidden sm:flex"}`}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {totalMinutes > 0 && (
            <div className="flex items-baseline gap-1.5">
              <span className="font-semibold tabular-nums text-foreground">
                {formatDurationEs(totalMinutes)}
              </span>
              <span className="text-[12.5px] text-muted-foreground">planificados hoy</span>
            </div>
          )}

          <div className="flex items-baseline gap-1.5">
            <span className="font-semibold tabular-nums text-foreground">{taskCount}</span>
            <span className="text-[12.5px] text-muted-foreground">
              {taskCount === 1 ? "tarea activa" : "tareas activas"}
            </span>
          </div>

          {blockCount > 0 && (
            <div className="flex items-center gap-2">
              <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0 -rotate-90" aria-hidden="true">
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  className="text-foreground/[0.12]"
                />
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={56.55}
                  strokeDashoffset={56.55 * (1 - Math.max(0, Math.min(100, planProgress)) / 100)}
                  className="text-primary"
                  style={{
                    transition: animate ? `stroke-dashoffset ${motionDuration}s ease-out` : "none",
                  }}
                />
              </svg>
              <span className="font-semibold tabular-nums text-foreground">{planProgress}%</span>
              <span className="text-[12.5px] text-muted-foreground">del plan</span>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={planProgress}
                aria-label="Progreso del plan diario"
                className="sr-only"
              >
                <div style={{ width: progressWidth }} />
              </div>
            </div>
          )}

          {isDetailed && averageGrade && averageGrade !== "—" ? (
            <>
              <span aria-hidden="true" className="hidden h-3 w-px bg-black/[0.08] dark:bg-white/[0.1] md:inline-block" />
              <div className="hidden items-baseline gap-1.5 md:flex">
                <span className="font-semibold tabular-nums text-foreground">{averageGrade}</span>
                <span className="text-[12.5px] text-muted-foreground">media</span>
              </div>
            </>
          ) : null}
        </div>

        {firstStart && lastEnd && (
          <span className="text-[12px] tabular-nums text-muted-foreground">
            {firstStart} – {lastEnd}
          </span>
        )}
      </div>
    </motion.div>
  );
}
