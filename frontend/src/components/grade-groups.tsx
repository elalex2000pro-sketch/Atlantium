"use client";
import { useEffect, useState } from "react";
import {
  GradeClassificationFields,
  type GradeClassification,
} from "@/components/grade-classification-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { gradeChanges, gradeNumbers } from "@/lib/grade-input";
import type { Grade, TermGradeSummary } from "@/lib/types";

function average(value: number | null | undefined) {
  return value == null ? "Sin notas" : `${(value / 10).toFixed(2)}/10`;
}
export function GradeGroups({
  grades,
  terms = [],
  onSaved,
  onEditExam,
  onDelete,
}: {
  grades: Grade[];
  terms?: TermGradeSummary[];
  onSaved: () => void;
  onEditExam: (grade: Grade) => void;
  onDelete: (id: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState<Grade | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [classification, setClassification] = useState<GradeClassification>({ trimester: null, unit: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const units = Array.from(new Set(grades.map((g) => g.unit).filter((v): v is string => !!v))).sort();
  useEffect(() => {
    // Una eliminación o reclasificación remota puede quitar el formulario del grupo visible.
    const visible = (id: string) =>
      grades.some((g) => g.id === id && (filter === "all" || filter === String(g.trimester ?? "none")));
    if (editing && !visible(editing.id)) setEditing(null);
    if (removing && !visible(removing)) setRemoving(null);
  }, [editing, filter, grades, removing]);

  async function remove(id: string) {
    if (busy || removing !== id) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(id);
      setRemoving(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo eliminar la nota.");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: React.FormEvent<HTMLFormElement>, grade: Grade) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const title = String(data.get("title")).trim();
    const numbers = gradeNumbers(
      String(data.get("score")),
      String(data.get("max")),
      String(data.get("weight")),
    );
    if (!title || "error" in numbers) {
      setError("error" in numbers ? numbers.error : "Indica el título de la evaluación.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const patch = gradeChanges(grade, {
        title,
        ...numbers,
        graded_at: String(data.get("date")) || null,
        notes: String(data.get("notes")) || null,
        trimester: classification.trimester,
        unit: classification.unit.trim() || null,
      });
      if (Object.keys(patch).length) await api.updateGrade(grade.id, patch);
      setEditing(null);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo guardar la nota.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      aria-label="Notas por trimestre y unidad"
      className="min-w-0 space-y-3 rounded-xl border border-black/[0.07] bg-white/55 p-4 text-foreground dark:border-white/[0.09] dark:bg-white/[0.025]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[13.5px] font-semibold">Notas por Trimestre y Unidad</h3>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Filtrar notas
          <select
            aria-label="Filtrar notas"
            value={filter}
            disabled={busy || Boolean(editing)}
            onChange={(e) => {
              setFilter(e.target.value);
              setRemoving(null);
              setError(null);
            }}
            className="block h-8 rounded-lg border border-black/[0.09] bg-background px-2.5 text-xs text-foreground dark:border-white/[0.12]"
          >
            <option value="all">Todos</option>
            <option value="1">1.º trimestre</option>
            <option value="2">2.º trimestre</option>
            <option value="3">3.er trimestre</option>
            <option value="none">Sin clasificar</option>
          </select>
        </label>
      </div>
      {[1, 2, 3, null]
        .filter((term) => filter === "all" || filter === String(term ?? "none"))
        .map((term) => {
          const items = grades.filter((g) => (g.trimester ?? null) === term);
          if (!items.length) return null;
          const summary = terms.find((s) => s.trimester === term);
          return (
            <section
              key={term ?? "none"}
              aria-label={term ? `Trimestre ${term}` : "Sin clasificar"}
              className="min-w-0 space-y-2.5"
            >
              <h4 className="text-[13px] font-semibold">
                {term ? `${term}.º trimestre` : "Sin clasificar"} · Media: {average(summary?.average_percent)}
              </h4>
              {Array.from(new Set(items.map((g) => g.unit ?? null)))
                .sort((a, b) => (a ?? "").localeCompare(b ?? "", "es"))
                .map((unit) => (
                  <section
                    key={unit ?? "none"}
                    aria-label={unit ? `Unidad ${unit}` : "Sin unidad"}
                    className="min-w-0 rounded-xl border border-black/[0.07] bg-white/60 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]"
                  >
                    <h5 className="break-words text-xs font-medium text-muted-foreground">
                      {unit ? `Unidad ${unit}` : "Sin unidad"} · Media:{" "}
                      {average(summary?.units.find((u) => u.unit === unit)?.average_percent)}
                    </h5>
                    {items
                      .filter((g) => (g.unit ?? null) === unit)
                      .map((grade) => (
                        <article
                          key={grade.id}
                          aria-label={grade.title}
                          className="min-w-0 space-y-1.5 border-t border-black/[0.06] py-2.5 first:mt-2 dark:border-white/[0.07]"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">
                              {grade.title} ·{" "}
                              <span className="tabular-nums">
                                {grade.score == null ? "Pendiente" : `${grade.score}/${grade.max_score}`}
                              </span>
                            </p>
                            {grade.is_exam && (
                              <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                                Examen
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                            {grade.graded_at ?? "Sin fecha"}
                            {grade.weight != null ? ` · peso ${grade.weight}` : ""}
                            {grade.notes ? ` · ${grade.notes}` : ""}
                          </p>
                          {removing === grade.id ? (
                            <div className="space-y-2 pt-1">
                              <p className="text-xs font-medium">
                                {grade.is_exam
                                  ? "¿Eliminar el examen del calendario y de las notas?"
                                  : "¿Eliminar esta evaluación?"}
                              </p>
                              <div className="flex flex-wrap gap-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={busy}
                                  onClick={() => {
                                    setRemoving(null);
                                    setError(null);
                                  }}
                                >
                                  Cancelar
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="destructive"
                                  disabled={busy}
                                  onClick={() => void remove(grade.id)}
                                >
                                  Confirmar eliminación
                                </Button>
                              </div>
                              {error && (
                                <p role="alert" className="text-xs text-destructive">
                                  {error}
                                </p>
                              )}
                            </div>
                          ) : (
                            editing?.id !== grade.id && (
                              <div className="flex flex-wrap gap-2 pt-0.5">
                                <Button
                                  aria-label={`Editar ${grade.title}`}
                                  size="sm"
                                  variant="outline"
                                  className="h-7 rounded-lg px-2.5 text-xs"
                                  disabled={busy || Boolean(editing)}
                                  onClick={() => {
                                    setRemoving(null);
                                    setError(null);
                                    if (grade.is_exam) onEditExam(grade);
                                    else {
                                      setEditing(grade);
                                      setClassification({
                                        trimester: grade.trimester ?? null,
                                        unit: grade.unit ?? "",
                                      });
                                    }
                                  }}
                                >
                                  Editar
                                </Button>
                                <Button
                                  aria-label={`Eliminar ${grade.title}`}
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 rounded-lg px-2.5 text-xs"
                                  disabled={busy || Boolean(editing)}
                                  onClick={() => {
                                    setRemoving(grade.id);
                                    setError(null);
                                  }}
                                >
                                  Eliminar
                                </Button>
                              </div>
                            )
                          )}
                          {editing?.id === grade.id && (
                            <form className="space-y-2 pt-2" onSubmit={(e) => void save(e, editing)}>
                              <label className="block text-xs">
                                Título
                                <Input
                                  name="title"
                                  defaultValue={editing.title}
                                  required
                                  maxLength={300}
                                  disabled={busy}
                                />
                              </label>
                              <div className="grid gap-2 sm:grid-cols-3">
                                <label className="text-xs">
                                  Puntuación
                                  <Input
                                    name="score"
                                    inputMode="decimal"
                                    defaultValue={editing.score ?? ""}
                                    disabled={busy}
                                  />
                                </label>
                                <label className="text-xs">
                                  Máximo
                                  <Input
                                    name="max"
                                    inputMode="decimal"
                                    defaultValue={editing.max_score}
                                    required
                                    disabled={busy}
                                  />
                                </label>
                                <label className="text-xs">
                                  Peso
                                  <Input
                                    name="weight"
                                    inputMode="decimal"
                                    defaultValue={editing.weight ?? ""}
                                    disabled={busy}
                                  />
                                </label>
                              </div>
                              <label className="block text-xs">
                                Fecha
                                <Input
                                  name="date"
                                  type="date"
                                  defaultValue={editing.graded_at ?? ""}
                                  disabled={busy}
                                />
                              </label>
                              <label className="block text-xs">
                                Observaciones
                                <textarea
                                  name="notes"
                                  rows={2}
                                  className="inset-field mt-1 block w-full rounded-lg border p-2 text-sm"
                                  defaultValue={editing.notes ?? ""}
                                  disabled={busy}
                                />
                              </label>
                              <GradeClassificationFields
                                value={classification}
                                onChange={setClassification}
                                units={units}
                                disabled={busy}
                              />
                              {error && (
                                <p role="alert" className="text-xs text-destructive">
                                  {error}
                                </p>
                              )}
                              <div className="flex flex-wrap gap-2">
                                <Button size="sm" className="rounded-lg" disabled={busy}>
                                  Guardar nota
                                </Button>
                                <Button
                                  size="sm"
                                  type="button"
                                  variant="ghost"
                                  className="rounded-lg"
                                  disabled={busy}
                                  onClick={() => setEditing(null)}
                                >
                                  Cancelar
                                </Button>
                              </div>
                            </form>
                          )}
                        </article>
                      ))}
                  </section>
                ))}
            </section>
          );
        })}
      {!grades.some((g) => filter === "all" || filter === String(g.trimester ?? "none")) && (
        <p className="text-xs text-muted-foreground">No hay notas en este grupo.</p>
      )}
    </section>
  );
}
