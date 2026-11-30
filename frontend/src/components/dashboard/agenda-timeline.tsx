"use client";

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
  onReplan: () => void;
  onComplete: (taskId: string) => void;
  density?: "essential" | "detailed";
  animate?: boolean;
  motionDuration?: number;
  embedded?: boolean;
}) {
  const isDetailed = density === "detailed";
  const progressWidth = `${Math.max(0, Math.min(100, planProgress))}%`;
  const resolvedHeading = heading ?? (isDetailed ? "Línea de tiempo de hoy" : "Hoy");

  return (
    <section
      data-panel-id="agenda"
      className={cn(
        "flex flex-col",
        embedded ? "pt-4" : "app-glass rounded-2xl p-4 sm:p-5",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[14px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white/90">
            {resolvedHeading}
          </h3>
          {isDetailed ? (
            <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-white/45">
              {dateLabel} · {totalBlocks} bloque{totalBlocks === 1 ? "" : "s"} ·{" "}
              {formatMinutes(totalMinutes)}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onReplan}
          disabled={loading}
          className="flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.07] bg-white/60 px-2.5 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-white/65 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <RefreshCw className={loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
          Replanificar
        </button>
      </div>

      {isDetailed ? (
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.09]">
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
                  "flex items-center gap-3 px-2 py-2.5",
                  animate && "animate-pulse",
                )}
              >
                <span className="h-3 w-10 rounded-full bg-slate-900/[0.06] dark:bg-white/[0.07]" />
                <span className="h-2.5 w-2.5 rounded-full bg-slate-900/[0.08] dark:bg-white/[0.09]" />
                <span className="h-3 flex-1 rounded-full bg-slate-900/[0.05] dark:bg-white/[0.06]" />
              </div>
            ))}
          </div>
        )}

        {!loading && !hasAnything && (
          <div className="flex flex-col items-center justify-center px-3 py-7 text-center">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900/[0.04] text-slate-400 ring-1 ring-slate-900/[0.06] dark:bg-white/[0.05] dark:text-white/40 dark:ring-white/[0.08]">
              <CalendarClock className="h-4 w-4" strokeWidth={1.7} />
            </span>
            <p className="mt-2.5 text-[13px] font-medium text-slate-800 dark:text-white/80">
              {isSelectedToday ? "Sin bloques hoy" : "Sin bloques en esta fecha"}
            </p>
            {isDetailed ? (
              <p className="mt-1 max-w-xs text-[11.5px] leading-5 text-slate-500 dark:text-white/45">
                {isSelectedToday
                  ? "Añade una tarea o planifica tu estudio desde el planificador."
                  : "No hay bloques programados en tu plan actual para este día."}
              </p>
            ) : null}
            <Link
              href="/planner"
              className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white/60 px-3 text-[11.5px] font-medium text-slate-700 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/10 dark:bg-white/[0.06] dark:text-white/75 dark:hover:bg-white/10 dark:hover:text-white"
            >
              Abrir planificador
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        )}

        {!loading && hasAnything && (
          <div>
            {hasToday ? (
              <div className="space-y-1">
                {todayItems.map((item) => {
                  const current = isNow(item);
                  const color = PRIORITY_COLOR[item.priority] ?? "#8e8e93";
                  return (
                    <div
                      key={`today-${item.task_id}`}
                      className={cn(
                        "group relative flex items-start gap-2.5 rounded-xl px-2 py-2 transition-colors",
                        current
                          ? "bg-slate-900/[0.045] dark:bg-white/[0.06]"
                          : "hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.035]",
                      )}
                    >
                      <div className="w-[44px] shrink-0 pt-0.5 text-right">
                        <p
                          className={cn(
                            "text-[11px] font-medium tabular-nums",
                            current
                              ? "text-slate-900 dark:text-white"
                              : "text-slate-500 dark:text-white/55",
                          )}
                        >
                          {formatTime(item.start_at)}
                        </p>
                        {isDetailed ? (
                          <p className="mt-0.5 text-[9.5px] tabular-nums text-slate-400 dark:text-white/30">
                            {formatTime(item.end_at)}
                          </p>
                        ) : null}
                      </div>

                      <div className="relative flex w-2.5 shrink-0 justify-center self-stretch">
                        <span
                          className="my-0.5 w-[3px] rounded-full"
                          style={{ backgroundColor: color }}
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <p
                            className={cn(
                              "truncate text-[13px] font-medium",
                              item.completed
                                ? "text-slate-400 line-through opacity-60 dark:text-white/35"
                                : "text-slate-800 dark:text-white/90",
                            )}
                          >
                            {item.title}
                          </p>
                          {current ? (
                            <span className="shrink-0 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                              Ahora
                            </span>
                          ) : null}
                        </div>
                        {isDetailed ? (
                          <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-white/40">
                            {item.course_name || "Estudio"} ·{" "}
                            {formatMinutes(minutesBetween(item.start_at, item.end_at))}
                          </p>
                        ) : null}
                      </div>

                      <button
                        type="button"
                        aria-label={`Completar ${item.title}`}
                        title="Completar bloque"
                        onClick={() => onComplete(item.task_id)}
                        className={cn(
                          "mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors",
                          item.completed
                            ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "border-slate-300 text-transparent hover:border-emerald-500/70 hover:bg-emerald-500/10 hover:text-emerald-700 dark:border-white/20 dark:hover:text-emerald-300",
                        )}
                      >
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex items-center gap-2 px-2 py-4 text-[12px] text-slate-500 dark:text-white/45">
                <CalendarClock className="h-4 w-4 shrink-0 text-slate-400 dark:text-white/30" strokeWidth={1.7} />
                {isSelectedToday ? "Hoy está libre." : "Sin bloques programados para este día."}
              </div>
            )}

            {upcomingGroups.length > 0 && (
              <div className="mt-4 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                <p className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-white/40">
                  Próximos bloques
                </p>

                <div className="space-y-3">
                  {(isDetailed ? upcomingGroups : upcomingGroups.slice(0, 2)).map(([dayKey, items]) => (
                    <div key={dayKey}>
                      <p className="px-2 pb-1 text-[10.5px] font-medium text-slate-500 dark:text-white/45">
                        {dayHeading(items[0].start_at)}
                      </p>
                      <div className="space-y-0.5">
                        {(isDetailed ? items : items.slice(0, 3)).map((item) => (
                          <div
                            key={`${item.task_id}-${item.start_at}`}
                            className="flex items-start gap-2.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-slate-900/[0.03] dark:hover:bg-white/[0.035]"
                          >
                            <div className="w-[44px] shrink-0 pt-0.5 text-right">
                              <p className="text-[11px] font-medium tabular-nums text-slate-500 dark:text-white/50">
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
                              <p className="truncate text-[12.5px] text-slate-700 dark:text-white/80">
                                {item.title}
                              </p>
                              {isDetailed ? (
                                <p className="mt-0.5 truncate text-[10.5px] text-slate-500 dark:text-white/35">
                                  {item.course_name || "Estudio"} ·{" "}
                                  {formatMinutes(item.estimated_minutes ?? 0)}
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
                    className="mt-3 inline-flex items-center gap-1 px-2 text-[11.5px] font-medium text-slate-600 transition-colors hover:text-slate-900 dark:text-white/55 dark:hover:text-white"
                  >
                    Ver horario completo
                    <ArrowUpRight className="h-3.5 w-3.5" />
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
