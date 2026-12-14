"use client";

import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { ManualQuizWrite, Notebook, Quiz, QuizQuestion } from "@/lib/types";
import { cn } from "@/lib/utils";

const MAX_QUESTIONS = 50;
const fieldClass = "inset-field w-full rounded-xl border border-border bg-background/65 px-3 py-2 text-[13px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

type DraftQuestion = QuizQuestion & { key: number };

function emptyQuestion(key: number): DraftQuestion {
  return { key, question: "", options: ["", ""], answer: -1, explanation: null };
}

export function ManualQuizEditor({
  quiz,
  defaultNotebook,
  notebooks,
  onDismiss,
  onSaved,
}: {
  quiz: Quiz | null;
  defaultNotebook: string;
  notebooks: Notebook[];
  onDismiss: () => void;
  onSaved: (quiz: Quiz) => void;
}) {
  const { density } = usePreferences();
  const headingId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const saving = useRef(false);
  const nextKey = useRef(quiz?.questions.length ?? 1);
  const [title, setTitle] = useState(quiz?.title ?? "");
  const [notebookId, setNotebookId] = useState(quiz ? quiz.notebook_id ?? "" : defaultNotebook);
  const [questions, setQuestions] = useState<DraftQuestion[]>(() =>
    quiz ? quiz.questions.map((question, key) => ({ ...question, key })) : [emptyQuestion(0)],
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const body: ManualQuizWrite = {
    title,
    notebook_id: notebookId || null,
    questions: questions.map(({ question, options, answer, explanation }) => ({
      question, options, answer, explanation,
    })),
  };
  const draft = JSON.stringify(body);
  const initialDraft = useRef(draft);
  const dirty = draft !== initialDraft.current;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function dismiss() {
    if (saving.current) return;
    if (dirty && !window.confirm("¿Descartar los cambios sin guardar?")) return;
    dialog.current?.close();
    onDismiss();
  }

  function editQuestion(key: number, patch: Partial<QuizQuestion>) {
    setQuestions((current) => current.map((item) => item.key === key ? { ...item, ...patch } : item));
  }

  function moveQuestion(index: number, offset: number) {
    setQuestions((current) => {
      const next = [...current];
      const target = index + offset;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    setError("");
    if (!title.trim()) {
      setError("Introduce el título del examen.");
      return;
    }
    if (!questions.length) {
      setError("Añade al menos una pregunta.");
      return;
    }
    for (const [index, item] of questions.entries()) {
      if (!item.question.trim() || item.options.some((option) => !option.trim())) {
        setError(`Completa el enunciado y todas las opciones de la pregunta ${index + 1}.`);
        return;
      }
      if (item.answer < 0 || item.answer >= item.options.length) {
        setError(`Selecciona la respuesta correcta de la pregunta ${index + 1}.`);
        return;
      }
    }

    saving.current = true;
    setBusy(true);
    try {
      const saved = quiz ? await api.updateManualQuiz(quiz.id, body) : await api.createManualQuiz(body);
      dialog.current?.close();
      onSaved(saved);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo guardar el examen.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
      className="fixed inset-0 m-auto w-[min(94vw,44rem)] max-w-none overflow-clip rounded-3xl bg-transparent p-0 text-foreground shadow-xl backdrop:bg-black/40"
    >
      <form
        onSubmit={(event) => void save(event)}
        onChange={() => { if (error) setError(""); }}
        className="app-glass flex max-h-[88dvh] flex-col overflow-clip"
      >
        <h2 id={headingId} className="shrink-0 border-b border-border px-4 py-3 text-lg font-semibold sm:px-5">
          {quiz ? "Editar examen" : "Crear examen"}
        </h2>
        <div className="min-h-0 overflow-y-auto">
          <fieldset disabled={busy} className={cn("min-w-0 px-4 py-3 sm:px-5", density === "detailed" ? "space-y-4" : "space-y-3")}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid min-w-0 gap-1 text-[12px] font-medium">
                Título del examen
                <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={300} />
              </label>
              <label className="grid min-w-0 gap-1 text-[12px] font-medium">
                Cuaderno (opcional)
                <select value={notebookId} onChange={(event) => setNotebookId(event.target.value)} className={fieldClass}>
                  <option value="">Sin cuaderno</option>
                  {notebooks.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
                </select>
              </label>
            </div>
            {questions.map((item, index) => (
              <fieldset key={item.key} className="min-w-0 space-y-3 rounded-xl border border-border bg-foreground/[0.03] p-3">
                <legend className="px-1 text-[13px] font-semibold">Pregunta {index + 1}</legend>
                <div className="flex justify-end gap-1">
                  <Button type="button" variant="ghost" size="icon" aria-label="Subir pregunta" disabled={index === 0} onClick={() => moveQuestion(index, -1)}>
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Bajar pregunta" disabled={index === questions.length - 1} onClick={() => moveQuestion(index, 1)}>
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Eliminar pregunta" onClick={() => setQuestions((current) => current.filter((question) => question.key !== item.key))}>
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <label className="grid gap-1 text-[12px] font-medium">
                  Enunciado
                  <textarea rows={2} className={fieldClass} maxLength={2000} value={item.question} onChange={(event) => editQuestion(item.key, { question: event.target.value })} />
                </label>
                <fieldset className="min-w-0 space-y-2">
                  <legend className="mb-1 text-[12px] font-medium">Marca la respuesta correcta</legend>
                  {item.options.map((option, optionIndex) => {
                    const letter = String.fromCharCode(65 + optionIndex);
                    return (
                      <div className="flex items-center gap-2" key={optionIndex}>
                        <label className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border text-[12px] has-[:checked]:border-ring has-[:checked]:bg-ring/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40 max-md:size-11">
                          <input
                            className="sr-only"
                            type="radio"
                            name={`${headingId}-correct-${item.key}`}
                            aria-label={`Marcar opción ${letter} como correcta`}
                            checked={item.answer === optionIndex}
                            onChange={() => editQuestion(item.key, { answer: optionIndex })}
                          />
                          {letter}
                        </label>
                        <Input
                          aria-label={`Opción ${letter}`}
                          className="min-w-0"
                          value={option}
                          maxLength={500}
                          onChange={(event) => editQuestion(item.key, {
                            options: item.options.map((value, i) => i === optionIndex ? event.target.value : value),
                          })}
                        />
                        {item.options.length > 2 && (
                          <Button type="button" variant="ghost" size="icon" aria-label={`Eliminar opción ${letter}`} onClick={() => editQuestion(item.key, {
                            options: item.options.filter((_, i) => i !== optionIndex),
                            answer: item.answer === optionIndex ? -1 : item.answer - Number(item.answer > optionIndex),
                          })}>
                            <Trash2 aria-hidden />
                          </Button>
                        )}
                      </div>
                    );
                  })}
                  {item.options.length < 4 && (
                    <Button type="button" size="sm" variant="ghost" onClick={() => editQuestion(item.key, { options: [...item.options, ""] })}>
                      <Plus aria-hidden /> Añadir opción
                    </Button>
                  )}
                </fieldset>
                <label className="grid gap-1 text-[12px] font-medium">
                  Explicación (opcional)
                  <textarea rows={2} className={fieldClass} maxLength={4000} value={item.explanation ?? ""} onChange={(event) => editQuestion(item.key, { explanation: event.target.value || null })} />
                </label>
              </fieldset>
            ))}
            <Button type="button" variant="outline" disabled={questions.length >= MAX_QUESTIONS} onClick={() => {
              const item = emptyQuestion(nextKey.current++);
              setQuestions((current) => [...current, item]);
            }}>
              <Plus aria-hidden /> Añadir pregunta
            </Button>
          </fieldset>
        </div>
        <footer className="shrink-0 space-y-2 border-t border-border px-4 py-3 sm:px-5">
          {error && <p role="alert" className="break-words text-[13px] text-destructive">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={dismiss}>Cancelar</Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="motion-safe:animate-spin" aria-hidden />}
              {busy ? "Guardando…" : "Guardar examen"}
            </Button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
