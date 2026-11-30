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
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-4 sm:gap-6">
          <div className="min-w-0">
            <h1 className="text-[26px] font-semibold leading-[1.1] tracking-[-0.03em] text-slate-900 dark:text-white sm:text-[30px]">
              Planificador
            </h1>
            {density === "detailed" && (
              <p className="mt-1 text-[12px] text-slate-500 dark:text-white/45">
                {todayLabel}
              </p>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Secciones del planificador"
            className="inline-flex items-center rounded-xl border border-black/[0.07] bg-white/55 p-1 backdrop-blur-md dark:border-white/[0.08] dark:bg-white/[0.04]"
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
                    "relative isolate flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/40",
                    selected
                      ? "text-primary dark:text-white"
                      : "text-slate-600 hover:text-slate-900 dark:text-white/55 dark:hover:text-white/85",
                  )}
                >
                  {selected &&
                    (allowNavMotion ? (
                      <motion.span
                        layoutId="planner-section-tab"
                        aria-hidden
                        transition={{ duration: navDuration, ease: [0.22, 1, 0.36, 1] }}
                        className="absolute inset-0 -z-10 rounded-lg bg-primary/[0.12] shadow-sm ring-1 ring-primary/15 dark:bg-white/[0.12] dark:ring-white/15"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="absolute inset-0 -z-10 rounded-lg bg-primary/[0.12] shadow-sm ring-1 ring-primary/15 dark:bg-white/[0.12] dark:ring-white/15"
                      />
                    ))}
                  <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
                  <span>{section.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {density === "detailed" && monthPendingExamCount > 0 && (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/20 bg-rose-500/[0.08] px-2.5 text-[11.5px] font-medium text-rose-700 dark:border-rose-400/20 dark:bg-rose-500/10 dark:text-rose-300">
              <CalendarClock className="h-3.5 w-3.5 shrink-0" />
              {monthPendingExamCount === 1
                ? "1 examen sin nota"
                : `${monthPendingExamCount} exámenes sin nota`}
            </span>
          )}
          <Button
            size="sm"
            onClick={(event) => toggleQuickAdd(event.currentTarget)}
            aria-expanded={quickAddOpen}
            aria-controls="planner-quick-event"
            aria-label={quickAddOpen ? "Cerrar formulario de evento" : "Añadir evento al calendario"}
            className="h-8 rounded-lg px-3 text-[12.5px]"
          >
            {quickAddOpen ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
            {quickAddOpen ? "Cerrar formulario" : "Nuevo evento"}
          </Button>
        </div>
      </header>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className={cn(
            "mt-3 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12.5px]",
            notice.tone === "error"
              ? "border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/20 dark:text-rose-200"
              : notice.tone === "success"
                ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-300"
                : "border-black/[0.07] bg-white/60 text-slate-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-white/70",
          )}
        >
          {notice.tone === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="min-w-0 flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="rounded-lg p-0.5 opacity-60 transition-opacity hover:opacity-100"
            aria-label="Cerrar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </>
  );
}
