"use client";

import { CalendarDays, Clock, FileText, GraduationCap } from "lucide-react";

import { formatDurationEs } from "@/lib/utils";

export interface PlannerWeekSummaryProps {
  density: string;
  weekLabel: string;
  weekExamCount: number;
  weekTasksCount: number;
  weekOtherEventsCount: number;
  weekEstimatedMinutes: number;
}

export function PlannerWeekSummary({
  density,
  weekLabel,
  weekExamCount,
  weekTasksCount,
  weekOtherEventsCount,
  weekEstimatedMinutes,
}: PlannerWeekSummaryProps) {
  return (
                <section
                  data-planner-summary
                  className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--ws-border)] pt-4"
                >
                  <div className="flex items-center gap-2.5">
                    <CalendarDays className="h-4 w-4 shrink-0 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                    <div>
                      <p className="text-[13px] font-medium text-[#1f1f1d] dark:text-[#eeeeec]">
                        Resumen de la semana
                      </p>
                      {density === "detailed" && (
                        <p className="text-[11.5px] text-[#787774] dark:text-[#8f8e8a]">{weekLabel}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-5 sm:gap-7">
                    <div className="flex items-center gap-2">
                      <GraduationCap className="h-3.5 w-3.5 text-[#c94a3f] dark:text-[#f06e63]" strokeWidth={1.75} />
                      <div>
                        <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">Exámenes</p>
                        <p className="text-[14px] font-semibold tabular-nums text-[#1f1f1d] dark:text-[#eeeeec]">
                          {weekExamCount}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <FileText className="h-3.5 w-3.5 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                      <div>
                        <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">Tareas</p>
                        <p className="text-[14px] font-semibold tabular-nums text-[#1f1f1d] dark:text-[#eeeeec]">
                          {weekTasksCount}
                        </p>
                      </div>
                    </div>

                    {weekOtherEventsCount > 0 && (
                      <div className="flex items-center gap-2">
                        <CalendarDays className="h-3.5 w-3.5 text-[#b57c16] dark:text-[#e6ad42]" strokeWidth={1.75} />
                        <div>
                          <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">
                            Otros hitos
                          </p>
                          <p className="text-[14px] font-semibold tabular-nums text-[#1f1f1d] dark:text-[#eeeeec]">
                            {weekOtherEventsCount}
                          </p>
                        </div>
                      </div>
                    )}

                    {weekEstimatedMinutes > 0 && (
                      <div className="flex items-center gap-2">
                        <Clock className="h-3.5 w-3.5 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                        <div>
                          <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">
                            Tiempo estimado
                          </p>
                          <p className="text-[14px] font-semibold tabular-nums text-[#1f1f1d] dark:text-[#eeeeec]">
                            {formatDurationEs(weekEstimatedMinutes)}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </section>
  );
}
