"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ArrowUpRight, Plus } from "lucide-react";

import { Button } from "@/components/ui/button";
import { DASHBOARD_ITEM, formatTime } from "@/lib/dashboard";
import { formatMinutes } from "@/lib/utils";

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
      className="border-b border-black/[0.06] pb-5 dark:border-white/[0.07]"
    >
      <header
        data-dashboard-hero
        data-panel-id="hero"
        className="flex flex-wrap items-end justify-between gap-3"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-muted-foreground">
            <span className="-ml-1.5 inline-flex items-center rounded-[5px] px-1.5 py-0.5 font-medium backdrop-blur-xl">
              {dateLabel}
            </span>
            {urgentCount > 0 ? (
              <>
                <span aria-hidden="true" className="opacity-40">·</span>
                <span className="inline-flex items-center gap-1.5 font-medium tabular-nums text-rose-600 dark:text-rose-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                  {urgentCount} urgente{urgentCount === 1 ? "" : "s"}
                </span>
              </>
            ) : null}
            {isDetailed && nextExamDays !== null && nextExamDays >= 0 ? (
              <span className="hidden items-center gap-x-2.5 sm:inline-flex">
                <span aria-hidden="true" className="opacity-40">·</span>
                <span className="font-medium tabular-nums text-foreground/75">
                  {nextExamDays === 0
                    ? "Examen hoy"
                    : nextExamDays === 1
                      ? "Examen mañana"
                      : `Examen en ${nextExamDays} días`}
                </span>
              </span>
            ) : null}
          </div>

          <h1 className="mt-1 text-[26px] font-semibold leading-[1.15] tracking-[-0.026em] text-foreground [overflow-wrap:anywhere] sm:text-[30px]">
            <span
              className="relative inline-block pb-[3px] text-[31px] font-normal leading-[1.06] tracking-[-0.005em] sm:text-[36px]"
              style={{ fontFamily: '"Caveat Brush", cursive' }}
            >
              {greeting}
              <svg
                aria-hidden="true"
                viewBox="0 0 220 14"
                preserveAspectRatio="none"
                className="pointer-events-none absolute -bottom-[1px] left-[-1%] h-[9px] w-[102%] text-[#f5d547]/75 dark:text-[#f5db68]/45"
              >
                <path
                  d="M2 9.5C38 5.2 92 4.1 146 6.4C178 7.8 199 6.6 218 4.4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M12 11.4C64 8.1 132 7.8 206 9.6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  opacity="0.7"
                />
              </svg>
            </span>
            {isDetailed ? (
              <>
                {", "}
                <span className="italic">{name}</span>.
              </>
            ) : null}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
          <Button type="button" onClick={onCreate} aria-haspopup="dialog" className="rounded-[9px] px-3">
            <Plus strokeWidth={2} />
            Nueva tarea
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={onCreateExam}
            aria-haspopup="dialog"
            className="rounded-[9px] px-3"
          >
            <Plus strokeWidth={2} />
            Nuevo examen
          </Button>
          <Link
            href="/planner"
            className="inline-flex h-11 touch-manipulation items-center gap-1 rounded-[7px] px-1 text-[12.5px] font-medium text-foreground/80 transition-colors hover:text-primary hover:underline md:h-9"
          >
            Abrir planificador
            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.7} />
          </Link>
        </div>
      </header>

      {/* Resumen diario abierto tipo Notion: cifras tabulares claras sin tarjeta extra */}
      <div className={`mt-4 flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[13px] ${blockCount ? "flex" : "hidden sm:flex"}`}>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          {totalMinutes > 0 && (
            <div className="flex items-baseline gap-1.5">
              <span className="font-semibold tabular-nums text-foreground">
                {formatMinutes(totalMinutes)}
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
              <span className="font-semibold tabular-nums text-foreground">{planProgress}%</span>
              <span className="text-[12.5px] text-muted-foreground">del plan</span>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={planProgress}
                aria-label="Progreso del plan diario"
                className="h-1.5 w-14 overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.1]"
              >
                <div
                  className="h-full rounded-full bg-primary"
                  style={{
                    width: progressWidth,
                    transition: animate ? `width ${motionDuration}s ease-out` : "none",
                  }}
                />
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
          <span className="font-mono text-[12px] tabular-nums text-muted-foreground">
            {firstStart} – {lastEnd}
          </span>
        )}
      </div>
    </motion.div>
  );
}
