"use client";

import Link from "next/link";
import { motion, type Variants } from "framer-motion";
import { ChevronRight, Pause, Play, RotateCcw, Timer } from "lucide-react";

import { useFocusTimer } from "@/components/focus/focus-timer-provider";
import { Button } from "@/components/ui/button";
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
  compact = false,
  animate = true,
  motionDuration = 0.28,
  variants = DASHBOARD_ITEM,
}: {
  density?: "essential" | "detailed";
  compact?: boolean;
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

  const actionLabel = running ? "Pausar" : paused ? "Continuar" : "Empezar";

  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - progress / 100);

  return (
    <motion.section
      variants={variants}
      aria-label="Enfoque"
      className="ws-surface flex flex-col overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--ws-border)] bg-black/[0.025] px-4 py-2 dark:bg-white/[0.035]">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "h-2 w-2 shrink-0 rounded-full",
              running ? "bg-emerald-500" : paused ? "bg-amber-500" : "bg-primary",
            )}
            aria-hidden="true"
          />
          <span className="text-[12.5px] font-semibold text-foreground">
            {compact ? "Enfoque" : isDetailed ? "Sesión Pomodoro" : "Enfoque"}
          </span>
        </div>
        <span className="rounded border border-[var(--ws-border)] bg-background/70 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
          {running ? "EN CURSO" : paused ? "PAUSA" : "LISTO"}
        </span>
      </div>
      <div className={cn("flex gap-3", compact ? "flex-col p-3.5" : "flex-wrap items-center justify-between px-4 py-3.5 sm:px-5")}>
        <div className={cn("flex min-w-0 items-center", compact ? "justify-between gap-2" : "gap-3.5")}>
          <div className={cn("relative flex shrink-0 items-center justify-center", compact ? "h-[74px] w-[74px]" : "h-[96px] w-[96px]")}>
            <svg viewBox="0 0 52 52" className="h-full w-full -rotate-90" aria-hidden="true">
              <circle
                cx="26"
                cy="26"
                r={ringRadius}
                fill="none"
                stroke="currentColor"
                strokeWidth="3.5"
                className="text-primary/[0.14]"
              />
              <circle
                cx="26"
                cy="26"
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
            <span
              className={cn(
                "absolute font-semibold tracking-[-0.03em] tabular-nums text-foreground",
                compact ? "text-[15px]" : "text-[19px]",
              )}
            >
              {formatClock(secondsLeft)}
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <Timer className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.7} />
              <h2 className="truncate text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
                {compact ? "Enfoque" : isDetailed ? "Sesión Pomodoro" : "Enfoque"}
              </h2>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="Modo del temporizador"
                className="inline-flex items-center gap-0.5 rounded-[6px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]"
              >
                <button
                  type="button"
                  onClick={() => changeMode("focus")}
                  disabled={disabled}
                  aria-pressed={mode === "focus"}
                  title="Concentración"
                  className={cn(
                    "whitespace-nowrap rounded-[4px] px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors",
                    mode === "focus"
                      ? "bg-white text-foreground shadow-sm dark:bg-white/[0.14] dark:text-white"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {modeMinutes.focus} min
                </button>
                <button
                  type="button"
                  onClick={() => changeMode("break")}
                  disabled={disabled}
                  aria-pressed={mode === "break"}
                  title="Descanso"
                  className={cn(
                    "whitespace-nowrap rounded-[4px] px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors",
                    mode === "break"
                      ? "bg-white text-foreground shadow-sm dark:bg-white/[0.14] dark:text-white"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {modeMinutes.break} min
                </button>
              </div>
              {!compact && isDetailed && sessionsDone > 0 ? (
                <span className="text-[11.5px] tabular-nums text-muted-foreground">
                  {sessionsDone} {sessionsDone === 1 ? "sesión hoy" : "sesiones hoy"}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className={cn("flex shrink-0 items-center gap-1.5", !compact && "ml-auto")}>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={toggle}
            disabled={disabled}
            className={cn("h-8 rounded-[7px] px-3 text-[12.5px] font-medium", compact && "flex-1")}
          >
            {running ? <Pause className="h-3.5 w-3.5" strokeWidth={1.9} /> : <Play className="h-3.5 w-3.5" strokeWidth={1.9} />}
            {actionLabel}
          </Button>
          <button
            type="button"
            onClick={reset}
            disabled={disabled}
            aria-label="Reiniciar temporizador"
            title="Reiniciar"
            className="flex h-8 w-8 items-center justify-center rounded-[7px] border border-[var(--ws-border)] text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground motion-safe:active:scale-[0.97] disabled:opacity-50 dark:hover:bg-white/[0.06]"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>
          <Link
            href="/focus"
            aria-label="Abrir Enfoque"
            title="Abrir Enfoque"
            className="flex h-8 w-8 items-center justify-center rounded-[7px] text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground dark:hover:bg-white/[0.06]"
          >
            <ChevronRight className="h-4 w-4" strokeWidth={1.7} />
          </Link>
        </div>
      </div>

      {compact && sessionsDone > 0 ? (
        <p className="mt-2 text-center text-[11px] tabular-nums text-muted-foreground">
          {sessionsDone} {sessionsDone === 1 ? "sesión completada" : "sesiones completadas"}
        </p>
      ) : null}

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
