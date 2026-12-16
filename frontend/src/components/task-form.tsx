"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, CalendarClock, Check, ListChecks, Loader2, Pencil, Plus, X } from "lucide-react";

import { GradeClassificationFields, type GradeClassification } from "@/components/grade-classification-fields";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { api } from "@/lib/api";
import { localDateKey } from "@/lib/dashboard";
import { notifyGradeChange } from "@/lib/grade-events";
import { gradeNumbers } from "@/lib/grade-input";
import type { Course, Grade, Task, TaskPriority } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface TaskDialogProps {
  open: boolean;
  task: Task | null;
  courses: Course[];
  defaultExamDate?: string;
  onClose: () => void;
  onSaved: (task: Task, message: string) => void;
  onExamSaved?: (exam: Grade, message: string) => void;
}

const field =
  "inset-field block h-11 min-w-0 w-full rounded-[9px] border border-foreground/15 bg-background/80 px-3 text-base text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:opacity-50 sm:h-10 sm:text-sm";
const label = "mb-1.5 block text-[13px] font-medium text-foreground";
const EXAM_SCORE_IDS = { score: "exam-score", max_score: "exam-max", weight: "exam-weight" } as const;
const examDisplay = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
const examDisplayDate = new Intl.DateTimeFormat("es-ES", { dateStyle: "long" });

function localTime(date: Date) {
  return [date.getHours(), date.getMinutes()].map((part) => String(part).padStart(2, "0")).join(":");
}

export function TaskForm({
  task,
  courses,
  defaultExamDate,
  onClose,
  onSaved,
  onExamSaved,
}: TaskDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const examTitleField = useRef<HTMLInputElement>(null);
  const tabRefs = useRef<Record<"task" | "exam", HTMLButtonElement | null>>({
    task: null,
    exam: null,
  });
  const submitted = useRef(false);
  const canSwitchToExam = !task && Boolean(onExamSaved);
  const [entryType, setEntryType] = useState<"task" | "exam">("task");

  const originalDue = task?.due_at ? new Date(task.due_at) : null;
  const initialDay = originalDue ? localDateKey(originalDue) : "";
  const initialTime = originalDue ? localTime(originalDue) : "23:59";

  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.description ?? "");
  const [courseId, setCourseId] = useState(task?.course_id ?? "");
  const [date, setDate] = useState(initialDay);
  const [time, setTime] = useState(initialTime);
  const [minutes, setMinutes] = useState(String(task?.estimated_minutes ?? 30));
  const [priority, setPriority] = useState<TaskPriority | "">(task?.priority ?? "");

  const [examDate, setExamDate] = useState(() => defaultExamDate ?? localDateKey(new Date()));
  const [examWeight, setExamWeight] = useState("");
  const [examMaxScore, setExamMaxScore] = useState("10");
  const [examScore, setExamScore] = useState("");
  const [classification, setClassification] = useState<GradeClassification>({
    trimester: null,
    unit: "",
  });
  const [units, setUnits] = useState<string[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const presets = [
    { day: localDateKey(today), title: "Hoy" },
    { day: localDateKey(tomorrow), title: "Mañana" },
    { day: "", title: "Sin fecha" },
  ];

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    titleField.current?.focus({ preventScroll: true });
    return () => modal.close();
  }, []);

  useEffect(() => {
    setUnits([]);
    if (!canSwitchToExam || entryType !== "exam" || !courseId) return;
    let active = true;
    void api.grades(courseId).then((grades) => {
      if (!active) return;
      const names = grades.map((g) => g.unit).filter((v): v is string => !!v);
      setUnits(Array.from(new Set(names)).sort((a, b) => a.localeCompare(b, "es", { numeric: true })));
    }).catch(() => {
      // Las sugerencias son opcionales. Se puede escribir una unidad igualmente.
    });
    return () => { active = false; };
  }, [canSwitchToExam, entryType, courseId]);

  const isExamTab = canSwitchToExam && entryType === "exam";
  const examNumbers = gradeNumbers(examScore, examMaxScore, examWeight, true);
  const examDay = new Date(`${examDate}T12:00:00`);

  function switchEntryType(next: "task" | "exam", focusTab = false) {
    setError(null);
    setEntryType(next);
    if (focusTab) {
      queueMicrotask(() => tabRefs.current[next]?.focus({ preventScroll: true }));
    }
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (submitted.current) return;
    const clean = title.trim();

    if (isExamTab && onExamSaved) {
      if (!clean) {
        setError("Escribe el título del examen.");
        examTitleField.current?.focus();
        return;
      }
      if (!examDate) {
        setError("Indica la fecha del examen.");
        dialog.current?.querySelector<HTMLInputElement>("#exam-date")?.focus();
        return;
      }
      if ("error" in examNumbers) {
        setError(examNumbers.error);
        dialog.current?.querySelector<HTMLInputElement>(`#${EXAM_SCORE_IDS[examNumbers.field]}`)?.focus();
        return;
      }

      submitted.current = true;
      setSaving(true);
      setError(null);
      let saved: Grade;
      try {
        saved = await api.createGrade({
          title: clean,
          course_id: courseId || null,
          graded_at: examDate,
          notes: notes.trim() || null,
          trimester: classification.trimester,
          unit: classification.unit.trim() || null,
          ...examNumbers,
          is_exam: true,
        });
        if (!saved?.id) throw new Error("El servidor no devolvió el examen guardado.");
      } catch (cause) {
        submitted.current = false;
        setSaving(false);
        setError(cause instanceof Error ? cause.message : "No se pudo guardar el examen.");
        return;
      }
      notifyGradeChange();
      onExamSaved(saved, saved.score === null ? "Examen guardado, pendiente de nota." : "Examen guardado con nota.");
      return;
    }

    const duration = Number(minutes);
    if (!clean) {
      setError("Escribe el nombre de la tarea.");
      titleField.current?.focus();
      return;
    }
    if (!Number.isInteger(duration) || duration < 5 || duration > 2400) {
      setError("Indica una duración de entre 5 y 2400 minutos.");
      return;
    }
    // No redondear los segundos ni alterar una hora de invierno repetida si
    // solo se editaron el título o los apuntes.
    const changedDue = date !== initialDay || (date && time !== initialTime);
    let dueAt: string | null = null;
    if (date && changedDue) {
      const due = new Date(`${date}T${time}:00`);
      if (!Number.isFinite(due.getTime()) || localDateKey(due) !== date || localTime(due) !== time) {
        setError("Esa hora no existe en la fecha elegida. Revisa la entrega.");
        return;
      }
      dueAt = due.toISOString();
    }

    submitted.current = true;
    setSaving(true);
    setError(null);
    let saved: Task;
    try {
      if (task) {
        saved = await api.updateTask(task.id, {
          title: clean !== task.title ? clean : undefined,
          description: notes !== (task.description ?? "") ? notes || null : undefined,
          course_id: courseId !== (task.course_id ?? "") ? courseId || null : undefined,
          due_at: changedDue ? dueAt : undefined,
          estimated_minutes: duration !== task.estimated_minutes ? duration : undefined,
          priority: priority && priority !== task.priority ? priority : undefined,
        });
      } else {
        saved = await api.createTask({
          title: clean,
          description: notes || undefined,
          course_id: courseId || undefined,
          due_at: dueAt ?? undefined,
          estimated_minutes: duration,
          priority: priority || undefined,
        });
      }
    } catch (cause) {
      submitted.current = false;
      setSaving(false);
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la tarea. Inténtalo otra vez.");
      return;
    }
    onSaved(saved, task ? "Tarea actualizada." : "Tarea creada.");
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="task-dialog-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!submitted.current) onClose();
      }}
      className="ws-surface m-auto max-h-[calc(100dvh-24px)] w-[calc(100%-24px)] max-w-[520px] overflow-hidden rounded-[18px] p-0 text-foreground shadow-2xl backdrop:bg-slate-950/40 backdrop:backdrop-blur-sm"
    >
      <form onSubmit={handleSubmit} className="flex max-h-[calc(100dvh-26px)] flex-col">
        <header className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2.5 sm:px-6 sm:py-4">
          <span className="flex size-9 items-center justify-center rounded-[10px] bg-primary/10 text-primary">
            {task ? <Pencil size={18} /> : isExamTab ? <CalendarClock size={18} /> : <ListChecks size={20} />}
          </span>
          <h2 id="task-dialog-title" className="flex-1 text-[18px] font-semibold tracking-tight">
            {task ? "Editar tarea" : isExamTab ? "Nuevo examen" : "Nueva tarea"}
          </h2>
          <Button type="button" variant="ghost" size="icon" aria-label="Cerrar" onClick={onClose} disabled={saving}>
            <X />
          </Button>
        </header>

        <div className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          <fieldset disabled={saving} className="min-w-0 space-y-4">
            {canSwitchToExam && (
              <div
                role="tablist"
                aria-label="Tipo de elemento"
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                    event.preventDefault();
                    switchEntryType(entryType === "task" ? "exam" : "task", true);
                  }
                }}
                className="grid grid-cols-2 gap-1 rounded-[11px] bg-slate-500/[0.09] p-1 dark:bg-white/[0.08]"
              >
                <button
                  ref={(node) => { tabRefs.current.task = node; }}
                  type="button"
                  role="tab"
                  id="create-tab-task"
                  aria-selected={entryType === "task"}
                  aria-controls="create-panel-task"
                  tabIndex={entryType === "task" ? 0 : -1}
                  onClick={() => switchEntryType("task")}
                  className={cn(
                    "min-h-9 rounded-[8px] px-2 py-1 text-[13px] font-medium transition-colors focus-visible:outline-ring",
                    entryType === "task"
                      ? "bg-white text-blue-700 shadow-sm dark:bg-white/[0.12] dark:text-blue-200"
                      : "text-slate-600 hover:text-foreground dark:text-slate-300",
                  )}
                >
                  Tarea
                </button>
                <button
                  ref={(node) => { tabRefs.current.exam = node; }}
                  type="button"
                  role="tab"
                  id="create-tab-exam"
                  aria-selected={entryType === "exam"}
                  aria-controls="create-panel-exam"
                  tabIndex={entryType === "exam" ? 0 : -1}
                  onClick={() => switchEntryType("exam")}
                  className={cn(
                    "min-h-9 rounded-[8px] px-2 py-1 text-[13px] font-medium transition-colors focus-visible:outline-ring",
                    entryType === "exam"
                      ? "bg-white text-blue-700 shadow-sm dark:bg-white/[0.12] dark:text-blue-200"
                      : "text-slate-600 hover:text-foreground dark:text-slate-300",
                  )}
                >
                  Examen
                </button>
              </div>
            )}

            {isExamTab ? (
              <div
                id="create-panel-exam"
                role="tabpanel"
                aria-labelledby="create-tab-exam"
                className="min-w-0 space-y-4"
              >
                <div className="min-w-0">
                  <Label htmlFor="exam-title" className={label}>Título del examen</Label>
                  <input
                    ref={examTitleField}
                    id="exam-title"
                    className={field}
                    required
                    maxLength={300}
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="Ej. Funciones y derivadas"
                  />
                </div>
                <div className="grid min-w-0 gap-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <Label htmlFor="exam-course" className={label}>Asignatura</Label>
                    <select
                      id="exam-course"
                      className={field}
                      value={courseId}
                      onChange={(event) => setCourseId(event.target.value)}
                    >
                      <option value="">Sin asignatura</option>
                      {courses.map((course) => (
                        <option key={course.id} value={course.id}>{course.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor="exam-date" className={label}>Fecha del examen</Label>
                    <input
                      id="exam-date"
                      type="date"
                      className={cn(field, "px-1 tabular-nums sm:px-3")}
                      value={examDate}
                      required
                      aria-describedby="exam-date-caption"
                      onChange={(event) => setExamDate(event.target.value)}
                    />
                    <p id="exam-date-caption" className="mt-1 text-[12px] text-muted-foreground">
                      {Number.isFinite(examDay.getTime())
                        ? examDisplayDate.format(examDay)
                        : "Elige la fecha en el calendario."}
                    </p>
                  </div>
                </div>
                {!courseId && (
                  <p className="text-xs leading-5 text-muted-foreground">
                    Este examen se verá en el Planificador. Puedes asignarlo a una materia más adelante.{" "}
                    {!courses.length && (
                      <Link href="/academics" className="font-medium text-primary underline">
                        Crear asignatura
                      </Link>
                    )}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <div className="min-w-0">
                    <Label htmlFor="exam-score" className={label}>Nota (opcional)</Label>
                    <input
                      id="exam-score"
                      className={field}
                      inputMode="decimal"
                      value={examScore}
                      onChange={(event) => setExamScore(event.target.value)}
                      placeholder="Pendiente"
                    />
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor="exam-max" className={label}>Máximo</Label>
                    <input
                      id="exam-max"
                      className={field}
                      inputMode="decimal"
                      value={examMaxScore}
                      onChange={(event) => setExamMaxScore(event.target.value)}
                    />
                  </div>
                  <div className="col-span-2 min-w-0 sm:col-span-1">
                    <Label htmlFor="exam-weight" className={label}>Peso (%)</Label>
                    <input
                      id="exam-weight"
                      className={field}
                      inputMode="decimal"
                      value={examWeight}
                      onChange={(event) => setExamWeight(event.target.value)}
                      placeholder="Opcional"
                    />
                  </div>
                </div>
                {!("error" in examNumbers) && examNumbers.score !== null && (
                  <p className="rounded-lg bg-primary/[0.08] px-3 py-2 text-[13px]" role="status">
                    Equivale a{" "}
                    <strong className="tabular-nums">
                      {examDisplay.format(10 * (examNumbers.score / examNumbers.max_score))} sobre 10
                    </strong>
                    {" · "}
                    {examDisplay.format(100 * (examNumbers.score / examNumbers.max_score))} %
                  </p>
                )}
                <GradeClassificationFields
                  value={classification}
                  onChange={setClassification}
                  units={units}
                  disabled={saving}
                />
                <div className="min-w-0">
                  <Label htmlFor="exam-notes" className={label}>Apuntes del examen</Label>
                  <textarea
                    id="exam-notes"
                    rows={2}
                    maxLength={500}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    className={cn(field, "h-auto min-h-16 resize-y py-2 sm:h-auto")}
                    placeholder="Temario, aula o comentarios para repasar"
                  />
                </div>
              </div>
            ) : (
              <div
                id={canSwitchToExam ? "create-panel-task" : undefined}
                role={canSwitchToExam ? "tabpanel" : undefined}
                aria-labelledby={canSwitchToExam ? "create-tab-task" : undefined}
                className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2"
              >
                <div className="min-w-0 sm:col-span-2">
                  <Label htmlFor="task-title" className={label}>Nombre de la tarea</Label>
                  <input ref={titleField} id="task-title" className={field} required maxLength={500}
                    value={title} onChange={(event) => setTitle(event.target.value)}
                    placeholder="Ej. Revisar el ensayo" />
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <Label htmlFor="task-course" className={label}>Asignatura</Label>
                  <select id="task-course" className={field} value={courseId} onChange={(event) => setCourseId(event.target.value)}>
                    <option value="">Sin asignatura</option>
                    {courseId && !courses.some((course) => course.id === courseId) && (
                      <option value={courseId} disabled>Asignatura no disponible</option>
                    )}
                    {courses.map((course) => <option key={course.id} value={course.id}>{course.name}</option>)}
                  </select>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <div className="mb-2 flex flex-wrap gap-1">
                    {presets.map((preset) => (
                      <button
                        key={preset.title}
                        type="button"
                        aria-pressed={date === preset.day}
                        className={cn(
                          "min-h-10 rounded-[8px] px-2.5 text-[13px] font-medium sm:min-h-8",
                          date === preset.day ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-foreground/5",
                        )}
                        onClick={() => setDate(preset.day)}
                      >
                        {preset.title}
                      </button>
                    ))}
                  </div>
                  <div className="grid min-w-0 grid-cols-1 gap-2 min-[365px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] sm:gap-4">
                    <div className="min-w-0">
                      <Label htmlFor="task-date" className={label}>Fecha de entrega</Label>
                      <input id="task-date" type="date" min="2000-01-01" max="9999-12-31"
                        className={cn(field, "px-1 tabular-nums sm:px-3")} value={date}
                        onChange={(event) => setDate(event.target.value)} />
                    </div>
                    <div className="min-w-0">
                      <Label htmlFor="task-time" className={label}>Hora</Label>
                      <input id="task-time" type="time" className={cn(field, "px-1 tabular-nums sm:px-3")}
                        value={time} onChange={(event) => setTime(event.target.value)} disabled={!date} required={!!date} />
                    </div>
                  </div>
                  {date && time && (
                    <p className="mt-1.5 text-xs text-muted-foreground" aria-live="polite">
                      Entrega el {new Date(`${date}T12:00:00`).toLocaleDateString("es-ES", {
                        day: "numeric", month: "long", year: "numeric",
                      })} a las {time}.
                    </p>
                  )}
                </div>
                <div className="min-w-0">
                  <Label htmlFor="task-minutes" className={label}>Duración estimada</Label>
                  <div className="relative">
                    <input id="task-minutes" type="number" inputMode="numeric" min={5} max={2400} required
                      className={cn(field, "pr-14 tabular-nums")} value={minutes}
                      onChange={(event) => setMinutes(event.target.value)} />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">min</span>
                  </div>
                </div>
                <div className="min-w-0">
                  <Label htmlFor="task-priority" className={label}>Prioridad</Label>
                  <select id="task-priority" className={field}
                    value={priority} onChange={(event) => setPriority(event.target.value as TaskPriority | "")}>
                    {!task && <option value="">Automática</option>}
                    <option value="urgent">Urgente</option>
                    <option value="long_project">Proyecto largo</option>
                    <option value="short_task">Tarea corta</option>
                  </select>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <Label htmlFor="task-notes" className={label}>Notas</Label>
                  <textarea id="task-notes" className={cn(field, "h-auto min-h-16 resize-y py-2 sm:h-auto")}
                    rows={2} placeholder="Instrucciones, enlaces o ideas" value={notes}
                    onChange={(event) => setNotes(event.target.value)} />
                </div>
              </div>
            )}
          </fieldset>
        </div>

        <footer className="shrink-0 border-t border-border px-4 py-3 sm:px-6 sm:py-4">
          {error && (
            <p role="alert" className="mb-3 flex max-h-20 items-start gap-2 overflow-auto text-[13px] text-rose-700 dark:text-rose-300">
              <AlertCircle size={16} className="mt-0.5 shrink-0" />
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving || !title.trim()}>
              {saving ? <Loader2 className="animate-spin" /> : isExamTab ? <Plus /> : <Check />}
              {saving ? "Guardando…" : task ? "Guardar cambios" : isExamTab ? "Añadir examen" : "Crear tarea"}
            </Button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
