"use client";

import { useId, useMemo, useState } from "react";

import { Input } from "@/components/ui/input";
import { gradeTarget, targetNumber } from "@/lib/grade-target";
import type { Grade } from "@/lib/types";
import { cn } from "@/lib/utils";

const format = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 3 }).format;
const labelClass = "block min-w-0 text-xs font-medium text-foreground";
const fieldClass =
  "mt-1 h-10 w-full rounded-lg text-base tabular-nums sm:text-sm aria-[invalid=true]:border-rose-500";

export default function GradeTarget({ grades }: { grades: Grade[] }) {
  const hintId = useId();
  const pending = useMemo(
    () =>
      grades
        .filter((grade) => grade.score === null)
        .sort((a, b) => (a.graded_at ?? "9999").localeCompare(b.graded_at ?? "9999")),
    [grades],
  );
  const [choice, setChoice] = useState(pending[0]?.id ?? "");
  const [goalText, setGoal] = useState("5");
  const [maximumText, setMaximum] = useState("10");
  const [weightText, setWeight] = useState("");
  const selected = pending.find((item) => item.id === choice);
  const goal = targetNumber(goalText);
  const maximum = selected ? selected.max_score : targetNumber(maximumText);
  const weight = selected ? selected.weight : targetNumber(weightText);
  const goalError = goal === null || !Number.isFinite(goal) || goal < 0 || goal > 10;
  const maxError = maximum === null || maximum <= 0 || !Number.isSafeInteger(Math.ceil(maximum * 100));
  const weightError = weight !== null && (!Number.isFinite(weight) || weight < 0);
  const result =
    !goalError && !maxError && !weightError && (!choice || selected)
      ? gradeTarget(grades, goal, maximum, weight)
      : null;

  const prompt =
    choice && !selected
      ? "Esa evaluación ya no está pendiente. Elige otra para continuar."
      : goalError
        ? "Escribe un objetivo entre 0 y 10 con un máximo de dos decimales."
        : maxError
          ? "Escribe una puntuación máxima mayor que 0 con hasta dos decimales."
          : weightError
            ? "Indica un peso válido de 0 en adelante o déjalo en blanco."
            : "No se puede calcular la media con estos datos.";

  return (
    <div className="space-y-3 px-3.5 pb-3.5">
      <div className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-3">
          {pending.length > 0 || choice ? (
            <label className={labelClass}>
              Evaluación
              <select
                className={cn(fieldClass, "min-w-0 truncate border bg-background px-2.5")}
                value={choice}
                onChange={(event) => setChoice(event.target.value)}
              >
                {choice && !selected && (
                  <option value={choice} disabled>
                    Ya calificada o eliminada
                  </option>
                )}
                {pending.map((grade) => (
                  <option value={grade.id} key={grade.id}>
                    {grade.title}
                    {grade.graded_at ? ` · ${grade.graded_at.split("-").reverse().join("/")}` : ""}
                  </option>
                ))}
                <option value="">Simular otra evaluación</option>
              </select>
            </label>
          ) : null}
          <div
            className={cn(
              "grid min-w-0 items-end gap-3",
              selected ? "grid-cols-[minmax(0,1fr)_auto]" : "grid-cols-2 sm:grid-cols-3",
            )}
          >
            <label className={cn(labelClass, !selected && "col-span-2 sm:col-span-1")}>
              Objetivo sobre 10
              <Input
                inputMode="decimal"
                autoComplete="off"
                className={fieldClass}
                aria-invalid={goalError}
                aria-describedby={goalError ? hintId : undefined}
                value={goalText}
                onChange={(event) => setGoal(event.target.value)}
              />
            </label>
            {selected ? (
              <dl className="mb-1 space-y-0.5 text-xs leading-5 text-muted-foreground">
                <div className="flex items-baseline justify-between gap-2">
                  <dt>Máximo</dt>
                  <dd className="max-w-24 break-all font-semibold tabular-nums text-foreground">
                    {format(selected.max_score)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt>Peso</dt>
                  <dd className="max-w-24 break-all font-semibold tabular-nums text-foreground">
                    {selected.weight === null ? "Sin peso" : format(selected.weight)}
                  </dd>
                </div>
              </dl>
            ) : (
              <>
                <label className={labelClass}>
                  Puntuación máxima
                  <Input
                    inputMode="decimal"
                    autoComplete="off"
                    className={fieldClass}
                    aria-invalid={maxError}
                    aria-describedby={maxError ? hintId : undefined}
                    value={maximumText}
                    onChange={(event) => setMaximum(event.target.value)}
                  />
                </label>
                <label className={labelClass}>
                  Peso
                  <Input
                    inputMode="decimal"
                    autoComplete="off"
                    className={fieldClass}
                    aria-invalid={weightError}
                    aria-describedby={weightError ? hintId : undefined}
                    value={weightText}
                    placeholder="Sin peso"
                    onChange={(event) => setWeight(event.target.value)}
                  />
                </label>
              </>
            )}
          </div>
        </div>

        <output
          id={hintId}
          className="flex min-w-0 flex-col justify-center gap-1.5 rounded-xl border border-blue-500/15 bg-background/70 p-3.5 text-[13px] leading-5 text-foreground"
          aria-live="polite"
          aria-atomic="true"
        >
          {!result || maximum === null ? (
            <span className="text-rose-800 dark:text-rose-200">{prompt}</span>
          ) : result.method === "ignored" ? (
            <span>
              Esta nota tiene peso cero y no cambia tu media de <strong>{format(result.best)}/10</strong>.
            </span>
          ) : result.required === null ? (
            <>
              <strong>El objetivo queda fuera de alcance con esta evaluación.</strong>
              <span>
                Con la máxima puntuación llegarías a <strong>{format(result.best)}/10</strong>.
              </span>
            </>
          ) : result.required === 0 ? (
            <span>
              Incluso con un 0, alcanzarías una media de <strong>{format(result.projected)}/10</strong>.
            </span>
          ) : (
            <>
              <span className="font-medium">Nota recomendada</span>
              <strong className="break-words text-[28px] font-semibold leading-tight tracking-tight tabular-nums text-blue-800 dark:text-blue-200">
                {format(result.required)}{" "}
                <span className="text-lg font-medium text-muted-foreground">/ {format(maximum)}</span>
              </strong>
              <span
                className="block h-1.5 overflow-hidden rounded-full bg-blue-900/10 dark:bg-blue-100/15"
                aria-hidden
              >
                <span
                  className="block h-full rounded-full bg-blue-600 dark:bg-blue-400"
                  style={{ width: `${(result.required / maximum) * 100}%` }}
                />
              </span>
              <span>
                La media estimada sería <strong>{format(result.projected)}/10</strong>.
              </span>
            </>
          )}
        </output>
      </div>
      <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
        {result &&
          (result.count === 0
            ? "Sería tu primera nota. "
            : result.method === "simple"
              ? "Media simple. Falta un peso o todos son cero. "
              : "Media ponderada. ")}
        Simulación sobre toda la asignatura, sin guardar cambios. La recomendación se redondea al alza a la
        centésima.
      </p>
    </div>
  );
}
