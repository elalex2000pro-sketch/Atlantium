"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListTodo,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  Timer,
  X,
} from "lucide-react";

import { DashboardFocusTimer } from "@/components/dashboard/dashboard-focus-timer";
import { useFocusTimer } from "@/components/focus/focus-timer-provider";
import { Button } from "@/components/ui/button";
import { useVisiblePolling } from "@/hooks/use-visible-polling";
import { api } from "@/lib/api";
import { formatTimerMinutes } from "@/lib/focus-timer";
import { applyTaskExclusions, partitionTasks } from "@/lib/task-store";
import type { Task } from "@/lib/types";
import { cn, formatMonthYearEs } from "@/lib/utils";

const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function monthGrid(base: Date): Date[] {
  const first = new Date(base.getFullYear(), base.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7; // lunes primero
  const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  const cellCount = Math.ceil((offset + daysInMonth) / 7) * 7;
  const start = new Date(first);
  start.setDate(first.getDate() - offset);
  return Array.from({ length: cellCount }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

function formatDue(value: string | null): string {
  if (!value) return "Sin fecha";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Sin fecha";
  return new Intl.DateTimeFormat("es-ES", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

/**
 * Panel de contexto auxiliar de escritorio: calendario compacto, próxima tarea y
 * temporizador Pomodoro compartido. Opcional y plegable en vistas secundarias.
 */
export function ContextPanel({
  dashboard = false,
  collapsible = false,
  defaultOpen = true,
  hideTimer = false,
  density = "detailed",
  animate = true,
  motionDuration = 0.25,
  onClose,
}: {
  dashboard?: boolean;
  collapsible?: boolean;
  defaultOpen?: boolean;
  hideTimer?: boolean;
  density?: "essential" | "detailed";
  animate?: boolean;
  motionDuration?: number;
  onClose?: () => void;
}) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [open, setOpen] = useState(defaultOpen);
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  const {
    mode, duration: total, durations, modeMinutes, secondsLeft, running, paused, ready,
    finishing, completed, notice, canRetry, retry, toggle, reset, changeMode,
  } = useFocusTimer();
  const timerDisabled = !ready || finishing;
  const timerNotice = notice ?? (completed
    ? mode === "focus" ? `Sesión completada. Descansa ${formatTimerMinutes(durations.break)}.` : "Descanso terminado."
    : null);
  const timerFeedback = (
    <>
      {timerNotice ? (
        <p role="status" className={cn("mt-1.5 text-center text-[11px] font-medium", notice ? "text-amber-700 dark:text-amber-300" : "text-emerald-600 dark:text-emerald-300")}>
          {timerNotice}
        </p>
      ) : null}
      {canRetry ? (
        <button type="button" onClick={retry} className="mx-auto mt-1 block text-[11px] font-medium text-primary underline">
          Reintentar guardado
        </button>
      ) : null}
    </>
  );

  const loading = useRef(false);
  const load = useCallback(async () => {
    if (loading.current || document.visibilityState !== "visible") return;
    loading.current = true;
    try {
      const current = await api.tasks();
      setTasks(partitionTasks(applyTaskExclusions(current)).active);
    } catch {
      /* Sin conexión: el panel mantiene lo último que tuviera. */
    } finally {
      loading.current = false;
    }
  }, []);

  useVisiblePolling(load, 120_000);
  useEffect(() => {
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  const markedDays = useMemo(() => {
    const marked = new Set<string>();
    for (const task of tasks) {
      const raw = task.due_at ?? task.target_start_at;
      if (!raw) continue;
      const date = new Date(raw);
      if (!Number.isNaN(date.getTime())) marked.add(dateKey(date));
    }
    return marked;
  }, [tasks]);

  const nextTask = useMemo(() => {
    const sorted = [...tasks].sort((a, b) => {
      const left = a.due_at ? new Date(a.due_at).getTime() : Number.POSITIVE_INFINITY;
      const right = b.due_at ? new Date(b.due_at).getTime() : Number.POSITIVE_INFINITY;
      return left - right;
    });
    return sorted[0] ?? null;
  }, [tasks]);

  const days = useMemo(() => monthGrid(month), [month]);
  const monthLabel = formatMonthYearEs(month);
  const todayKey = dateKey(new Date());
  const isDetailed = density === "detailed";
  const showBody = !collapsible || open;

  if (dashboard && collapsible) {
    return (
      <aside
        aria-label="Panel de contexto"
        className={cn(
          "flex min-w-0 flex-col gap-3",
          open ? "min-[1440px]:w-[260px] 2xl:w-[280px]" : "min-[1440px]:w-auto",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          {open ? (
            <p className="px-1 text-[12px] font-medium text-muted-foreground">Contexto</p>
          ) : null}
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-label={open ? "Ocultar panel de contexto" : "Mostrar panel de contexto"}
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-white/60 px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.04] hover:text-foreground dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
          >
            {open ? (
              <>
                <PanelRightClose className="h-3.5 w-3.5" />
                <span>Ocultar</span>
              </>
            ) : (
              <>
                <PanelRightOpen className="h-3.5 w-3.5" />
                <span>Contexto</span>
              </>
            )}
          </button>
        </div>

        <AnimatePresence initial={false}>
          {showBody ? (
            <motion.div
              key="dashboard-context-body"
              initial={animate ? { opacity: 0, y: 6 } : false}
              animate={{ opacity: 1, y: 0 }}
              exit={animate ? { opacity: 0, y: -4 } : { opacity: 0 }}
              transition={{ duration: animate ? motionDuration : 0, ease: "easeOut" }}
              className="flex min-w-0 flex-col gap-3"
            >
              <Link
                href="/planner"
                className="ws-surface group p-4 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.04]"
              >
                <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                  <ListTodo className="h-3.5 w-3.5" /> Próxima tarea
                </p>
                {nextTask ? (
                  <>
                    <p className="mt-1.5 line-clamp-2 text-[13px] font-semibold leading-5 text-foreground">
                      {nextTask.title}
                    </p>
                    <p className="mt-1 text-[11.5px] text-muted-foreground">
                      {formatDue(nextTask.due_at)}
                    </p>
                  </>
                ) : (
                  <p className="mt-1.5 text-[12px] leading-5 text-muted-foreground">
                    Sin tareas próximas.
                  </p>
                )}
              </Link>

              {isDetailed ? (
                <section className="ws-surface p-4">
                  <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                    <CalendarDays className="h-3.5 w-3.5" /> Resumen rápido
                  </p>
                  <p className="mt-1.5 text-[12.5px] text-foreground/80">
                    {tasks.length === 0
                      ? "Sin tareas activas registradas."
                      : `${tasks.length} ${tasks.length === 1 ? "tarea activa" : "tareas activas"} en tu lista.`}
                  </p>
                  <Link
                    href="/planner"
                    className="mt-2.5 inline-flex items-center gap-1 text-[12px] font-medium text-primary hover:underline"
                  >
                    Abrir planificador
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </section>
              ) : null}

              {!hideTimer ? (
                <section className="ws-surface p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
                      <Timer className="h-3.5 w-3.5" /> Enfoque
                    </p>
                    <div className="inline-flex items-center gap-0.5 rounded-[6px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]">
                      {(["focus", "break"] as const).map((targetMode) => (
                        <button
                          key={targetMode}
                          type="button"
                          onClick={() => changeMode(targetMode)}
                          disabled={timerDisabled}
                          aria-pressed={mode === targetMode}
                          title={targetMode === "focus" ? "Concentración" : "Descanso"}
                          className={cn(
                            "rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums transition-colors",
                            mode === targetMode
                              ? "bg-white text-foreground shadow-sm dark:bg-white/[0.14] dark:text-white"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {targetMode === "focus" ? modeMinutes.focus : modeMinutes.break}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="mt-1.5 text-center text-[28px] font-semibold leading-none tabular-nums text-foreground">
                    {clock(total ? secondsLeft : 0)}
                  </p>
                  <div className="mt-3 flex gap-1.5">
                    <Button size="sm" variant="secondary" onClick={toggle} disabled={timerDisabled} className="h-8 flex-1 rounded-[7px] text-[12px]">
                      {running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                      {running ? "Pausar" : paused ? "Continuar" : "Empezar"}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={reset}
                      disabled={timerDisabled}
                      aria-label="Reiniciar temporizador"
                      className="h-8 w-8 rounded-[7px] p-0"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  {timerFeedback}
                </section>
              ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </aside>
    );
  }

  return (
    <aside
      aria-label="Panel de contexto"
      className={dashboard
        ? "flex min-w-0 flex-col gap-3"
        : "sticky top-[3.25rem] mr-4 hidden h-[calc(100dvh-3.75rem)] w-[280px] shrink-0 flex-col gap-3 overflow-y-auto pb-4 pt-2 xl:flex"}
    >
      <div className="flex items-center justify-between px-1">
        <p className="text-[12px] font-semibold text-foreground/80">Contexto</p>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de contexto"
            title="Cerrar panel"
            className="flex h-6 w-6 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        ) : null}
      </div>

      {!dashboard && (
        <section className="ws-surface p-3.5">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[12.5px] font-semibold text-foreground">{monthLabel}</p>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() =>
                  setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))
                }
                aria-label="Mes anterior"
                className="flex h-6 w-6 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))
                }
                aria-label="Mes siguiente"
                className="flex h-6 w-6 items-center justify-center rounded-[5px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="mt-2.5 grid grid-cols-7 gap-y-0.5 text-center">
            {WEEKDAYS.map((day) => (
              <span
                key={day}
                className="pb-1 text-[10px] font-medium text-muted-foreground"
              >
                {day.slice(0, 2)}
              </span>
            ))}
            {days.map((day) => {
              const key = dateKey(day);
              const inMonth = day.getMonth() === month.getMonth();
              const isToday = key === todayKey;
              return (
                <span key={key} className="relative flex justify-center py-0.5">
                  <span
                    className={cn(
                      "flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-medium tabular-nums",
                      isToday
                        ? "bg-primary font-semibold text-primary-foreground"
                        : inMonth
                          ? "text-foreground/85"
                          : "text-muted-foreground/35",
                    )}
                  >
                    {day.getDate()}
                  </span>
                  {markedDays.has(key) ? (
                    <span
                      aria-hidden="true"
                      className={cn(
                        "absolute bottom-0 h-1 w-1 rounded-full",
                        isToday ? "bg-primary-foreground/80" : "bg-primary",
                      )}
                    />
                  ) : null}
                </span>
              );
            })}
          </div>

          <Link
            href="/planner"
            className="mt-2.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>Abrir planificador</span>
            <ChevronRight className="h-3 w-3" />
          </Link>
        </section>
      )}

      <Link
        href="/planner"
        className="ws-surface group p-3.5 transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.04]"
      >
        <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted-foreground">
          <ListTodo className="h-3.5 w-3.5" /> Próxima tarea
        </p>
        {nextTask ? (
          <>
            <p className="mt-1.5 line-clamp-2 text-[12.5px] font-semibold leading-snug text-foreground">
              {nextTask.title}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {formatDue(nextTask.due_at)}
            </p>
          </>
        ) : (
          <p className="mt-1.5 text-[12px] text-muted-foreground">
            Sin tareas próximas.
          </p>
        )}
      </Link>

      <DashboardFocusTimer compact animate={animate} motionDuration={motionDuration} />
    </aside>
  );
}
