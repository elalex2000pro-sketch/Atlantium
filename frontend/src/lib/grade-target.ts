import type { Grade } from "@/lib/types";

type Mark = Pick<Grade, "percentage" | "weight">;

export type TargetResult = {
  count: number;
  method: "weighted" | "simple" | "ignored";
  required: number | null;
  projected: number;
  best: number;
};

// Vacío solo significa «sin peso» en el campo opcional.
export function targetNumber(value: string) {
  const clean = value.trim();
  if (!clean) return null;
  if (!/^(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(clean)) return NaN;
  return Number(clean.replace(",", "."));
}

// Grade.percentage y _weighted_average redondean a dos decimales en Python.
// En empates binarios exactos (.125, .375, .625 y .875) gana la centésima par.
function roundPercent(value: number) {
  if ((value * 8) % 4 === 1) return Math.floor(value * 100) / 100;
  return Number(value.toFixed(2));
}

export function gradeTarget(
  grades: readonly Mark[],
  goal: number,
  maximum: number,
  weight: number | null,
): TargetResult | null {
  const last = Math.ceil(maximum * 100);
  if (!Number.isFinite(goal) || goal < 0 || goal > 10 || maximum <= 0 || !Number.isSafeInteger(last))
    return null;
  if (weight !== null && (!Number.isFinite(weight) || weight < 0)) return null;

  let count = 0;
  let simpleSum = 0;
  let weightedSum = 0;
  let weightSum = 0;
  let allWeighted = weight !== null;
  for (const mark of grades) {
    if (mark.percentage === null) continue;
    if (!Number.isFinite(mark.percentage) || mark.percentage < 0) return null;
    count += 1;
    simpleSum += mark.percentage;
    if (mark.weight === null) {
      allWeighted = false;
    } else {
      if (!Number.isFinite(mark.weight) || mark.weight < 0) return null;
      weightSum += mark.weight;
      weightedSum += mark.percentage * mark.weight;
    }
  }

  // Si falta un peso o son todos cero, la API cambia a media aritmética.
  weightSum += weight ?? 0;
  const weighted = allWeighted && weightSum > 0;
  const method = !weighted ? "simple" : weight === 0 ? "ignored" : "weighted";
  const previous = weighted ? weightedSum : simpleSum;
  const divisor = weighted ? weightSum : count + 1;
  const factor = weighted && weight !== null ? weight : 1;
  function averageAt(score: number) {
    const next = roundPercent((score / maximum) * 100);
    const raw = (previous + next * factor) / divisor;
    return Number((roundPercent(raw) / 10).toFixed(3));
  }

  const best = averageAt(maximum);
  if (!Number.isFinite(best)) return null;
  if (best < goal) return { count, method, required: null, projected: best, best };
  if (factor === 0) return { count, method, required: 0, projected: best, best };

  // Despejar la nota en la media sin redondear evita depender de un empate
  // favorable del servidor. El objetivo está sobre 10 y las notas en porcentaje.
  const cents = ((goal * 10 * divisor - previous) / factor) * maximum;
  if (!Number.isFinite(cents)) return null;
  const required = Math.min(maximum, Math.max(0, Math.ceil(cents - 1e-9)) / 100);
  return { count, method, required, projected: averageAt(required), best };
}
