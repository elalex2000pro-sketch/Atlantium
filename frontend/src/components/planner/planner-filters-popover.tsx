"use client";

import type { Dispatch, SetStateAction } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SelectMenu } from "@/components/ui/select-menu";
import { DEFAULT_PLANNER_FILTERS, type PlannerFilters } from "@/lib/planner";
import { cn } from "@/lib/utils";
import { SOURCE_OPTIONS } from "./planner-constants";

export interface PlannerFiltersPopoverProps {
  open: boolean;
  filters: PlannerFilters;
  setFilters: Dispatch<SetStateAction<PlannerFilters>>;
  courseFilterOptions: Array<{ value: string; label: string }>;
  activeFilterCount: number;
  allowPanelMotion: boolean;
  panelDuration: number;
}

export function PlannerFiltersPopover({
  open: filtersOpen,
  filters,
  setFilters,
  courseFilterOptions,
  activeFilterCount,
  allowPanelMotion,
  panelDuration,
}: PlannerFiltersPopoverProps) {
  return (
                      <AnimatePresence>
                        {filtersOpen ? (
                          <motion.div
                            id="planner-filters-popover"
                            role="region"
                            aria-label="Filtros del planificador"
                            initial={allowPanelMotion ? { opacity: 0, y: -4, scale: 0.98 } : false}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={allowPanelMotion ? { opacity: 0, y: -4, scale: 0.98 } : { opacity: 0 }}
                            transition={{ duration: allowPanelMotion ? panelDuration * 0.75 : 0 }}
                            className="ws-surface absolute inset-x-0 top-full z-40 mt-2 bg-white/95 p-3.5 shadow-lg sm:inset-x-auto sm:right-0 sm:w-72 dark:bg-[#202020]/95"
                          >
                            <div className="space-y-3">
                              <div className="space-y-1">
                                <label
                                  htmlFor="planner-filter-course"
                                  className="text-[11.5px] font-medium text-[#787774] dark:text-[#8f8e8a]"
                                >
                                  Asignatura
                                </label>
                                <SelectMenu
                                  id="planner-filter-course"
                                  value={filters.courseId}
                                  onValueChange={(value) =>
                                    setFilters((curr) => ({ ...curr, courseId: value }))
                                  }
                                  options={courseFilterOptions}
                                  placeholder="Todas las asignaturas"
                                  className="w-full"
                                  ariaLabel="Filtrar por asignatura"
                                />
                              </div>

                              <div className="space-y-1">
                                <span className="text-[11.5px] font-medium text-[#787774] dark:text-[#8f8e8a]">
                                  Origen de eventos
                                </span>
                                <div
                                  role="group"
                                  aria-label="Origen de eventos"
                                  className="grid grid-cols-3 gap-0.5 rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]"
                                >
                                  {SOURCE_OPTIONS.map((option) => (
                                    <button
                                      key={option.id}
                                      type="button"
                                      data-touch-compact=""
                                      aria-pressed={filters.source === option.id}
                                      onClick={() =>
                                        setFilters((curr) => ({ ...curr, source: option.id }))
                                      }
                                      className={cn(
                                        "rounded-[5px] px-2 py-1 text-[11.5px] font-medium transition-colors",
                                        filters.source === option.id
                                          ? "bg-white text-[#1f1f1d] shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-[#2a2a28] dark:text-[#eeeeec]"
                                          : "text-[#787774] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:text-[#eeeeec]",
                                      )}
                                    >
                                      {option.label}
                                    </button>
                                  ))}
                                </div>
                                {filters.source !== "all" && (
                                  <p className="text-[11px] text-[#787774] dark:text-[#8f8e8a]">
                                    {filters.source === "personal"
                                      ? "Solo elementos propios (sin eventos de Aulas)."
                                      : "Solo eventos procedentes de Aulas."}
                                  </p>
                                )}
                              </div>

                              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[7px] px-1 py-1 text-[12px] text-[#1f1f1d] dark:text-[#eeeeec]">
                                <span>Ocultar fines de semana</span>
                                <input
                                  type="checkbox"
                                  checked={filters.hideWeekends}
                                  onChange={(e) =>
                                    setFilters((curr) => ({
                                      ...curr,
                                      hideWeekends: e.target.checked,
                                    }))
                                  }
                                  className="h-4 w-4 rounded accent-primary"
                                />
                              </label>

                              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[7px] px-1 py-1 text-[12px] text-[#1f1f1d] dark:text-[#eeeeec]">
                                <span>Mostrar clases del horario</span>
                                <input
                                  type="checkbox"
                                  checked={filters.showClasses}
                                  onChange={(e) =>
                                    setFilters((curr) => ({
                                      ...curr,
                                      showClasses: e.target.checked,
                                    }))
                                  }
                                  className="h-4 w-4 rounded accent-primary"
                                />
                              </label>

                              <div className="border-t border-[var(--ws-border)] pt-2.5">
                                <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">
                                  Leyenda de categorías
                                </p>
                                <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-[#dc2626]" aria-hidden />
                                    Exámenes
                                  </span>
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-primary" aria-hidden />
                                    Tareas
                                  </span>
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-sky-500" aria-hidden />
                                    Aulas
                                  </span>
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
                                    Otros hitos
                                  </span>
                                </div>
                              </div>

                              {activeFilterCount > 0 && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  data-touch-compact=""
                                  onClick={() => setFilters(DEFAULT_PLANNER_FILTERS)}
                                  className="h-7 w-full justify-center rounded-[7px] text-[11.5px]"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  Limpiar filtros
                                </Button>
                              )}
                            </div>
                          </motion.div>
                        ) : null}
                      </AnimatePresence>
  );
}
