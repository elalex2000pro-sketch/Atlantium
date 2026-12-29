"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { motion } from "framer-motion";
import { ChevronLeft, ChevronRight, Filter, PanelRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { longDate, type PlannerFilters, type PlannerViewMode } from "@/lib/planner";
import { cn } from "@/lib/utils";
import { VIEW_MODES } from "./planner-constants";
import { PlannerFiltersPopover } from "./planner-filters-popover";

export interface PlannerCalendarToolbarProps {
  viewMode: PlannerViewMode;
  changeViewMode: (mode: PlannerViewMode) => void;
  changePeriod: (delta: number) => void;
  goToday: () => void;
  monthLabel: string;
  weekLabel: string;
  selectedDay: string;
  density: string;
  monthExamCount: number;
  monthPending: number;
  monthImportantCount: number;
  selectedClassesCount: number;
  selectedExamsCount: number;
  selectedTasksCount: number;
  filters: PlannerFilters;
  setFilters: Dispatch<SetStateAction<PlannerFilters>>;
  filtersOpen: boolean;
  setFiltersOpen: Dispatch<SetStateAction<boolean>>;
  filtersContainerRef: RefObject<HTMLDivElement>;
  courseFilterOptions: Array<{ value: string; label: string }>;
  activeFilterCount: number;
  agendaOpen: boolean;
  setAgendaOpen: (open: boolean) => void;
  closeAgenda: () => void;
  agendaTriggerRef: RefObject<HTMLButtonElement>;
  selectedDayItemCount: number;
  allowNavMotion: boolean;
  navDuration: number;
  allowPanelMotion: boolean;
  panelDuration: number;
}

export function PlannerCalendarToolbar({
  viewMode,
  changeViewMode,
  changePeriod,
  goToday,
  monthLabel,
  weekLabel,
  selectedDay,
  density,
  monthExamCount,
  monthPending,
  monthImportantCount,
  selectedClassesCount,
  selectedExamsCount,
  selectedTasksCount,
  filters,
  setFilters,
  filtersOpen,
  setFiltersOpen,
  filtersContainerRef,
  courseFilterOptions,
  activeFilterCount,
  agendaOpen,
  setAgendaOpen,
  closeAgenda,
  agendaTriggerRef,
  selectedDayItemCount,
  allowNavMotion,
  navDuration,
  allowPanelMotion,
  panelDuration,
}: PlannerCalendarToolbarProps) {
  return (
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-2.5 sm:gap-3">
                    <div className="inline-flex items-center divide-x divide-[var(--ws-border)] overflow-hidden rounded-[7px] border border-[var(--ws-border)]">
                      <Button
                        variant="ghost"
                        size="icon"
                        data-touch-compact=""
                        className="h-8 w-8 rounded-none border-0 bg-transparent text-[#787774] hover:bg-black/[0.04] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:bg-white/[0.06] dark:hover:text-[#eeeeec]"
                        onClick={() => changePeriod(-1)}
                        aria-label="Periodo anterior"
                      >
                        <ChevronLeft className="h-4 w-4" strokeWidth={1.75} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        data-touch-compact=""
                        onClick={goToday}
                        className="h-8 rounded-none border-0 bg-transparent px-3 text-[12px] font-medium text-[#1f1f1d] hover:bg-black/[0.04] dark:text-[#eeeeec] dark:hover:bg-white/[0.06]"
                      >
                        Hoy
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        data-touch-compact=""
                        className="h-8 w-8 rounded-none border-0 bg-transparent text-[#787774] hover:bg-black/[0.04] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:bg-white/[0.06] dark:hover:text-[#eeeeec]"
                        onClick={() => changePeriod(1)}
                        aria-label="Periodo siguiente"
                      >
                        <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
                      </Button>
                    </div>
                    <div className="order-2 w-full min-w-0 sm:order-none sm:w-auto">
                      <h2 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#1f1f1d] dark:text-[#eeeeec] sm:text-[20px]">
                        {viewMode === "month"
                          ? monthLabel
                          : viewMode === "week"
                            ? weekLabel
                            : longDate(selectedDay)}
                      </h2>
                      {density === "detailed" && (
                        <p className="mt-0.5 text-[12px] tabular-nums text-[#787774] dark:text-[#8f8e8a]">
                          {viewMode === "month"
                            ? `${monthExamCount} ${monthExamCount === 1 ? "examen" : "exámenes"} · ${monthPending} ${monthPending === 1 ? "tarea" : "tareas"} · ${monthImportantCount} ${monthImportantCount === 1 ? "otro hito" : "otros hitos"}`
                            : viewMode === "week"
                              ? `${filters.hideWeekends ? "Lunes a viernes" : "Lunes a domingo"} · ${monthPending} ${monthPending === 1 ? "tarea pendiente" : "tareas pendientes"} en ${monthLabel}`
                              : `${selectedClassesCount} clase${selectedClassesCount === 1 ? "" : "s"} · ${selectedExamsCount} ${selectedExamsCount === 1 ? "examen" : "exámenes"} · ${selectedTasksCount} tarea${selectedTasksCount === 1 ? "" : "s"} · ${monthPending} ${monthPending === 1 ? "tarea pendiente" : "tareas pendientes"} en ${monthLabel}`}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="relative flex w-full flex-wrap items-center gap-2 sm:w-auto">
                    <div
                      role="group"
                      aria-label="Vista del calendario"
                      className="inline-flex rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]"
                    >
                      {VIEW_MODES.map((mode) => {
                        const pressed = viewMode === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            data-touch-compact=""
                            onClick={() => changeViewMode(mode.id)}
                            aria-pressed={pressed}
                            className={cn(
                              "relative rounded-[5px] px-2.5 py-1 text-[12px] font-medium transition-colors",
                              pressed
                                ? "text-[#1f1f1d] dark:text-[#eeeeec]"
                                : "text-[#787774] hover:text-[#1f1f1d] dark:text-[#8f8e8a] dark:hover:text-[#eeeeec]",
                            )}
                          >
                            {pressed ? (
                              <motion.span
                                layoutId="planner-view-tab"
                                transition={
                                  allowNavMotion
                                    ? { type: "spring", stiffness: 460, damping: 36, duration: navDuration }
                                    : { duration: 0 }
                                }
                                className="absolute inset-0 rounded-[5px] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] dark:bg-[#2a2a28]"
                                aria-hidden="true"
                              />
                            ) : null}
                            <span className="relative z-10">{mode.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div ref={filtersContainerRef} className="sm:relative">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-touch-compact=""
                        onClick={() => setFiltersOpen((open) => !open)}
                        aria-expanded={filtersOpen}
                        aria-controls="planner-filters-popover"
                        className={cn(
                          "h-8 rounded-[7px] border-[var(--ws-border)] bg-transparent px-2.5 text-[12px] font-medium text-[#1f1f1d] hover:bg-black/[0.04] dark:text-[#eeeeec] dark:hover:bg-white/[0.06]",
                          activeFilterCount > 0 && "bg-black/[0.05] dark:bg-white/[0.08]",
                        )}
                      >
                        <Filter className="h-3.5 w-3.5 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                        <span>Filtros</span>
                        {activeFilterCount > 0 && (
                          <span className="rounded-[5px] bg-[#1f1f1d] px-1.5 py-0.2 text-[10px] font-medium tabular-nums text-[#fcfbfa] dark:bg-[#eeeeec] dark:text-[#1f1f1d]">
                            {activeFilterCount}
                          </span>
                        )}
                      </Button>


                      <PlannerFiltersPopover
                        open={filtersOpen}
                        filters={filters}
                        setFilters={setFilters}
                        courseFilterOptions={courseFilterOptions}
                        activeFilterCount={activeFilterCount}
                        allowPanelMotion={allowPanelMotion}
                        panelDuration={panelDuration}
                      />
                    </div>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-touch-compact=""
                      ref={agendaTriggerRef}
                      onClick={agendaOpen ? closeAgenda : () => setAgendaOpen(true)}
                      aria-label="Agenda"
                      aria-expanded={agendaOpen}
                      aria-pressed={agendaOpen}
                      aria-controls="planner-agenda-drawer"
                      className={cn(
                        "h-8 rounded-[7px] border-[var(--ws-border)] bg-transparent px-2.5 text-[12px] font-medium text-[#1f1f1d] hover:bg-black/[0.04] dark:text-[#eeeeec] dark:hover:bg-white/[0.06]",
                        agendaOpen && "bg-black/[0.06] dark:bg-white/[0.1]",
                      )}
                    >
                      <PanelRight className="h-3.5 w-3.5 text-[#787774] dark:text-[#8f8e8a]" strokeWidth={1.75} />
                      <span>Agenda</span>
                      {selectedDayItemCount > 0 ? (
                        <span aria-hidden className="rounded-[5px] bg-black/[0.06] px-1.5 py-0.2 text-[10.5px] font-medium tabular-nums text-foreground dark:bg-white/[0.1]">
                          {selectedDayItemCount}
                        </span>
                      ) : null}
                    </Button>
                  </div>
                </div>
  );
}
