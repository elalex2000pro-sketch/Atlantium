"use client";

import { useId, useMemo, useState } from "react";
import { ChevronDown, Pencil } from "lucide-react";

import { localDateKey } from "@/lib/dashboard";
import { examDateKey } from "@/lib/exams";
import type { Course, Grade, ImportantDate } from "@/lib/types";
import { cn } from "@/lib/utils";

interface DateEntry {
  id: string;
  day: string;
  title: string;
  exam?: Grade;
  notes?: string | null;
}

function calendarDate(key: string) {
  return new Date(`${key}T12:00:00`);
}

/** Los exámenes y fechas son días civiles. No se convierten en instantes UTC. */
export function UpcomingDates({
  dates, grades, courses, today, detailed, incomplete, ready, onEdit,
}: {
  dates: ImportantDate[] | null;
  grades: Grade[];
  courses: Map<string, Course>;
  today: string;
  detailed: boolean;
  incomplete: boolean;
  ready: boolean;
  onEdit: (exam: Grade) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const titleId = useId();
  const entries = useMemo(() => {
    const list: DateEntry[] = [];
    for (const exam of grades) {
      const day = examDateKey(exam);
      if (exam.is_exam && exam.score === null && day && day >= today) {
        list.push({ id: `exam-${exam.id}`, day, title: exam.title, exam });
      }
    }
    for (const date of dates ?? []) {
      if (date.date >= today) {
        list.push({ id: date.id, day: date.date, title: date.title, notes: date.notes });
      }
    }
    return list.sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title, "es"));
  }, [dates, grades, today]);

  const warning = incomplete && (
    <p role="status" className="text-[13px] text-amber-800 dark:text-amber-300">
      Faltan datos de las próximas fechas.
    </p>
  );
  if (!entries.length) {
    if (incomplete) return warning;
    return ready && detailed ? (
      <p className="text-[13px] text-muted-foreground">Sin exámenes ni fechas importantes a la vista.</p>
    ) : null;
  }

  const next = calendarDate(today);
  next.setDate(next.getDate() + 1);
  const tomorrow = localDateKey(next);
  const limit = detailed ? 2 : 1;
  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={titleId} className="text-[15px] font-semibold tracking-tight">
          Próximas fechas
          <span aria-hidden="true" className="ml-2 font-mono text-[12px] font-normal text-muted-foreground">{entries.length}</span>
        </h2>
        {entries.length > 1 && (
          <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
            className={cn(
              "inline-flex min-h-8 items-center gap-1 text-[13px] font-medium text-primary hover:underline",
              entries.length <= limit && "sm:hidden",
            )}>
            {expanded ? "Ver menos" : `Ver las ${entries.length} fechas`}
            <ChevronDown size={14} className={expanded ? "rotate-180" : ""} />
          </button>
        )}
      </div>
      {warning}
      <ul className={cn(
        "grid min-w-0 gap-2",
        detailed && "grid-cols-[repeat(auto-fit,minmax(min(100%,225px),1fr))]",
        expanded && "max-h-80 overflow-y-auto overscroll-contain",
      )}>
        {(expanded ? entries : entries.slice(0, limit)).map((item, index) => {
          const day = calendarDate(item.day);
          const course = item.exam?.course_id ? courses.get(item.exam.course_id) : null;
          const when = item.day === today ? "Hoy" : item.day === tomorrow ? "Mañana" : "";
          const caption = [when, item.exam ? "Examen" : "Fecha importante", course?.name].filter(Boolean).join(" · ");
          const heading = (
            <>
              <time dateTime={item.day} title={day.toLocaleDateString("es-ES", { dateStyle: "long" })}
                className={cn(
                  "flex h-[46px] w-[42px] shrink-0 flex-col items-center justify-center rounded-[9px] leading-none",
                  item.exam ? "bg-primary/10 text-primary" : "bg-amber-400/15 text-amber-900 dark:text-amber-200",
                )}>
                <span className="text-[18px] font-semibold tabular-nums">{day.getDate()}</span>
                <span className="mt-1 text-[10px] font-semibold uppercase tracking-wide">
                  {day.toLocaleDateString("es-ES", { month: "short" }).replace(".", "")}
                </span>
              </time>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] text-muted-foreground" title={caption}>{caption}</span>
                <span className={cn("mt-0.5 block text-sm font-medium leading-snug [overflow-wrap:anywhere]", !expanded && "line-clamp-2")}>
                  {item.title}
                </span>
              </span>
            </>
          );
          const row = "flex min-h-[60px] w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left";
          const bandLabel = item.exam ? "EXAMEN" : "FECHA";
          const bandBadge = item.day === today ? "HOY" : item.day === tomorrow ? "MAÑANA" : `${day.getDate()} ${day.toLocaleDateString("es-ES", { month: "short" }).replace(".", "").toUpperCase()}`;
          return (
            <li key={item.id} className={cn("ws-surface min-w-0 overflow-hidden", !expanded && index > 0 && "hidden sm:block")}>
              <div className="flex items-center justify-between border-b border-[var(--ws-border)] bg-black/[0.025] px-3.5 py-1.5 dark:bg-white/[0.035]">
                <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-medium tracking-wide text-muted-foreground">
                  <span className={cn("h-1.5 w-1.5 rounded-full", item.exam ? "bg-primary" : "bg-amber-500")} />
                  {bandLabel}
                </span>
                <span className={cn(
                  "rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums",
                  item.exam
                    ? "bg-primary/10 text-primary"
                    : "bg-amber-500/15 text-amber-800 dark:text-amber-300",
                )}>
                  {bandBadge}
                </span>
              </div>
              {item.exam ? (
                <button type="button" aria-label={`Editar examen ${item.title}`} aria-haspopup="dialog"
                  className={cn(row, "group hover:bg-primary/5 focus-visible:ring-inset")} onClick={() => onEdit(item.exam!)}>
                  {heading}
                  <Pencil size={14} className="shrink-0 text-muted-foreground group-hover:text-primary" />
                </button>
              ) : item.notes ? (
                <details className="group">
                  <summary className={cn(row, "cursor-pointer list-none hover:bg-foreground/[0.03] [&::-webkit-details-marker]:hidden")}>
                    {heading}
                    <ChevronDown size={15} className="shrink-0 text-muted-foreground group-open:rotate-180" />
                  </summary>
                  <p className="whitespace-pre-wrap border-t border-[var(--ws-border)] px-3.5 py-2.5 text-[13px] text-foreground/85 [overflow-wrap:anywhere]">{item.notes}</p>
                </details>
              ) : (
                <div className={row}>{heading}</div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
