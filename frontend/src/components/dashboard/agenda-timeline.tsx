"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CalendarClock, Check, RefreshCw } from "lucide-react";

import {
  PRIORITY_COLOR,
  dayHeading,
  formatTime,
  isNow,
  minutesBetween,
} from "@/lib/dashboard";
import { cn, formatMinutes } from "@/lib/utils";

export type TimelineItem = {
  task_id: string;
  title: string;
  start_at: string;
  end_at: string;
  priority: string;
  course_name?: string | null;
  estimated_minutes?: number;
  completed?: boolean;
};

export function AgendaTimeline({
  loading,
  outdated = false,
  available = null,
  unscheduled = 0,
  dateLabel,
  heading,
  isSelectedToday = true,
  planProgress,
  totalBlocks,
  totalMinutes,
  hasAnything,
  hasToday,
  todayItems,
  upcomingGroups,
  hasMoreUpcoming,
  onReplan,
  onComplete,
  density = "detailed",
  animate = true,
  motionDuration = 0.3,
  embedded = false,
}: {
  loading: boolean;
  outdated?: boolean;
  available?: boolean | null;
  unscheduled?: number;
  dateLabel: string;
  heading?: string;
  isSelectedToday?: boolean;
  planProgress: number;
  totalBlocks: number;
  totalMinutes: number;
  hasAnything: boolean;
  hasToday: boolean;
  todayItems: TimelineItem[];
  upcomingGroups: Array<[string, TimelineItem[]]>;
  hasMoreUpcoming: boolean;
  onReplan: () => Promise<boolean | void> | void;
  onComplete: (taskId: string) => Promise<void>;
  density?: "essential" | "detailed";
  animate?: boolean;
  motionDuration?: number;
  embedded?: boolean;
}) {
  const isDetailed = density === "detailed";
  const progressWidth = `${Math.max(0, Math.min(100, planProgress))}%`;
  const resolvedHeading = heading ?? (isDetailed ? "Línea de tiempo de hoy" : "Hoy");
  const [replanStatus, setReplanStatus] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);
  const replanTimerRef = useRef<number | null>(null);
  const [completing, setCompleting] = useState(false);
  const [completionError, setCompletionError] = useState<string | null>(null);

  async function completeBlock(item: TimelineItem) {
    if (item.completed || completing) return;
    setCompleting(true);
    setCompletionError(null);
    try {
      await onComplete(item.task_id);
    } catch {
      setCompletionError("No se pudo completar el bloque. Comprueba tu conexión e inténtalo otra vez.");
    } finally {
      setCompleting(false);
    }
  }

  useEffect(() => {
    return () => {
      if (replanTimerRef.current !== null) {
        window.clearTimeout(replanTimerRef.current);
      }
    };
  }, []);

  async function handleReplanClick() {
    if (replanTimerRef.current !== null) {
      window.clearTimeout(replanTimerRef.current);
      replanTimerRef.current = null;
    }
    setReplanStatus(null);
    setCompletionError(null);
    try {
      const result = await onReplan();
      if (result === false) {
        setReplanStatus({
          tone: "error",
          text: "No se pudo actualizar la agenda.",
        });
        return;
      }
      setReplanStatus({
        tone: "success",
        text: "Agenda actualizada",
      });
      replanTimerRef.current = window.setTimeout(() => {
        setReplanStatus(null);
        replanTimerRef.current = null;
      }, 3000);
    } catch {
      setReplanStatus({
        tone: "error",
        text: "No se pudo actualizar la agenda.",
      });
    }
  }

  return (
    <section
      data-panel-id="agenda"
      className={cn(
        "flex flex-col",
        embedded ? "px-4 pb-4 pt-4 sm:px-5 sm:pb-5" : "ws-surface p-4",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
            {resolvedHeading}
          </h3>
          {isDetailed && totalBlocks > 0 ? (
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              {totalBlocks} bloque{totalBlocks === 1 ? "" : "s"} · {formatMinutes(totalMinutes)}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => void handleReplanClick()}
          disabled={loading}
          className="inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground active:scale-[0.98] disabled:opacity-50 dark:hover:bg-white/[0.06]"
        >
          <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} strokeWidth={1.7} />
          Replanificar
        </button>
      </div>

      {completionError && <p role="alert" className="mt-2 text-[13px] text-rose-700 dark:text-rose-300">{completionError}</p>}
      {outdated && !loading && !replanStatus ? (
        <p role="status" className="mt-2 text-[13px] text-amber-800 dark:text-amber-300">
          No se pudo comprobar el plan. Puede haber datos sin actualizar.
        </p>
      ) : null}
      {replanStatus ? (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "mt-2 inline-flex w-fit items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium backdrop-blur-md transition-opacity",
            replanStatus.tone === "success"
              ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700 dark:text-emerald-300"
              : "border-rose-500/25 bg-rose-500/[0.08] text-rose-700 dark:text-rose-300",
          )}
        >
          {replanStatus.text}
        </div>
      ) : null}

      {isDetailed && totalBlocks > 0 ? (
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
          <div
            className="h-full rounded-full bg-primary"
            style={{
              width: progressWidth,
              transition: animate ? `width ${motionDuration}s ease-out` : "none",
            }}
          />
        </div>
      ) : null}

      <div className="mt-3 min-h-0 flex-1">
        {loading && (
          <div className="space-y-2 pt-1">
            {[0, 1, 2].map((item) => (
              <div
                key={item}
                className={cn(
                  "flex items-center gap-3 px-2 py-2",
                  animate && "animate-pulse",
                )}
              >
                <span className="h-3 w-10 rounded-full bg-black/[0.06] dark:bg-white/[0.07]" />
                <span className="h-2.5 w-2.5 rounded-full bg-black/[0.08] dark:bg-white/[0.09]" />
                <span className="h-3 flex-1 rounded-full bg-black/[0.05] dark:bg-white/[0.06]" />
              </div>
            ))}
          </div>
        )}

        {!loading && !hasAnything && !outdated && (
          <div className="flex flex-col items-start py-2">
            <p className="text-[13px] font-medium text-foreground/90">
              {available === false ? "Elige cuándo estudiar" : isSelectedToday ? "Sin bloques hoy" : "Sin bloques en esta fecha"}
            </p>
            {isDetailed ? (
              <p className="mt-0.5 text-[12.5px] leading-5 text-muted-foreground">
                {available === false
                  ? "Indica tus horas libres para que Atlantium reparta las tareas en tu semana."
                  : unscheduled > 0
                    ? "Revisa las horas libres y las fechas de entrega. No hay un hueco suficiente antes del margen de entrega."
                    : "Cuando tengas tareas y tiempo disponible, aquí verás tus sesiones."}
              </p>
            ) : null}
            <Link
              href={available === false || unscheduled > 0 ? "/settings?tab=integrations&focus=availability" : "/planner"}
              className="mt-3 inline-flex h-8 items-center justify-center gap-1 rounded-[7px] border border-black/[0.08] bg-white/60 px-3 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.04] hover:text-foreground dark:border-white/[0.09] dark:bg-white/[0.03] dark:hover:bg-white/[0.07]"
            >
              {available === false || unscheduled > 0 ? "Configurar disponibilidad" : "Abrir planificador"}
              <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.7} />
            </Link>
          </div>
        )}

        {!loading && hasAnything && !outdated && unscheduled > 0 && (
          <Link
            href="/settings?tab=integrations&focus=availability"
            className="mb-2 block rounded-md bg-amber-500/10 px-3 py-2 text-[12.5px] text-amber-900 hover:underline dark:text-amber-200"
          >
            {unscheduled === 1 ? "Una tarea sin tiempo suficiente." : `${unscheduled} tareas sin tiempo suficiente.`} Revisar disponibilidad
          </Link>
        )}
        {!loading && hasAnything && (
          <div>
            {hasToday ? (
              <div className="space-y-0.5">
                {todayItems.map((item) => {
                  const current = isNow(item);
                  const color = PRIORITY_COLOR[item.priority] ?? "#8e8e93";
                  return (
                    <div
                      key={`today-${item.task_id}`}
                      className={cn(
                        "group relative flex items-start gap-2.5 rounded-[7px] px-2 py-2 transition-colors",
                        current
                          ? "bg-black/[0.04] dark:bg-white/[0.06]"
                          : "hover:bg-black/[0.025] dark:hover:bg-white/[0.035]",
                      )}
                    >
                      <div className="w-[44px] shrink-0 pt-0.5 text-right font-mono tabular-nums">
                        <p
                          className={cn(
                            "text-[11.5px] font-medium",
                            current ? "text-foreground" : "text-muted-foreground",
                          )}
                        >
                          {formatTime(item.start_at)}
                        </p>
                        {isDetailed ? (
                          <p className="mt-0.5 text-[10px] text-muted-foreground/70">
                            {formatTime(item.end_at)}
                          </p>
                        ) : null}
                      </div>

                      <div className="relative flex w-2 shrink-0 justify-center self-stretch">
                        <span
                          className="my-0.5 w-[3px] rounded-full"
                          style={{ backgroundColor: color }}
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <p
                            className={cn(
                              "truncate text-[13.5px] font-medium leading-[1.35]",
                              item.completed
                                ? "text-muted-foreground line-through opacity-60"
                                : "text-foreground",
                            )}
                          >
                            {item.title}
                          </p>
                          {current ? (
                            <span className="shrink-0 rounded-[5px] bg-emerald-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                              Ahora
                            </span>
                          ) : null}
                        </div>
                        {isDetailed ? (
                          <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                            {item.course_name || "Estudio"} ·{" "}
                            <span className="tabular-nums">
                              {formatMinutes(minutesBetween(item.start_at, item.end_at))}
                            </span>
                          </p>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        aria-label={`Completar ${item.title}`}
                        title={item.completed ? "Bloque completado" : "Completar bloque"}
                        aria-pressed={Boolean(item.completed)}
                        disabled={completing || item.completed}
                        onClick={() => void completeBlock(item)}
                        className={cn(
                          "relative mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[5px] border transition-colors after:absolute after:-inset-2.5 enabled:active:scale-95",
                          item.completed
                            ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "border-black/20 text-transparent hover:border-emerald-500/70 hover:bg-emerald-500/10 hover:text-emerald-700 dark:border-white/25 dark:hover:text-emerald-300",
                        )}
                      >
                        <Check className="h-2.5 w-2.5" strokeWidth={2.8} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-2 px-1 py-3 text-[12.5px] text-muted-foreground">
                <CalendarClock className="h-4 w-4 shrink-0 text-muted-foreground/70" strokeWidth={1.65} />
                {isSelectedToday ? "Hoy está libre" : "Sin bloques programados para este día"}
              </div>
            )}

            {upcomingGroups.length > 0 && (
              <div className="mt-3.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                <p className="px-2 pb-1.5 text-[12px] font-medium text-muted-foreground">
                  Próximos bloques
                </p>

                <div className="space-y-2.5">
                  {(isDetailed ? upcomingGroups : upcomingGroups.slice(0, 2)).map(([dayKey, items]) => (
                    <div key={dayKey}>
                      <p className="px-2 pb-1 text-[11.5px] font-medium text-foreground/75">
                        {dayHeading(items[0].start_at)}
                      </p>
                      <div className="space-y-0.5">
                        {(isDetailed ? items : items.slice(0, 3)).map((item) => (
                          <div
                            key={`${item.task_id}-${item.start_at}`}
                            className="flex items-start gap-2.5 rounded-[7px] px-2 py-1.5 transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.035]"
                          >
                            <div className="w-[44px] shrink-0 pt-0.5 text-right">
                              <p className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
                                {formatTime(item.start_at)}
                              </p>
                            </div>
                            <span
                              className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                              style={{
                                backgroundColor:
                                  PRIORITY_COLOR[item.priority] ?? "#8e8e93",
                              }}
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[13px] text-foreground/90">
                                {item.title}
                              </p>
                              {isDetailed ? (
                                <p className="mt-0.5 truncate text-[11.5px] text-muted-foreground">
                                  {item.course_name || "Estudio"} ·{" "}
                                  <span className="tabular-nums">{formatMinutes(item.estimated_minutes ?? 0)}</span>
                                </p>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {(hasMoreUpcoming || !isDetailed) && (
                  <Link
                    href="/planner"
                    className="mt-2.5 inline-flex items-center gap-1 px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Ver horario completo
                    <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </Link>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
