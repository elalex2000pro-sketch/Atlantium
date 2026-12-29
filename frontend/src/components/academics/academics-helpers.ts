import type { Variants } from "framer-motion";

import { ApiError } from "@/lib/api";
import { animationDuration } from "@/lib/interface-preferences";
import type { Grade } from "@/lib/types";
import { formatGradeEs } from "@/lib/utils";

export type Notice = { tone: "success" | "error"; text: string };

export type CourseSortMode = "name" | "average_desc" | "average_asc" | "schedule" | "manual";
export type CourseStatusFilter = "all" | "graded" | "risk";

export const COURSE_SORT_STORAGE_KEY = "autopilot-academics-sort";
export const COURSE_ORDER_STORAGE_KEY = "autopilot-academics-course-order";

export const COURSE_SORT_OPTIONS: Array<{ value: CourseSortMode; label: string }> = [
  { value: "name", label: "Por nombre (A-Z)" },
  { value: "average_desc", label: "Nota media (mayor a menor)" },
  { value: "average_asc", label: "Nota media (menor a mayor)" },
  { value: "schedule", label: "Orden del horario" },
  { value: "manual", label: "Orden manual" },
];

export function isCourseSortMode(value: string | null): value is CourseSortMode {
  return COURSE_SORT_OPTIONS.some((option) => option.value === value);
}

export function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

export function localDateKey(date = new Date()): string {
  const pad = (value: number) => (value < 10 ? `0${value}` : String(value));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

export function gradeOverTen(percent: number | null): string {
  return percent === null || !Number.isFinite(percent) ? "—" : formatGradeEs(percent / 10, 1);
}

export function toneForAverage(percent: number | null): string {
  if (percent === null) return "text-slate-400 dark:text-white/35";
  if (percent < 50) return "text-[#DC2626] dark:text-[#FF453A]";
  if (percent < 55) return "text-[#D97706] dark:text-[#FF9F0A]";
  return "text-primary";
}

export function formatDate(value: string | null): string {
  if (!value) return "Sin fecha";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (!Number.isFinite(date.getTime())) return value;
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
}

export function createSectionStagger(enabled: boolean, speed: number): Variants {
  if (!enabled) {
    return {
      hidden: {},
      visible: { transition: { staggerChildren: 0, delayChildren: 0 } },
    };
  }
  return {
    hidden: {},
    visible: {
      transition: {
        staggerChildren: animationDuration(0.04, speed),
        delayChildren: animationDuration(0.02, speed),
      },
    },
  };
}

export function createSectionItem(enabled: boolean, speed: number): Variants {
  if (!enabled) {
    return {
      hidden: { opacity: 1, y: 0 },
      visible: { opacity: 1, y: 0, transition: { duration: 0 } },
    };
  }
  return {
    hidden: { opacity: 0, y: 8 },
    visible: {
      opacity: 1,
      y: 0,
      transition: {
        duration: animationDuration(0.24, speed),
        ease: [0.22, 1, 0.36, 1],
      },
    },
  };
}

export interface EvolutionPoint {
  id: string;
  title: string;
  scoreTen: number;
  dateLabel: string;
}

export function buildEvolutionPoints(courseGrades: Grade[]): EvolutionPoint[] {
  return courseGrades
    .filter((grade) => grade.percentage !== null && Number.isFinite(grade.percentage))
    .sort((a, b) => {
      const aTime = a.graded_at
        ? new Date(`${a.graded_at.slice(0, 10)}T00:00:00`).getTime()
        : new Date(a.created_at).getTime();
      const bTime = b.graded_at
        ? new Date(`${b.graded_at.slice(0, 10)}T00:00:00`).getTime()
        : new Date(b.created_at).getTime();
      return aTime - bTime || a.created_at.localeCompare(b.created_at);
    })
    .map((grade) => ({
      id: grade.id,
      title: grade.title,
      scoreTen: Math.max(0, Math.min(10, (grade.percentage ?? 0) / 10)),
      dateLabel: formatDate(grade.graded_at),
    }));
}
