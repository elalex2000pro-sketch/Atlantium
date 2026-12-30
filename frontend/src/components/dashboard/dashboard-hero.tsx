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
      className="ws-surface overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ws-border)] bg-primary/[0.06] px-4 py-2 dark:bg-primary/[0.11]">
        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
          <span className="h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
          <span className="font-medium text-foreground/85">{dateLabel}</span>
          {urgentCount > 0 ? (
            <span className="inline-flex items-center gap-1 rounded bg-rose-500/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-rose-700 dark:text-rose-300">
              {urgentCount} urgente{urgentCount === 1 ? "" : "s"}
            </span>
          ) : null}
          {isDetailed && nextExamDays !== null && nextExamDays >= 0 ? (
            <span className="hidden items-center rounded bg-primary/12 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-primary sm:inline-flex">
              {nextExamDays === 0
                ? "EXAMEN HOY"
                : nextExamDays === 1
                  ? "EXAMEN MAÑANA"
                  : `EXAMEN D-${nextExamDays}`}
            </span>
          ) : null}
        </div>
        {firstStart && lastEnd && (
          <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
            {firstStart} – {lastEnd}
          </span>
        )}
      </div>

      <header
        data-dashboard-hero
        data-panel-id="hero"
        className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5 sm:py-4"
      >
        <div className="min-w-0 sm:flex-[1_1_18rem]">
          <h1 className="text-[22px] leading-[1.2] tracking-[-0.02em] text-foreground [overflow-wrap:anywhere] sm:text-[24px]">
            <span className="font-normal text-muted-foreground">{greeting}</span>
            {isDetailed ? (
              <>
                <span className="font-normal text-muted-foreground">{", "}</span>
                <span className="font-semibold text-foreground">{name}</span>
              </>
            ) : null}
          </h1>
        </div>

        <div className="flex max-w-full flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            onClick={onCreate}
            aria-haspopup="dialog"
            className="h-8 rounded-[8px] px-3 text-[12.5px]"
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
            className="h-8 rounded-[8px] border border-[var(--ws-border)] px-3 text-[12.5px]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Nuevo examen
          </Button>
          <Link
            href="/planner"
            aria-label="Abrir planificador"
            className="inline-flex h-11 md:h-8 touch-manipulation items-center gap-1 rounded-[8px] px-2 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-primary/[0.08] hover:text-primary"
          >
            Planificador
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.8} />
          </Link>
        </div>
      </header>

      {/* Pie de métricas compacto y equilibrado */}
      <div className={`flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-[var(--ws-border)] bg-black/[0.018] px-4 py-2.5 text-[12.5px] dark:bg-white/[0.025] sm:px-5 ${blockCount ? "flex" : "hidden sm:flex"}`}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {totalMinutes > 0 && (
            <div className="flex items-baseline gap-1.5">
              <span className="font-semibold tabular-nums text-foreground">
                {formatDurationEs(totalMinutes)}
              </span>
              <span className="text-[12px] text-muted-foreground">planificados hoy</span>
            </div>
          )}

          <div className="flex items-baseline gap-1.5">
            <span className="font-semibold tabular-nums text-foreground">{taskCount}</span>
            <span className="text-[12px] text-muted-foreground">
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
                  strokeWidth="2.8"
                  className="text-primary/15"
                />
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.8"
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
              <span className="text-[12px] text-muted-foreground">del plan</span>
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
              <span aria-hidden="true" className="hidden h-3 w-px bg-[var(--ws-border)] md:inline-block" />
              <div className="hidden items-baseline gap-1.5 md:flex">
                <span className="font-semibold tabular-nums text-foreground">{averageGrade}</span>
                <span className="text-[12px] text-muted-foreground">media</span>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </motion.div>
  );
}
