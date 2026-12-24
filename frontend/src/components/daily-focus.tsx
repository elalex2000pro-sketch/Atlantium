"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { CheckCircle2, Circle, ListChecks, Loader2, Plus, RefreshCw } from "lucide-react";

import { PriorityBadge } from "@/components/priority";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { DailyAgenda, DailyAgendaItem } from "@/lib/types";
import { capitalize } from "@/lib/dashboard";
import { cn, formatDurationEs } from "@/lib/utils";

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

  const today = capitalize(
    new Date().toLocaleDateString("es", {
      weekday: "long",
      day: "numeric",
      month: "long",
    }),
  );

  const completedCount = agenda?.items.filter((item) => item.completed).length ?? 0;
  const totalCount = agenda?.items.length ?? 0;

  return (
    <section
      aria-label="Plan de hoy"
      className="ws-surface flex min-w-0 flex-col p-4 sm:p-5"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.018em] text-foreground">
              <ListChecks className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
              <span className="truncate">Plan de hoy</span>
              {totalCount > 0 ? (
                <span className="text-[11.5px] font-normal tabular-nums text-muted-foreground">
                  {completedCount}/{totalCount}
                </span>
              ) : null}
            </h2>
            {isDetailed ? (
              <p className="mt-0.5 truncate text-[12px] text-muted-foreground">
                {today}
              </p>
            ) : null}
          </div>
          {totalCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onReplan}
              disabled={loading}
              className="h-8 shrink-0 rounded-[7px] px-2 text-[12px] text-muted-foreground"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>Replanificar</span>
            </Button>
          ) : (
            <Button
              asChild
              variant="secondary"
              size="sm"
              className="h-8 shrink-0 rounded-[7px] px-2.5 text-[12px]"
            >
              <Link href="/planner">
                <Plus className="h-3.5 w-3.5" />
                <span>Añadir bloque</span>
              </Link>
            </Button>
          )}
        </div>

        {totalCount > 0 ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] text-muted-foreground">
              <span>
                {formatDurationEs(agenda?.completed_minutes ?? 0)} de{" "}
                {formatDurationEs(agenda?.total_minutes ?? 0)}
              </span>
              <span className="font-medium tabular-nums">
                {Math.round(agenda?.progress_percent ?? 0)} %
              </span>
            </div>
            <Progress value={agenda?.progress_percent ?? 0} className="h-1.5" />
          </div>
        ) : null}
      </div>

      <div className="mt-3">
        {loading && (
          <p className="py-4 text-[13px] text-muted-foreground">Cargando plan…</p>
        )}
        {!loading && totalCount === 0 && (
          <p className="py-1 text-[13px] text-muted-foreground">
            Sin bloques programados para hoy.
          </p>
        )}

        {totalCount > 0 ? (
          <ul className="divide-y divide-foreground/10 border-y border-foreground/10">
            {agenda?.items.map((item) => {
              const current = isNow(item);
              return (
                <li
                  key={item.task_id}
                  className={cn(
                    "ws-row flex min-h-12 items-center gap-2 py-1",
                    current && "bg-primary/[0.06]",
                  )}
                >
                  <button
                    type="button"
                    aria-label="Completar sesión"
                    onClick={() => onComplete(item.task_id)}
                    className="ws-row grid size-8 shrink-0 place-items-center text-muted-foreground outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring max-md:size-11"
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
                        "truncate text-[13.5px] font-medium text-foreground",
                        item.completed && "line-through opacity-55",
                      )}
                    >
                      {item.title}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-muted-foreground">
                      <span className="font-mono tabular-nums">
                        {formatTime(item.start_at)}–{formatTime(item.end_at)}
                      </span>
                      {isDetailed && item.course_name ? (
                        <span className="truncate">· {item.course_name}</span>
                      ) : null}
                    </div>
                  </div>

                  {current ? (
                    <span className="shrink-0 px-1 text-[11px] font-semibold text-primary">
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
