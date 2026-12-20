"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, CalendarClock, Check, Loader2, Plus, Trash2, X } from "lucide-react";

import { GradeClassificationFields, type GradeClassification } from "@/components/grade-classification-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { notifyGradeChange } from "@/lib/grade-events";
import { gradeChanges, gradeNumbers } from "@/lib/grade-input";
import type { Course, Grade } from "@/lib/types";

export type ExamDialogMode = "create" | "edit" | "grade";

interface ExamDialogProps {
  open: boolean;
  mode: ExamDialogMode;
  exam: Grade | null;
  courses: Course[];
  defaultDate: string;
  onClose: () => void;
  onSaved: (exam: Grade, message: string) => void;
  onDeleted?: (id: string) => void;
}

const field = "h-11 min-w-0 rounded-[10px] text-base md:h-10 md:text-sm";
const label = "mb-1.5 block text-[13px] font-medium";
const display = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
const displayDate = new Intl.DateTimeFormat("es-ES", { dateStyle: "long" });
const scores = { score: "exam-score", max_score: "exam-max", weight: "exam-weight" };

export function ExamDialog(props: ExamDialogProps) {
  return props.open ? <ExamForm key={props.exam?.id ?? "new"} {...props} /> : null;
}

function ExamForm({ mode, exam, courses, defaultDate, onClose, onSaved, onDeleted }: ExamDialogProps) {
  const pathname = usePathname();
  // Mantener el original al abrir. Un evento en tiempo real no debe volver a
  // inicializar el formulario ni cambiar qué campos se consideran editados.
  const [original] = useState(exam);
  const [title, setTitle] = useState(exam?.title ?? "");
  const [courseId, setCourseId] = useState(exam?.course_id ?? "");
  const [date, setDate] = useState(exam?.graded_at?.slice(0, 10) ?? defaultDate);
  const [weight, setWeight] = useState(String(exam?.weight ?? ""));
  const [maxScore, setMaxScore] = useState(String(exam?.max_score ?? 10));
  const [score, setScore] = useState(String(exam?.score ?? ""));
  const [notes, setNotes] = useState(exam?.notes ?? "");
  const [classification, setClassification] = useState<GradeClassification>({
    trimester: exam?.trimester ?? null,
    unit: exam?.unit ?? "",
  });
  const [units, setUnits] = useState<string[]>([]);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    modal.querySelector<HTMLInputElement>(mode === "grade" ? "#exam-score" : "#exam-title")?.focus();
    return () => modal.close();
  }, [mode]);

  useEffect(() => {
    setUnits([]);
    if (!courseId) return;
    let active = true;
    void api.grades(courseId).then((grades) => {
      if (!active) return;
      const names = grades.map((g) => g.unit).filter((v): v is string => !!v);
      setUnits(Array.from(new Set(names)).sort((a, b) => a.localeCompare(b, "es", { numeric: true })));
    }).catch(() => {
      // Las sugerencias son opcionales. Se puede escribir una unidad igualmente.
    });
    return () => { active = false; };
  }, [courseId]);

  function handleTab(event: React.KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab") return;
    const elements = event.currentTarget.querySelectorAll<HTMLElement>(
      "a[href], button:enabled, input:enabled, select:enabled, textarea:enabled",
    );
    const first = elements[0];
    const last = elements[elements.length - 1];
    if (!first || (event.shiftKey ? first : last) === document.activeElement) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }

  function cancel() {
    if (submitting.current) return;
    if (confirmDelete) {
      setError(null);
      setConfirmDelete(false);
      return;
    }
    onClose();
  }

  const numbers = gradeNumbers(score, maxScore, weight, true);
  const day = new Date(`${date}T12:00:00`);
  const heading = mode === "create" ? "Nuevo examen" : mode === "edit" ? "Editar examen"
    : original?.score == null ? "Registrar nota" : "Corregir nota";
  const submitLabel = mode === "create" ? "Añadir examen" : mode === "grade" ? "Guardar nota" : "Guardar cambios";

  function invalid(id: string, message: string) {
    setError(message);
    dialog.current?.querySelector<HTMLInputElement>(`#${id}`)?.focus();
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting.current || confirmDelete) return;

    if (!title.trim()) return invalid("exam-title", "Escribe el título del examen.");
    if (!date) return invalid("exam-date", "Indica la fecha del examen.");
    if ("error" in numbers) return invalid(scores[numbers.field], numbers.error);
    if (mode === "grade" && numbers.score === null) {
      return invalid("exam-score", "Escribe la nota que quieres guardar.");
    }

    const values = {
      title: title.trim(),
      course_id: courseId || null,
      graded_at: date,
      notes: notes === original?.notes ? notes : notes.trim() || null,
      trimester: classification.trimester,
      unit: classification.unit.trim() || null,
      ...numbers,
    };
    const changes = original ? gradeChanges(original, values) : null;
    if (changes && Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    submitting.current = true;
    setBusy("save");
    setError(null);
    let saved: Grade;
    try {
      saved = original && changes
        ? await api.updateGrade(original.id, changes)
        : await api.createGrade({ ...values, is_exam: true });
      if (!saved?.id) throw new Error("El servidor no devolvió el examen guardado.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar el examen.");
      return;
    } finally {
      submitting.current = false;
      setBusy(null);
    }
    notifyGradeChange();
    onSaved(saved, saved.score === null ? "Examen guardado, pendiente de nota." : "Examen guardado con nota.");
  }

  async function handleDelete() {
    if (submitting.current || !original || !confirmDelete) return;
    submitting.current = true;
    setBusy("delete");
    setError(null);
    try {
      await api.deleteGrade(original.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo eliminar el examen.");
      return;
    } finally {
      submitting.current = false;
      setBusy(null);
    }
    notifyGradeChange();
    onDeleted?.(original.id);
    onClose();
  }

  return (
    <dialog
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-labelledby="exam-dialog-title"
      onKeyDown={handleTab}
      onCancel={(event) => {
        event.preventDefault();
        cancel();
      }}
      onClick={(event) => { if (event.target === event.currentTarget) cancel(); }}
      className="ws-surface m-auto max-h-[calc(100dvh-24px)] w-[calc(100%-24px)] max-w-[556px] overflow-hidden rounded-[18px] p-0 text-foreground shadow-2xl backdrop:bg-slate-950/40 backdrop:backdrop-blur-sm"
    >
      <form onSubmit={handleSubmit} className="flex max-h-[calc(100dvh-26px)] flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2.5 sm:px-6 sm:py-4">
          <span className="flex size-9 items-center justify-center rounded-[10px] bg-primary/10 text-primary">
            <CalendarClock size={18} />
          </span>
          <h2 id="exam-dialog-title" className="flex-1 text-[18px] font-semibold tracking-tight">
            {heading}
          </h2>
          <Button type="button" variant="ghost" size="icon" aria-label="Cerrar" onClick={cancel} disabled={!!busy}>
            <X />
          </Button>
        </header>

        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <fieldset disabled={!!busy || confirmDelete} className="min-w-0 space-y-4">
            <div>
              <Label htmlFor="exam-title" className={label}>Título del examen</Label>
              <Input id="exam-title" className={field} value={title} onChange={(event) => setTitle(event.target.value)}
                placeholder="Ej. Funciones y derivadas" required maxLength={300} />
            </div>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <Label htmlFor="exam-course" className={label}>Asignatura</Label>
                <select id="exam-course" value={courseId} onChange={(event) => setCourseId(event.target.value)}
                  className={`inset-field w-full border border-border bg-background px-2.5 text-foreground ${field}`}>
                  <option value="">Sin asignatura</option>
                  {courseId && !courses.some((course) => course.id === courseId) && (
                    <option value={courseId} disabled>Asignatura no disponible</option>
                  )}
                  {courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
                </select>
              </div>
              <div className="min-w-0">
                <Label htmlFor="exam-date" className={label}>Fecha del examen</Label>
                <Input id="exam-date" className={field} type="date" value={date} required aria-describedby="exam-date-caption"
                  onChange={(event) => setDate(event.target.value)} />
                <p id="exam-date-caption" className="mt-1 text-[12px] text-muted-foreground">
                  {Number.isFinite(day.getTime()) ? displayDate.format(day) : "Elige la fecha en el calendario."}
                </p>
              </div>
            </div>
            {!courseId && (
              <p className="text-xs leading-5 text-muted-foreground">
                Encontrarás este examen en Académico y en el Planificador. Puedes asignarlo a una materia más adelante.{" "}
                {!courses.length && pathname !== "/academics" && <Link href="/academics" className="font-medium text-primary underline">Crear asignatura</Link>}
              </p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div className="min-w-0">
                <Label htmlFor="exam-score" className={label}>Nota{mode !== "grade" && " (opcional)"}</Label>
                <Input id="exam-score" className={field} inputMode="decimal" value={score}
                  onChange={(event) => setScore(event.target.value)} placeholder="Pendiente" />
              </div>
              <div className="min-w-0">
                <Label htmlFor="exam-max" className={label}>Máximo</Label>
                <Input id="exam-max" className={field} inputMode="decimal" value={maxScore}
                  onChange={(event) => setMaxScore(event.target.value)} />
              </div>
              <div className="col-span-2 min-w-0 sm:col-span-1">
                <Label htmlFor="exam-weight" className={label}>Peso (%)</Label>
                <Input id="exam-weight" className={field} inputMode="decimal" value={weight}
                  onChange={(event) => setWeight(event.target.value)} placeholder="Opcional" />
              </div>
            </div>
            {!("error" in numbers) && numbers.score !== null && (
              <p className="rounded-lg bg-primary/[0.08] px-3 py-2 text-[13px]" role="status">
                Equivale a <strong className="tabular-nums">{display.format(10 * (numbers.score / numbers.max_score))} sobre 10</strong>
                {" · "}{display.format(100 * (numbers.score / numbers.max_score))} %
              </p>
            )}
            {original?.score != null && !score.trim() && mode !== "grade" && (
              <p className="text-sm text-amber-800 dark:text-amber-200">Al guardar sin nota, el examen volverá a estar pendiente.</p>
            )}
            <GradeClassificationFields value={classification} onChange={setClassification} units={units}
              disabled={!!busy || confirmDelete} />
            <div>
              <Label htmlFor="exam-notes" className={label}>Apuntes del examen</Label>
              <textarea id="exam-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)}
                className="inset-field block w-full resize-y rounded-[10px] border border-border bg-background p-3 text-base md:text-sm"
                placeholder="Temario, aula o comentarios para repasar" maxLength={Math.max(500, original?.notes?.length ?? 0)} />
            </div>
          </fieldset>
        </div>

        {error && (
          <p role="alert" className="flex max-h-[20dvh] shrink-0 gap-2 overflow-y-auto bg-rose-500/10 px-4 py-2 text-[13px] text-rose-700 dark:text-rose-200">
            <AlertCircle size={16} className="shrink-0" /> {error}
          </p>
        )}
        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-1 border-t border-border px-3 py-2 sm:px-6 sm:py-4">
          {confirmDelete ? (
            <>
              <p className="w-full text-center text-sm font-medium sm:text-right">¿Eliminar el examen y su nota?</p>
              <Button type="button" variant="ghost" onClick={cancel} disabled={!!busy}>Cancelar</Button>
              <Button type="button" variant="destructive" onClick={() => void handleDelete()} disabled={!!busy}>
                {busy === "delete" ? "Eliminando…" : "Confirmar eliminación"}
              </Button>
            </>
          ) : (
            <>
              {original && (
                <Button type="button" variant="ghost" aria-label="Eliminar examen" title="Eliminar examen"
                  className="mr-auto px-2 text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                  disabled={!!busy} onClick={() => { setError(null); setConfirmDelete(true); }}>
                  <Trash2 /><span className="hidden sm:inline">Eliminar</span>
                </Button>
              )}
              <Button type="button" variant="ghost" onClick={cancel} className="px-2" disabled={!!busy}>Cancelar</Button>
              <Button type="submit" className="px-2.5 sm:px-4 max-[359px]:[&_svg]:hidden" disabled={!!busy}>
                {busy === "save" ? <Loader2 className="animate-spin" /> : mode === "create" ? <Plus /> : <Check />}
                {busy === "save" ? "Guardando…" : submitLabel}
              </Button>
            </>
          )}
        </footer>
      </form>
    </dialog>
  );
}
