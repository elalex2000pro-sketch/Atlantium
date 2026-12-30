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
      className="rounded-2xl border border-white/15 bg-gradient-to-br from-[#1e3a8a] via-[#2563eb] to-[#3b82f6] px-5 py-4 text-white shadow-[0_14px_34px_-12px_rgba(29,78,216,0.52)] sm:px-6 sm:py-5"
    >
      <header
        data-dashboard-hero
        data-panel-id="hero"
        className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[12px] text-blue-100">
            <span className="font-medium text-white/90">{dateLabel}</span>
            {urgentCount > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/30 px-2 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-white ring-1 ring-white/25">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-300" />
                {urgentCount} urgente{urgentCount === 1 ? "" : "s"}
              </span>
            ) : null}
            {isDetailed && nextExamDays !== null && nextExamDays >= 0 ? (
              <span className="hidden items-center gap-1.5 rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10.5px] font-medium tabular-nums text-white ring-1 ring-white/20 sm:inline-flex">
                {nextExamDays === 0
                  ? "EXAMEN HOY"
                  : nextExamDays === 1
                    ? "EXAMEN MAÑANA"
                    : `EXAMEN D-${nextExamDays}`}
              </span>
            ) : null}
          </div>

          <h1 className="mt-1.5 text-[26px] leading-[1.15] tracking-[-0.025em] text-white [overflow-wrap:anywhere] sm:text-[28px]">
            <span className="font-normal text-blue-100">{greeting}</span>
            {isDetailed ? (
              <>
                <span className="font-normal text-blue-100">{", "}</span>
                <span className="font-semibold text-white">{name}</span>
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
            className="h-8 rounded-full bg-white px-3.5 text-[12.5px] font-semibold text-[#1d4ed8] shadow-sm hover:bg-blue-50"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2.4} />
            Nueva tarea
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={onCreateExam}
            aria-haspopup="dialog"
            className="h-8 rounded-full border border-white/25 bg-white/15 px-3 text-[12.5px] font-medium text-white hover:bg-white/25"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Nuevo examen
          </Button>
          <Link
            href="/planner"
            className="inline-flex h-8 touch-manipulation items-center gap-1 rounded-full px-2 text-[12.5px] font-medium text-blue-100 transition-colors hover:bg-white/15 hover:text-white"
          >
            Abrir planificador
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.9} />
          </Link>
        </div>
      </header>

      {/* Resumen diario integrado en la tarjeta protagonista */}
      <div className={`mt-3.5 flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-white/18 pt-3 text-[13px] ${blockCount ? "flex" : "hidden sm:flex"}`}>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {totalMinutes > 0 && (
            <div className="flex items-baseline gap-1.5">
              <span className="font-semibold tabular-nums text-white">
                {formatDurationEs(totalMinutes)}
              </span>
              <span className="text-[12.5px] text-blue-100">planificados hoy</span>
            </div>
          )}

          <div className="flex items-baseline gap-1.5">
            <span className="font-semibold tabular-nums text-white">{taskCount}</span>
            <span className="text-[12.5px] text-blue-100">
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
                  stroke="rgba(255,255,255,0.28)"
                  strokeWidth="2.8"
                />
                <circle
                  cx="12"
                  cy="12"
                  r="9"
                  fill="none"
                  stroke="#ffffff"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeDasharray={56.55}
                  strokeDashoffset={56.55 * (1 - Math.max(0, Math.min(100, planProgress)) / 100)}
                  style={{
                    transition: animate ? `stroke-dashoffset ${motionDuration}s ease-out` : "none",
                  }}
                />
              </svg>
              <span className="font-semibold tabular-nums text-white">{planProgress}%</span>
              <span className="text-[12.5px] text-blue-100">del plan</span>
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
              <span aria-hidden="true" className="hidden h-3 w-px bg-white/25 md:inline-block" />
              <div className="hidden items-baseline gap-1.5 md:flex">
                <span className="font-semibold tabular-nums text-white">{averageGrade}</span>
                <span className="text-[12.5px] text-blue-100">media</span>
              </div>
            </>
          ) : null}
        </div>

        {firstStart && lastEnd && (
          <span className="font-mono text-[11.5px] tabular-nums text-blue-100">
            {firstStart} – {lastEnd}
          </span>
        )}
      </div>
    </motion.div>
  );
}
