"use client";

import { useState } from "react";
import {
  CalendarClock,
  CheckCircle2,
  Loader2,
  Pencil,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  examCourseName,
  formatExamDate,
  formatExamScore,
  formatExamWeight,
  isPendingExam,
} from "@/lib/exams";
import type { Course, Grade } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ExamCardProps {
  exam: Grade;
  course?: Course;
  busy?: boolean;
  onEdit: () => void;
  onGrade: () => void;
  onDelete: () => Promise<void>;
}

export function ExamCard({ exam, course, busy = false, onEdit, onGrade, onDelete }: ExamCardProps) {
  const [confirming, setConfirming] = useState(false);
  const pending = isPendingExam(exam);
  const percent = exam.percentage;
  const courseMap = new Map<string, Course>();
  if (course) courseMap.set(course.id, course);
  const courseName = examCourseName(exam, courseMap);

  const accent = course?.color?.trim() || (pending ? "#dc2626" : "#16a34a");

  async function handleDelete() {
    await onDelete();
    setConfirming(false);
  }

  return (
    <div
      style={{ borderLeftColor: accent }}
      className="group relative rounded-[8px] border border-black/[0.07] border-l-[3px] bg-black/[0.02] p-3 transition-colors hover:bg-black/[0.035] dark:border-white/[0.08] dark:bg-white/[0.025] dark:hover:bg-white/[0.04]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            className={cn(
              "mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px]",
              pending
                ? "bg-rose-500/10 text-rose-600 dark:text-rose-300"
                : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            )}
          >
            {pending ? (
              <CalendarClock className="h-4 w-4" strokeWidth={1.7} />
            ) : (
              <CheckCircle2 className="h-4 w-4" strokeWidth={1.7} />
            )}
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <p className="truncate text-[13.5px] font-medium text-foreground">
                {exam.title}
              </p>
              {pending ? (
                <span className="shrink-0 rounded-[5px] bg-amber-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                  Pendiente
                </span>
              ) : (
                <span className="shrink-0 rounded-[5px] bg-emerald-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-300">
                  Calificado
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-muted-foreground">
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: course?.color ?? accent }}
                />
                <span className="max-w-[180px] truncate">{courseName}</span>
              </span>
              <span aria-hidden="true" className="opacity-45">·</span>
              <span className="font-mono text-[11.5px] tabular-nums">{formatExamDate(exam)}</span>
              <span aria-hidden="true" className="opacity-45">·</span>
              <span className="tabular-nums">{formatExamWeight(exam.weight)}</span>
            </div>
          </div>
        </div>

        <div className="shrink-0 text-right">
          <p
            className={cn(
              "font-mono text-[15px] font-semibold tabular-nums tracking-[-0.02em]",
              pending ? "text-muted-foreground" : "text-emerald-700 dark:text-emerald-300",
            )}
          >
            {formatExamScore(exam.score, exam.max_score)}
          </p>
          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
            {percent === null
              ? "sin nota"
              : `${percent.toLocaleString("es-ES", {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                })}%`}
          </p>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-black/[0.06] pt-2 dark:border-white/[0.07]">
        <button
          type="button"
          onClick={onGrade}
          disabled={busy}
          className={cn(
            "inline-flex h-7 items-center gap-1.5 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors active:scale-[0.98] disabled:opacity-50",
            pending
              ? "bg-[#1f1f1d] text-white hover:bg-[#333330] dark:bg-[#eeeeec] dark:text-[#191919] dark:hover:bg-white"
              : "border border-black/[0.08] bg-white/60 text-foreground/85 hover:bg-black/[0.04] dark:border-white/[0.09] dark:bg-white/[0.03] dark:hover:bg-white/[0.07]",
          )}
        >
          <CalendarClock className="h-3.5 w-3.5" strokeWidth={1.7} />
          {pending ? "Registrar nota" : "Corregir nota"}
        </button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-7 rounded-[6px] px-2.5 text-[12px]"
          onClick={onEdit}
          disabled={busy}
        >
          <Pencil className="h-3.5 w-3.5" strokeWidth={1.7} /> Editar
        </Button>
        <button
          type="button"
          data-touch-compact
          onClick={() => setConfirming((value) => !value)}
          disabled={busy}
          aria-label={`Eliminar ${exam.title}`}
          title="Eliminar examen"
          className="ml-auto flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600 disabled:opacity-40 dark:hover:text-rose-300"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />}
        </button>
      </div>

      {confirming ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-rose-500/20 bg-rose-500/[0.08] px-3 py-2">
          <p className="text-[12px] font-medium text-rose-700 dark:text-rose-200">
            ¿Eliminar este examen del calendario y de la media?
          </p>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              className="h-7 rounded-[6px] px-2.5 text-[11.5px]"
              onClick={() => void handleDelete()}
              disabled={busy}
            >
              {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
              Eliminar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 rounded-[6px] px-2.5 text-[11.5px]"
              onClick={() => setConfirming(false)}
              disabled={busy}
            >
              Cancelar
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
