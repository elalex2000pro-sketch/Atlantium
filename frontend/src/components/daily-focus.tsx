"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Circle, ListChecks, Loader2, RefreshCw } from "lucide-react";

import { PriorityBadge } from "@/components/priority";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { DailyAgenda, DailyAgendaItem } from "@/lib/types";
import { cn, formatMinutes } from "@/lib/utils";

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
}

function isNow(item: DailyAgendaItem): boolean {
  const now = Date.now();
  return now >= new Date(item.start_at).getTime() && now <= new Date(item.end_at).getTime();
}

/**
 * Modo Enfoque: muestra solo lo que toca hoy, a qué hora, con progreso.
 * El reloj local actualiza cada 30s para resaltar el bloque en curso.
 */
export function DailyFocus({
  agenda,
  loading,
  onComplete,
  onReplan,
  density = "detailed",
}: {
  agenda: DailyAgenda | null;
  loading: boolean;
  onComplete: (id: string) => void;
  onReplan: () => void;
  density?: "essential" | "detailed";
}) {
  const [, setTick] = useState(0);
  const isDetailed = density === "detailed";

  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  const today = new Date().toLocaleDateString("es", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const completedCount = agenda?.items.filter((item) => item.completed).length ?? 0;
  const totalCount = agenda?.items.length ?? 0;

  return (
    <section
      aria-label="Plan de hoy"
      data-spotlight
      className="app-glass flex flex-col rounded-2xl p-5 sm:p-6"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white">
              <ListChecks className="h-4 w-4 shrink-0 text-slate-500 dark:text-white/55" strokeWidth={1.8} />
              <span className="truncate">Plan de hoy</span>
              {!isDetailed && totalCount > 0 ? (
                <span className="text-[11.5px] font-normal tabular-nums text-slate-500 dark:text-white/45">
                  {completedCount}/{totalCount}
                </span>
              ) : null}
            </h2>
            {isDetailed ? (
              <p className="mt-0.5 truncate text-[12px] capitalize text-slate-500 dark:text-white/45">
                {today}
              </p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onReplan}
            disabled={loading}
            className="h-8 shrink-0 rounded-lg border-black/[0.08] bg-white/60 px-2.5 text-[11.5px] font-medium text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-white/80 dark:hover:bg-white/[0.1]"
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>Replanificar</span>
          </Button>
        </div>

        {isDetailed ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] text-slate-500 dark:text-white/50">
              <span>
                {formatMinutes(agenda?.completed_minutes ?? 0)} de{" "}
                {formatMinutes(agenda?.total_minutes ?? 0)}
              </span>
              <span className="tabular-nums font-medium">
                {Math.round(agenda?.progress_percent ?? 0)}%
              </span>
            </div>
            <Progress value={agenda?.progress_percent ?? 0} className="h-1.5" />
          </div>
        ) : null}
      </div>

      <div className="mt-4">
        {loading && (
          <p className="py-4 text-sm text-slate-500 dark:text-white/50">Cargando plan…</p>
        )}
        {!loading && totalCount === 0 && (
          <p className="py-7 text-center text-[13px] text-slate-500 dark:text-white/45">
            No hay bloques para hoy. Disfruta el descanso o añade tareas.
          </p>
        )}

        {totalCount > 0 ? (
          <ul className="divide-y divide-black/[0.06] dark:divide-white/[0.08]">
            {agenda?.items.map((item) => {
              const current = isNow(item);
              return (
                <li
                  key={item.task_id}
                  className={cn(
                    "flex items-center gap-3 py-2.5 transition-colors first:pt-1 last:pb-0",
                    current &&
                      "-mx-2 rounded-lg bg-primary/[0.06] px-2 dark:bg-primary/12",
                  )}
                >
                  <button
                    type="button"
                    aria-label="Completar sesión"
                    onClick={() => onComplete(item.task_id)}
                    className="shrink-0 rounded-full text-slate-400 outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-primary/35 dark:text-white/40 dark:hover:text-primary"
                  >
                    {item.completed ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Circle className="h-5 w-5" strokeWidth={1.7} />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        "truncate text-[13.5px] font-medium text-slate-800 dark:text-white/90",
                        item.completed && "line-through opacity-55",
                      )}
                    >
                      {item.title}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-slate-500 dark:text-white/45">
                      <span className="tabular-nums">
                        {formatTime(item.start_at)}–{formatTime(item.end_at)}
                      </span>
                      {isDetailed && item.course_name ? (
                        <span className="truncate">· {item.course_name}</span>
                      ) : null}
                    </div>
                  </div>

                  {current ? (
                    <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-primary">
                      Ahora
                    </span>
                  ) : null}
                  {isDetailed ? <PriorityBadge priority={item.priority} /> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
