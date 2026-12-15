import type { Grade } from "@/lib/types";

/** El navegador puede descartar la coma al escribir en un input de tipo number.
 * Reservamos null para un campo realmente vacío y NaN para un valor incorrecto. */
export function gradeDecimal(text: string): number | null {
  const clean = text.trim();
  if (!clean) return null;
  if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(clean)) return NaN;
  const number = Number(clean.replace(",", "."));
  return Number.isFinite(number) ? number : NaN;
}

type GradeNumbers = Pick<Grade, "score" | "max_score" | "weight">;
type InputError = { error: string; field: "score" | "max_score" | "weight" };

export function gradeNumbers(
  scoreText: string,
  maximumText: string,
  weightText: string,
  percentageWeight = false,
): GradeNumbers | InputError {
  const score = gradeDecimal(scoreText);
  const max = gradeDecimal(maximumText);
  const weight = gradeDecimal(weightText);
  if (max === null || !Number.isFinite(max) || max <= 0) {
    return { field: "max_score", error: "Indica una puntuación máxima mayor que 0." };
  }
  if (score !== null && !Number.isFinite(score)) {
    return { field: "score", error: "Revisa la nota. Usa un número como 8,5 o 8.5." };
  }
  if (score !== null && score > max) {
    return { field: "score", error: "La nota no puede superar la puntuación máxima." };
  }
  if (weight !== null && (!Number.isFinite(weight) || (percentageWeight && weight > 100))) {
    return {
      field: "weight",
      error: percentageWeight
        ? "El peso debe estar entre 0 y 100."
        : "Indica un peso válido de 0 en adelante.",
    };
  }
  return { score, max_score: max, weight };
}

type Edit = Partial<
  Pick<
    Grade,
    "title" | "course_id" | "graded_at" | "score" | "max_score" | "weight" | "notes" | "trimester" | "unit"
  >
>;

/** Comparar con el original al abrir, no con una actualización recibida mientras se escribe. */
export function gradeChanges(original: Grade, next: Edit): Edit {
  const result = { ...next };
  for (const key of Object.keys(result) as (keyof Edit)[]) {
    if ((original[key] ?? null) === (result[key] ?? null)) delete result[key];
  }
  return result;
}
