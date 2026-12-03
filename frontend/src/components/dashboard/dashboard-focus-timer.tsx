"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ArrowUpRight, Pause, Play, RotateCcw, Timer } from "lucide-react";

import { useFocusTimer } from "@/components/focus/focus-timer-provider";
import { DASHBOARD_ITEM } from "@/lib/dashboard";
import { formatTimerMinutes } from "@/lib/focus-timer";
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
    duration: total,
    durations,
    modeMinutes,
    secondsLeft,
    running,
    paused,
    ready,
    finishing,
    completed,
    sessionsDone,
    notice,
    canRetry,
    retry,
    toggle,
    reset,
    changeMode,
  } = useFocusTimer();

  const isDetailed = density === "detailed";
  const disabled = !ready || finishing;
  const progress = Math.max(0, Math.min(100, Math.round(((total - secondsLeft) / total) * 100)));
  const timerNotice =
    notice ??
    (completed
      ? mode === "focus"
        ? `Sesión completada. Descansa ${formatTimerMinutes(durations.break)}.`
        : "Descanso terminado."
      : null);

  const actionLabel = running
    ? "Pausar"
    : paused
      ? "Continuar"
      : "Empezar";

  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - progress / 100);

  return (
    <motion.section
      variants={variants}
      aria-label="Modo Enfoque"
      className="ws-surface flex flex-col px-4 py-4 shadow-sm sm:px-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative flex h-[84px] w-[84px] shrink-0 items-center justify-center">
            <svg viewBox="0 0 52 52" className="h-full w-full -rotate-90" aria-hidden="true">
              <circle
                cx="26"
                cy="26"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.75"
                className="text-primary/20"
              />
              <circle
                cx="26"
                cy="26"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.75"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="text-primary"
                style={{
                  transition: animate ? `stroke-dashoffset ${motionDuration}s ease-out` : "none",
                }}
              />
            </svg>
            <span className="absolute font-mono text-[23px] font-semibold tracking-[-0.045em] tabular-nums text-foreground">
              {formatClock(secondsLeft)}
            </span>
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <Timer className="h-3.5 w-3.5 shrink-0 text-primary" strokeWidth={1.7} />
              <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                {isDetailed ? "Sesión Pomodoro" : "Modo Enfoque"}
              </h2>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Modo del temporizador"
                className="inline-flex items-center gap-0.5 rounded-[6px] bg-black/[0.04] p-0.5 dark:bg-white/[0.06]"
              >
                <button
                  type="button"
                  onClick={() => changeMode("focus")}
                  disabled={disabled}
                  aria-pressed={mode === "focus"}
                  title="Concentración"
                  className={cn(
                    "rounded-[5px] px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors",
                    mode === "focus"
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {modeMinutes.focus}
                </button>
                <button
                  type="button"
                  onClick={() => changeMode("break")}
                  disabled={disabled}
                  aria-pressed={mode === "break"}
                  title="Descanso"
                  className={cn(
                    "rounded-[5px] px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors",
                    mode === "break"
                      ? "bg-primary/15 text-primary"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {modeMinutes.break}
                </button>
              </div>
              {isDetailed && sessionsDone > 0 ? (
                <span className="text-[11.5px] tabular-nums text-muted-foreground">
                  {sessionsDone} {sessionsDone === 1 ? "sesión hoy" : "sesiones hoy"}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={toggle}
            disabled={disabled}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-[7px] bg-primary px-3.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 dark:bg-[color-mix(in_srgb,hsl(var(--primary)),black_20%)] dark:hover:bg-[color-mix(in_srgb,hsl(var(--primary)),black_26%)] motion-safe:active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
          >
            {running ? <Pause className="h-3.5 w-3.5" strokeWidth={1.9} /> : <Play className="h-3.5 w-3.5" strokeWidth={1.9} />}
            {actionLabel}
          </button>
          <button
            type="button"
            onClick={reset}
            disabled={disabled}
            aria-label="Reiniciar temporizador"
            title="Reiniciar"
            className="flex h-8 w-8 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground motion-safe:active:scale-[0.97] disabled:opacity-50 dark:hover:bg-white/[0.06]"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>
          <Link
            href="/focus"
            aria-label="Abrir Modo Enfoque"
            title="Abrir Modo Enfoque"
            className="flex h-8 w-8 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground dark:hover:bg-white/[0.06]"
          >
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.7} />
          </Link>
        </div>
      </div>

      {timerNotice ? (
        <p role="status" className={cn("mt-2.5 text-[12px] font-medium", notice ? "text-amber-800 dark:text-amber-200" : "text-emerald-700 dark:text-emerald-300")}>
          {timerNotice}
        </p>
      ) : null}
      {canRetry ? (
        <button type="button" onClick={retry} className="mt-1 self-start text-[11px] font-medium text-primary underline">
          Reintentar guardado
        </button>
      ) : null}
    </motion.section>
  );
}
