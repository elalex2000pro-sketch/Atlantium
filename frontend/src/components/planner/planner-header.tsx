"use client";

import type { Dispatch, KeyboardEvent, SetStateAction } from "react";
import { motion } from "framer-motion";
import {
  AlertCircle,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  LayoutGrid,
  Plus,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Notice, PlannerSection } from "@/lib/planner";

type Props = {
  activeSection: PlannerSection;
  onSectionChange: (section: PlannerSection) => void;
  todayLabel: string;
  density: "essential" | "detailed";
  allowNavMotion: boolean;
  navDuration: number;
  monthPendingExamCount: number;
  quickAddOpen: boolean;
  toggleQuickAdd: (trigger?: HTMLButtonElement | null) => void;
  notice: Notice | null;
  setNotice: Dispatch<SetStateAction<Notice | null>>;
};

const SECTIONS: { id: PlannerSection; label: string; icon: typeof CalendarDays }[] = [
  { id: "calendar", label: "Calendario", icon: CalendarDays },
  { id: "timetable", label: "Horario", icon: LayoutGrid },
];

export function PlannerHeader({
  activeSection,
  onSectionChange,
  todayLabel,
  density,
  allowNavMotion,
  navDuration,
  monthPendingExamCount,
  quickAddOpen,
  toggleQuickAdd,
  notice,
  setNotice,
}: Props) {
  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % SECTIONS.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + SECTIONS.length) % SECTIONS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = SECTIONS.length - 1;
    else return;

    event.preventDefault();
    const target = SECTIONS[nextIndex];
    onSectionChange(target.id);
    window.requestAnimationFrame(() => {
      document.getElementById(`planner-tab-${target.id}`)?.focus();
    });
  }

  return (
    <>
      <header className="border-b border-black/[0.06] pb-5 dark:border-white/[0.07]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-muted-foreground">
          <span className="-ml-1.5 inline-flex items-center rounded-[5px] px-1.5 py-0.5 font-medium">
            {todayLabel}
          </span>
          {density === "detailed" && monthPendingExamCount > 0 ? (
            <>
              <span aria-hidden="true" className="opacity-40">·</span>
              <span className="inline-flex items-center gap-1.5 font-medium tabular-nums text-rose-600 dark:text-rose-400">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                {monthPendingExamCount === 1
                  ? "1 examen sin nota"
                  : `${monthPendingExamCount} exámenes sin nota`}
              </span>
            </>
          ) : null}
        </div>

        <div className="mt-1 flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-5">
            <h1 className="text-[26px] font-semibold leading-[1.15] tracking-[-0.026em] text-foreground sm:text-[30px]">
              Planificador
            </h1>

            <div
              role="tablist"
              aria-label="Secciones del planificador"
              className="inline-flex items-center rounded-[7px] bg-black/[0.04] p-0.5 dark:bg-white/[0.06]"
            >
              {SECTIONS.map((section, index) => {
                const Icon = section.icon;
                const selected = activeSection === section.id;
                return (
                  <button
                    key={section.id}
                    id={`planner-tab-${section.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`planner-panel-${section.id}`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => onSectionChange(section.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    className={cn(
                      "relative isolate flex h-7 items-center gap-1.5 rounded-[5px] px-2.5 text-[12.5px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {selected &&
                      (allowNavMotion ? (
                        <motion.span
                          layoutId="planner-section-tab"
                          aria-hidden
                          transition={{ duration: navDuration, ease: [0.22, 1, 0.36, 1] }}
                          className="absolute inset-0 -z-10 rounded-[5px] bg-white shadow-sm ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:ring-white/[0.08]"
                        />
                      ) : (
                        <span
                          aria-hidden
                          className="absolute inset-0 -z-10 rounded-[5px] bg-white shadow-sm ring-1 ring-black/[0.05] dark:bg-white/[0.12] dark:ring-white/[0.08]"
                        />
                      ))}
                    <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{section.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={(event) => toggleQuickAdd(event.currentTarget)}
              aria-expanded={quickAddOpen}
              aria-controls="planner-quick-event"
              aria-label={quickAddOpen ? "Cerrar formulario de evento" : "Añadir evento al calendario"}
              className="inline-flex h-8 touch-manipulation items-center gap-1.5 rounded-[7px] bg-[#1f1f1d] px-3 text-[12.5px] font-medium text-white transition-colors hover:bg-[#333330] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-[#eeeeec] dark:text-[#191919] dark:hover:bg-white"
            >
              {quickAddOpen ? (
                <X className="h-3.5 w-3.5" strokeWidth={1.85} />
              ) : (
                <Plus className="h-3.5 w-3.5" strokeWidth={1.85} />
              )}
              {quickAddOpen ? "Cerrar formulario" : "Nuevo evento"}
            </button>
          </div>
        </div>
      </header>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "mt-4 flex items-start gap-2 rounded-[8px] border px-3.5 py-2.5 text-[12.5px] leading-5",
            notice.tone === "error"
              ? "border-rose-500/20 bg-rose-500/[0.08] text-rose-700 dark:border-rose-400/20 dark:text-rose-200"
              : notice.tone === "success"
                ? "border-emerald-500/20 bg-emerald-500/[0.08] text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-300"
                : "border-black/[0.07] bg-black/[0.025] text-foreground/80 dark:border-white/[0.08] dark:bg-white/[0.04]",
          )}
        >
          {notice.tone === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} />
          )}
          <span className="min-w-0 flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-[5px] px-1 opacity-60 transition-opacity hover:opacity-100"
            aria-label="Cerrar aviso"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.8} />
          </button>
        </div>
      )}
    </>
  );
}
