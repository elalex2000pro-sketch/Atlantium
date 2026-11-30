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

  return (
    <motion.section
      variants={variants}
      aria-label="Modo Enfoque"
      className="app-glass flex flex-col rounded-2xl p-5 sm:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Timer className="h-4 w-4 shrink-0 text-slate-500 dark:text-white/55" strokeWidth={1.8} />
          <h2 className="truncate text-[15px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white">
            {isDetailed ? "Modo Enfoque / Pomodoro" : "Modo Enfoque"}
          </h2>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <div
            role="group"
            aria-label="Modo del temporizador"
            className="flex items-center gap-0.5 rounded-lg border border-black/[0.07] bg-black/[0.03] p-0.5 dark:border-white/[0.09] dark:bg-white/[0.05]"
          >
            <button
              type="button"
              onClick={() => changeMode("focus")}
              disabled={disabled}
              aria-pressed={mode === "focus"}
              title="Concentración"
              className={cn(
                "rounded-md font-semibold transition-colors",
                isDetailed ? "px-2 py-0.5 text-[10.5px]" : "px-1.5 py-0.5 text-[10px]",
                mode === "focus"
                  ? "bg-primary text-primary-foreground"
                  : "text-slate-600 hover:text-slate-900 dark:text-white/55 dark:hover:text-white",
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
                "rounded-md font-semibold transition-colors",
                isDetailed ? "px-2 py-0.5 text-[10.5px]" : "px-1.5 py-0.5 text-[10px]",
                mode === "break"
                  ? "bg-primary text-primary-foreground"
                  : "text-slate-600 hover:text-slate-900 dark:text-white/55 dark:hover:text-white",
              )}
            >
              {DURATIONS.break / 60}
            </button>
          </div>
          <Link
            href="/focus"
            aria-label="Abrir Modo Enfoque"
            title="Abrir Modo Enfoque"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-black/[0.07] bg-white/60 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-white/60 dark:hover:bg-white/[0.1] dark:hover:text-white"
          >
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      <p className="my-5 text-center text-[46px] font-semibold leading-none tracking-[-0.045em] tabular-nums text-slate-900 dark:text-white sm:text-[54px]">
        {formatClock(secondsLeft)}
      </p>

      <div className="flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={toggle}
          disabled={disabled}
          className="inline-flex h-10 min-w-[118px] items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-[12.5px] font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {running ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          {actionLabel}
        </button>
        <button
          type="button"
          onClick={reset}
          disabled={disabled}
          aria-label="Reiniciar temporizador"
          title="Reiniciar"
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-black/[0.08] bg-white/65 text-slate-700 transition-colors hover:bg-white hover:text-slate-900 disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-white/75 dark:hover:bg-white/[0.12] dark:hover:text-white"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      </div>

      {isDetailed ? (
        <div className="mt-4 h-1 overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/10">
          <div
            className="h-full rounded-full bg-primary"
            style={{
              width: `${progress}%`,
              transition: animate ? `width ${motionDuration}s ease-out` : "none",
            }}
          />
        </div>
      ) : null}

      {isDetailed && sessionsDone > 0 ? (
        <p className="mt-2.5 text-center text-[11px] text-slate-500 dark:text-white/45">
          {sessionsDone} {sessionsDone === 1 ? "sesión completada hoy" : "sesiones completadas hoy"}
        </p>
      ) : null}

      {timerNotice ? (
        <p className="mt-2 text-center text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
          {timerNotice}
        </p>
      ) : null}
    </motion.section>
  );
}
