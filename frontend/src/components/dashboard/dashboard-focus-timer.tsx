"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ArrowUpRight, Pause, Play, RotateCcw, Timer } from "lucide-react";

import { useFocusTimer } from "@/components/focus/focus-timer-provider";
import { DASHBOARD_ITEM } from "@/lib/dashboard";
import { DURATIONS } from "@/lib/focus-timer";
import { cn } from "@/lib/utils";

function formatClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes.toString().padStart(2, "0")}:${rest.toString().padStart(2, "0")}`;
}

export function DashboardFocusTimer({
  density = "detailed",
  animate = true,
  motionDuration = 0.28,
  variants = DASHBOARD_ITEM,
}: {
  density?: "essential" | "detailed";
  animate?: boolean;
  motionDuration?: number;
  variants?: Variants;
}) {
  const {
    mode,
    secondsLeft,
    running,
    ready,
    finishing,
    completed,
    sessionsDone,
    notice,
    toggle,
    reset,
    changeMode,
  } = useFocusTimer();

  const isDetailed = density === "detailed";
  const disabled = !ready || finishing;
  const total = DURATIONS[mode];
  const progress = Math.max(0, Math.min(100, Math.round(((total - secondsLeft) / total) * 100)));
  const timerNotice =
    notice ??
    (completed
      ? mode === "focus"
        ? "Sesión completada. Descansa 5 minutos."
        : "Descanso terminado."
      : null);

  const actionLabel = running
    ? "Pausar"
    : secondsLeft > 0 && secondsLeft < total
      ? "Continuar"
      : "Empezar";

  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - progress / 100);

  return (
    <motion.section
      variants={variants}
      aria-label="Modo Enfoque"
      className="app-glass flex flex-col rounded-[14px] p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className="relative flex h-[60px] w-[60px] shrink-0 items-center justify-center">
            <svg viewBox="0 0 60 60" className="h-full w-full -rotate-90" aria-hidden="true">
              <circle
                cx="30"
                cy="30"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                className="text-black/[0.08] dark:text-white/[0.1]"
              />
              <circle
                cx="30"
                cy="30"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="text-primary"
                style={{
                  transition: animate ? `stroke-dashoffset ${motionDuration}s ease-out` : "none",
                }}
              />
            </svg>
            <span className="absolute font-mono text-[13.5px] font-semibold tracking-[-0.03em] tabular-nums text-slate-900 dark:text-slate-100">
              {formatClock(secondsLeft)}
            </span>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Timer className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" strokeWidth={1.8} />
              <h2 className="truncate text-[14.5px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-slate-100">
                {isDetailed ? "Sesión Pomodoro" : "Modo Enfoque"}
              </h2>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Modo del temporizador"
                className="inline-flex items-center gap-0.5 rounded-md border border-black/[0.07] bg-black/[0.03] p-0.5 dark:border-white/[0.09] dark:bg-white/[0.05]"
              >
                <button
                  type="button"
                  onClick={() => changeMode("focus")}
                  disabled={disabled}
                  aria-pressed={mode === "focus"}
                  title="Concentración"
                  className={cn(
                    "rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums transition-colors",
                    mode === "focus"
                      ? "bg-primary text-primary-foreground"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
                  )}
                >
                  {DURATIONS.focus / 60}
                </button>
                <button
                  type="button"
                  onClick={() => changeMode("break")}
                  disabled={disabled}
                  aria-pressed={mode === "break"}
                  title="Descanso"
                  className={cn(
                    "rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums transition-colors",
                    mode === "break"
                      ? "bg-primary text-primary-foreground"
                      : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white",
                  )}
                >
                  {DURATIONS.break / 60}
                </button>
              </div>
              {isDetailed && sessionsDone > 0 ? (
                <span className="text-[11.5px] text-slate-500 dark:text-slate-400">
                  {sessionsDone} {sessionsDone === 1 ? "sesión hoy" : "sesiones hoy"}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={toggle}
            disabled={disabled}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-[12.5px] font-semibold text-white shadow-sm transition-all hover:bg-slate-800 active:scale-[0.98] disabled:opacity-50 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white"
          >
            {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {actionLabel}
          </button>
          <button
            type="button"
            onClick={reset}
            disabled={disabled}
            aria-label="Reiniciar temporizador"
            title="Reiniciar"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-black/[0.08] bg-white/65 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12] dark:hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <Link
            href="/focus"
            aria-label="Abrir Modo Enfoque"
            title="Abrir Modo Enfoque"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-black/[0.08] bg-white/65 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-white/[0.12] dark:hover:text-white"
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {timerNotice ? (
        <p className="mt-2.5 text-[11.5px] font-medium text-emerald-700 dark:text-emerald-300">
          {timerNotice}
        </p>
      ) : null}
    </motion.section>
  );
}
