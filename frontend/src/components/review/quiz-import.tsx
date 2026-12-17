"use client";

import { useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Plus, Trash2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import type { Notebook, Quiz } from "@/lib/types";
import { cn } from "@/lib/utils";

import {
  CARD_SEPARATORS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_QUESTIONS,
  MAX_QUIZ_EXPLANATION_LENGTH,
  MAX_QUIZ_OPTION_LENGTH,
  MAX_QUIZ_QUESTION_LENGTH,
  MAX_QUIZ_TITLE_LENGTH,
  SEPARATOR_NAMES,
  normalizeQuizText,
  previewQuizImport,
  quizQuestionKey,
  toManualQuizQuestion,
  validateQuizImportRow,
  validateQuizTitle,
  type CardSeparator,
  type QuizHeaderMode,
  type QuizImportFormat,
  type QuizImportRow,
} from "./quiz-import-parser";

const PAGE_SIZE = 10;
const field =
  "inset-field w-full min-w-0 rounded-xl border border-border bg-background/65 px-3 py-2 text-[13px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";
let quizImportInProgress = false;

function isEditablePendingQuiz(quiz: Quiz): boolean {
  return quiz.source === "manual" && !quiz.completed_at;
}

function existingQuestionKeys(quiz: Quiz | null): Set<string> {
  if (!quiz) return new Set();
  return new Set(quiz.questions.map((item) => quizQuestionKey(item.question, item.options)));
}

function hasIdenticalQuiz(quizzes: Quiz[], title: string, rows: QuizImportRow[]): boolean {
  const targetTitle = normalizeQuizText(title);
  const targetKeys = rows.map((row) => quizQuestionKey(row.question, row.options)).sort();
  return quizzes.some((quiz) => {
    if (normalizeQuizText(quiz.title) !== targetTitle) return false;
    if (quiz.questions.length !== targetKeys.length) return false;
    const quizKeys = quiz.questions.map((item) => quizQuestionKey(item.question, item.options)).sort();
    return quizKeys.every((key, index) => key === targetKeys[index]);
  });
}

function inspectQuizRows(rows: QuizImportRow[], targetQuiz: Quiz | null) {
  const existing = existingQuestionKeys(targetQuiz);
  const seen = new Set<string>();
  return rows.map((row) => {
    const key = quizQuestionKey(row.question, row.options);
    const invalid = validateQuizImportRow(row);
    const duplicate = !invalid && (
      existing.has(key)
        ? "Ya existe en el examen de destino."
        : seen.has(key)
          ? "Esta pregunta se repite en el lote."
          : undefined
    );
    if (!invalid && !row.excluded) seen.add(key);
    return { ...row, invalid, duplicate };
  });
}

function titleFromFilename(filename: string): string {
  return filename
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .trim()
    .slice(0, MAX_QUIZ_TITLE_LENGTH);
}

export function QuizImport({
  defaultNotebook,
  notebooks,
  quizzes,
  detailed,
  disabled,
  refresh,
  onImported,
}: {
  defaultNotebook: string;
  notebooks: Notebook[];
  quizzes: Quiz[];
  detailed: boolean;
  disabled: boolean;
  refresh: () => Promise<Quiz[]>;
  onImported: (quiz: Quiz) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const running = useRef(false);

  const [source, setSource] = useState("");
  const [format, setFormat] = useState<QuizImportFormat>("auto");
  const [separator, setSeparator] = useState<CardSeparator | "auto">("auto");
  const [header, setHeader] = useState<QuizHeaderMode>("auto");
  const [preview, setPreview] = useState<ReturnType<typeof previewQuizImport> | null>(null);
  const [targetQuizId, setTargetQuizId] = useState("");
  const [title, setTitle] = useState("");
  const [notebook, setNotebook] = useState("");
  const [fileHintTitle, setFileHintTitle] = useState("");
  const [page, setPage] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [recovery, setRecovery] = useState<"uncertain" | string | null>(null);

  const pendingManualQuizzes = useMemo(
    () => quizzes.filter(isEditablePendingQuiz),
    [quizzes],
  );
  const targetQuiz = useMemo(
    () => (targetQuizId ? pendingManualQuizzes.find((item) => item.id === targetQuizId) ?? null : null),
    [pendingManualQuizzes, targetQuizId],
  );

  const destinationNotebook = notebook || null;
  const destinationNotebookTitle = notebooks.find((item) => item.id === notebook)?.title;
  const rows = useMemo(() => inspectQuizRows(preview?.rows ?? [], targetQuiz), [preview, targetQuiz]);
  const selected = rows.filter((row) => !row.excluded);
  const invalidCount = selected.filter((row) => row.invalid).length;
  const duplicateCount = selected.filter((row) => row.duplicate).length;
  const remainingSlots = targetQuiz
    ? Math.max(0, MAX_IMPORT_QUESTIONS - targetQuiz.questions.length)
    : MAX_IMPORT_QUESTIONS;
  const exceedsLimit = selected.length > remainingSlots;
  const titleError = targetQuizId ? undefined : validateQuizTitle(title);
  const duplicateQuiz = !targetQuizId && !titleError && selected.length > 0 && !invalidCount && !duplicateCount
    && hasIdenticalQuiz(quizzes, title, selected);
  const missingTargetQuiz = Boolean(targetQuizId && !targetQuiz);
  const pageCount = Math.ceil(rows.length / PAGE_SIZE);

  const canConfirm = selected.length > 0
    && !exceedsLimit
    && !invalidCount
    && !duplicateCount
    && !missingTargetQuiz
    && !titleError
    && !duplicateQuiz
    && (Boolean(targetQuizId) || !notebook || Boolean(destinationNotebookTitle));

  function invalidatePreview() {
    setPreview(null);
    setConfirming(false);
    setError("");
    setMessage("");
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || running.current) return;
    if (!/\.(csv|tsv|txt|json)$/i.test(file.name) || file.size > MAX_IMPORT_BYTES) {
      setError("Selecciona un archivo CSV, TSV, TXT o JSON de hasta 3 MB.");
      return;
    }

    running.current = true;
    setWorking(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      setSource(text);
      setFileHintTitle(titleFromFilename(file.name));
      if (/\.json$/i.test(file.name)) {
        setFormat("json");
      } else if (/\.csv$|\.tsv$/i.test(file.name)) {
        setFormat("csv");
      } else {
        setFormat("auto");
      }
      invalidatePreview();
    } catch {
      setError("No se pudo leer el archivo. Guárdalo con codificación UTF-8 y vuelve a seleccionarlo.");
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  function buildPreview() {
    setConfirming(false);
    setMessage("");
    setError("");
    try {
      const next = previewQuizImport(source, format, separator, header);
      setPreview(next);
      setPage(0);
      if (!title.trim()) {
        const candidate = next.suggestedTitle || fileHintTitle;
        if (candidate) setTitle(candidate);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo leer el contenido.");
    }
  }

  function editRow(line: number, patch: Partial<QuizImportRow>) {
    setConfirming(false);
    setError("");
    setPreview((current) => current && {
      ...current,
      rows: current.rows.map((row) => (row.line === line ? { ...row, ...patch } : row)),
    });
  }

  function excludeFlaggedRows() {
    setConfirming(false);
    setError("");
    const flagged = new Set(
      rows.filter((row) => !row.excluded && (row.invalid || row.duplicate)).map((row) => row.line),
    );
    if (!flagged.size) return;
    setPreview((current) => current && {
      ...current,
      rows: current.rows.map((row) => (flagged.has(row.line) ? { ...row, excluded: true } : row)),
    });
  }

  function complete(summaryMessage: string) {
    setPreview(null);
    setSource("");
    setTitle("");
    setFileHintTitle("");
    setTargetQuizId("");
    setMessage(summaryMessage);
  }

  async function saveBatch() {
    let latestQuizzes: Quiz[];
    try {
      latestQuizzes = await refresh();
    } catch {
      setError("No se pudieron comprobar los exámenes actuales. Vuelve a confirmar cuando haya conexión.");
      return;
    }

    const batchQuestions = selected.map(toManualQuizQuestion);

    let savedQuiz: Quiz;
    let successText: string;

    if (targetQuizId) {
      const freshTarget = latestQuizzes.find((item) => item.id === targetQuizId);
      if (!freshTarget) {
        setError("El examen de destino ya no existe. Elige otro destino.");
        return;
      }
      if (!isEditablePendingQuiz(freshTarget)) {
        setError("El examen de destino ya se completó y no se puede modificar para conservar su progreso.");
        return;
      }
      if (freshTarget.questions.length + batchQuestions.length > MAX_IMPORT_QUESTIONS) {
        setError(`El examen superaría el máximo de ${MAX_IMPORT_QUESTIONS} preguntas. Excluye alguna pregunta.`);
        return;
      }
      const existingKeys = existingQuestionKeys(freshTarget);
      if (batchQuestions.some((item) => existingKeys.has(quizQuestionKey(item.question, item.options)))) {
        setError("Hay preguntas repetidas en el examen actualizado. Revisa las preguntas marcadas.");
        return;
      }

      try {
        savedQuiz = await api.updateManualQuiz(freshTarget.id, {
          title: freshTarget.title,
          notebook_id: freshTarget.notebook_id,
          questions: [...freshTarget.questions, ...batchQuestions],
        });
        successText = batchQuestions.length === 1
          ? `Se ha añadido 1 pregunta a «${savedQuiz.title}».`
          : `Se han añadido ${batchQuestions.length} preguntas a «${savedQuiz.title}».`;
      } catch (reason) {
        handleSaveError(reason);
        return;
      }
    } else {
      const trimmedTitle = title.trim();
      if (hasIdenticalQuiz(latestQuizzes, trimmedTitle, selected)) {
        setError("Ya existe un examen idéntico con ese título y las mismas preguntas.");
        return;
      }

      try {
        savedQuiz = await api.createManualQuiz({
          title: trimmedTitle,
          notebook_id: destinationNotebook,
          questions: batchQuestions,
        });
        successText = batchQuestions.length === 1
          ? `Se ha creado el examen «${savedQuiz.title}» con 1 pregunta.`
          : `Se ha creado el examen «${savedQuiz.title}» con ${batchQuestions.length} preguntas.`;
      } catch (reason) {
        handleSaveError(reason);
        return;
      }
    }

    onImported(savedQuiz);

    try {
      await refresh();
      complete(successText);
    } catch {
      setRecovery(successText);
      setError("El examen se guardó. Actualiza los exámenes para ver el resultado.");
    }
  }

  function handleSaveError(reason: unknown) {
    if (reason instanceof ApiError && [400, 401, 403, 404, 409, 413, 415, 422, 429].includes(reason.status)) {
      const detail = reason.status === 401
        ? "La sesión ha caducado."
        : reason.status === 413
          ? "El lote es demasiado grande."
          : reason.message;
      setError(`No se pudo importar el examen. ${detail}`);
    } else {
      setRecovery("uncertain");
      setError("Se perdió la confirmación del servidor. Actualiza los exámenes antes de volver a importar.");
    }
  }

  async function confirmImport() {
    if (!confirming || !canConfirm || recovery !== null || running.current) return;
    setConfirming(false);
    if (quizImportInProgress) {
      setError("Ya hay una importación de examen en curso.");
      return;
    }
    quizImportInProgress = true;
    running.current = true;
    setWorking(true);
    setError("");
    try {
      if (navigator.locks) {
        await navigator.locks.request("atlantium:quiz-import", { ifAvailable: true }, async (lock) => {
          if (lock) await saveBatch();
          else setError("Ya hay una importación de examen en curso en otra pestaña.");
        });
      } else {
        await saveBatch();
      }
    } catch {
      setError("No se pudo iniciar la importación. Vuelve a confirmar para continuar.");
    } finally {
      quizImportInProgress = false;
      running.current = false;
      setWorking(false);
    }
  }

  async function recover() {
    if (running.current || recovery === null) return;
    running.current = true;
    setWorking(true);
    try {
      await refresh();
      const pendingMessage = recovery;
      setRecovery(null);
      setError("");
      if (pendingMessage !== "uncertain") complete(pendingMessage);
      else setMessage("Exámenes actualizados. Revisa si ya aparece el examen o preguntas duplicadas antes de confirmar otro envío.");
    } catch {
      setError("No se pudieron actualizar los exámenes. Comprueba la conexión y vuelve a intentarlo.");
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  function close() {
    if (running.current) return;
    setConfirming(false);
    dialog.current?.close();
  }

  const formatSummary = preview
    ? preview.format === "json"
      ? "JSON"
      : preview.format === "text"
        ? "Texto estructurado"
        : `${preview.separator ? SEPARATOR_NAMES[preview.separator] : "CSV"}${preview.headerLine !== undefined ? ` · Cabecera en la fila ${preview.headerLine}` : ""}`
    : "";

  return (
    <>
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => {
          if (!source && !preview && recovery === null) setNotebook(defaultNotebook);
          dialog.current?.showModal();
        }}
      >
        <Upload className="h-4 w-4" aria-hidden /> Importar preguntas
      </Button>

      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onCancel={(event) => {
          event.preventDefault();
          close();
        }}
        className="fixed inset-0 m-auto w-[min(94vw,48rem)] max-w-none overflow-clip rounded-3xl bg-transparent p-0 text-foreground shadow-xl backdrop:bg-black/40"
      >
        <div className="app-glass flex max-h-[88dvh] flex-col overflow-clip">
          <h2 id={headingId} className="shrink-0 border-b border-border px-4 py-3 text-lg font-semibold sm:px-5">
            Importar preguntas de examen
          </h2>

          <div className={cn("min-h-0 overflow-y-auto px-4 py-3 sm:px-5", detailed ? "space-y-4" : "space-y-3")}>
            <fieldset disabled={working || recovery !== null} className="min-w-0 space-y-3">
              {preview ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-muted-foreground">{formatSummary}</p>
                    <Button type="button" variant="ghost" size="sm" onClick={invalidatePreview}>
                      Cambiar origen o formato
                    </Button>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-sm">
                      <span>Destino</span>
                      <select
                        className={field}
                        value={targetQuizId}
                        onChange={(event) => {
                          setTargetQuizId(event.target.value);
                          setConfirming(false);
                          setError("");
                        }}
                      >
                        <option value="">Crear examen nuevo</option>
                        {pendingManualQuizzes.map((quiz) => (
                          <option key={quiz.id} value={quiz.id}>
                            Añadir a «{quiz.title}» ({quiz.questions.length}/{MAX_IMPORT_QUESTIONS})
                          </option>
                        ))}
                      </select>
                    </label>

                    {!targetQuizId && (
                      <label className="block space-y-1 text-sm">
                        <span>Cuaderno (opcional)</span>
                        <select
                          className={field}
                          value={notebook}
                          onChange={(event) => {
                            setNotebook(event.target.value);
                            setConfirming(false);
                            setError("");
                          }}
                        >
                          <option value="">Sin cuaderno</option>
                          {notebooks.map(({ id, title: nbTitle }) => (
                            <option key={id} value={id}>{nbTitle}</option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>

                  {!targetQuizId ? (
                    <label className="block space-y-1 text-sm">
                      <span>Título del examen</span>
                      <Input
                        value={title}
                        maxLength={MAX_QUIZ_TITLE_LENGTH}
                        placeholder="Ej. Tema 4 · Biología celular"
                        onChange={(event) => {
                          setTitle(event.target.value);
                          setConfirming(false);
                          setError("");
                        }}
                      />
                    </label>
                  ) : targetQuiz ? (
                    <p className="text-xs text-muted-foreground">
                      Las {targetQuiz.questions.length} preguntas existentes se conservarán sin cambios. Puedes añadir hasta {remainingSlots} más.
                    </p>
                  ) : null}

                  {missingTargetQuiz && (
                    <p role="alert" className="text-sm text-destructive">
                      El examen seleccionado ya no está disponible para editar. Elige otro destino.
                    </p>
                  )}
                  {!targetQuizId && notebook && !destinationNotebookTitle && (
                    <p role="alert" className="text-sm text-destructive">Selecciona un cuaderno disponible.</p>
                  )}
                  {titleError && <p role="alert" className="text-sm text-destructive">{titleError}</p>}
                  {duplicateQuiz && (
                    <p role="alert" className="text-sm text-destructive">
                      Ya existe un examen idéntico con ese título y las mismas preguntas.
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p role="status" className="text-sm text-muted-foreground">
                      {selected.length} de {rows.length} {rows.length === 1 ? "pregunta seleccionada" : "preguntas seleccionadas"}
                      {invalidCount > 0 && ` · ${invalidCount} con errores`}
                      {duplicateCount > 0 && ` · ${duplicateCount} duplicadas`}
                    </p>
                    {(invalidCount > 0 || duplicateCount > 0) && (
                      <Button type="button" variant="ghost" size="sm" onClick={excludeFlaggedRows}>
                        Excluir con errores o duplicadas
                      </Button>
                    )}
                  </div>

                  {exceedsLimit && (
                    <p role="alert" className="text-sm text-destructive">
                      {targetQuiz
                        ? `Solo caben ${remainingSlots} preguntas más en este examen (máximo ${MAX_IMPORT_QUESTIONS}). Excluye preguntas para continuar.`
                        : `El máximo es de ${MAX_IMPORT_QUESTIONS} preguntas por examen. Excluye preguntas para continuar.`}
                    </p>
                  )}

                  <ol className={detailed ? "space-y-3" : "space-y-2"} aria-label="Vista previa de preguntas">
                    {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row) => (
                      <li key={row.line} className="min-w-0 space-y-2.5 rounded-xl border border-border bg-foreground/[0.025] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                          <span className="font-medium">Pregunta (origen {row.line})</span>
                          <label className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              className="h-4 w-4 accent-primary"
                              checked={!row.excluded}
                              aria-label={`Incluir pregunta ${row.line}`}
                              onChange={(event) => editRow(row.line, { excluded: !event.target.checked })}
                            />
                            Incluir
                          </label>
                        </div>

                        {(row.invalid || row.duplicate) && (
                          <p className="text-sm text-destructive">{row.invalid ?? row.duplicate}</p>
                        )}

                        <label className="block min-w-0 space-y-1 text-xs text-muted-foreground">
                          <span>Enunciado</span>
                          <textarea
                            className={`${field} min-h-14`}
                            rows={2}
                            maxLength={MAX_QUIZ_QUESTION_LENGTH}
                            value={row.question}
                            disabled={row.excluded}
                            aria-label={`Enunciado de la pregunta ${row.line}`}
                            onChange={(event) =>
                              editRow(row.line, { question: event.target.value, formatError: undefined })
                            }
                          />
                        </label>

                        <div className="space-y-1.5">
                          <span className="block text-xs text-muted-foreground">Opciones (marca la correcta)</span>
                          {row.options.map((option, optionIndex) => {
                            const letter = String.fromCharCode(65 + optionIndex);
                            return (
                              <div key={optionIndex} className="flex items-center gap-2">
                                <label className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border text-[12px] has-[:checked]:border-ring has-[:checked]:bg-ring/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/40">
                                  <input
                                    className="sr-only"
                                    type="radio"
                                    name={`${headingId}-correct-${row.line}`}
                                    aria-label={`Marcar opción ${letter} como correcta en pregunta ${row.line}`}
                                    checked={row.answer === optionIndex}
                                    disabled={row.excluded}
                                    onChange={() => editRow(row.line, { answer: optionIndex, formatError: undefined })}
                                  />
                                  {letter}
                                </label>
                                <Input
                                  aria-label={`Opción ${letter} de la pregunta ${row.line}`}
                                  className="min-w-0"
                                  value={option}
                                  maxLength={MAX_QUIZ_OPTION_LENGTH}
                                  disabled={row.excluded}
                                  onChange={(event) =>
                                    editRow(row.line, {
                                      options: row.options.map((val, i) => (i === optionIndex ? event.target.value : val)),
                                      formatError: undefined,
                                    })
                                  }
                                />
                                {row.options.length > 2 && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    disabled={row.excluded}
                                    aria-label={`Eliminar opción ${letter} de la pregunta ${row.line}`}
                                    onClick={() =>
                                      editRow(row.line, {
                                        options: row.options.filter((_, i) => i !== optionIndex),
                                        answer:
                                          row.answer === optionIndex
                                            ? -1
                                            : row.answer - Number(row.answer > optionIndex),
                                        formatError: undefined,
                                      })
                                    }
                                  >
                                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                  </Button>
                                )}
                              </div>
                            );
                          })}
                          {row.options.length < 4 && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={row.excluded}
                              onClick={() =>
                                editRow(row.line, { options: [...row.options, ""], formatError: undefined })
                              }
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden /> Añadir opción
                            </Button>
                          )}
                        </div>

                        <label className="block min-w-0 space-y-1 text-xs text-muted-foreground">
                          <span>Explicación (opcional)</span>
                          <textarea
                            className={`${field} min-h-12`}
                            rows={1}
                            maxLength={MAX_QUIZ_EXPLANATION_LENGTH}
                            value={row.explanation}
                            disabled={row.excluded}
                            aria-label={`Explicación de la pregunta ${row.line}`}
                            onChange={(event) =>
                              editRow(row.line, { explanation: event.target.value, formatError: undefined })
                            }
                          />
                        </label>
                      </li>
                    ))}
                  </ol>

                  {pageCount > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <Button type="button" variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
                        Anterior
                      </Button>
                      <span role="status">Página {page + 1} de {pageCount}</span>
                      <Button type="button" variant="outline" size="sm" disabled={page + 1 === pageCount} onClick={() => setPage(page + 1)}>
                        Siguiente
                      </Button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <label className="block space-y-1 text-sm">
                    <span>Archivo CSV, TSV, TXT o JSON (UTF-8, hasta 3 MB)</span>
                    <input
                      type="file"
                      accept=".csv,.tsv,.txt,.json"
                      className={field}
                      onChange={(event) => void readFile(event)}
                    />
                  </label>

                  <label className="block space-y-1 text-sm">
                    <span>Texto, CSV o JSON de las preguntas</span>
                    <textarea
                      className={field}
                      rows={6}
                      value={source}
                      placeholder={
                        "1. ¿Cuál es la capital de Francia?\nA) Madrid\n*B) París\nC) Roma\nExplicación: París es la capital de Francia.\n\nTambién admite CSV (Pregunta;A;B;C;D;Correcta;Explicación) o JSON."
                      }
                      onChange={(event) => {
                        setSource(event.target.value);
                        setError("");
                        setMessage("");
                      }}
                    />
                  </label>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="space-y-1 text-sm">
                      <span>Formato</span>
                      <select
                        className={field}
                        value={format}
                        onChange={(event) => setFormat(event.target.value as QuizImportFormat)}
                      >
                        <option value="auto">Detectar automáticamente</option>
                        <option value="text">Texto estructurado</option>
                        <option value="csv">CSV / TSV</option>
                        <option value="json">JSON</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span>Separador CSV</span>
                      <select
                        className={field}
                        disabled={format === "json" || format === "text"}
                        value={separator}
                        onChange={(event) => setSeparator(event.target.value as typeof separator)}
                      >
                        <option value="auto">Detectar automáticamente</option>
                        {CARD_SEPARATORS.map((item) => (
                          <option key={item} value={item}>{SEPARATOR_NAMES[item]}</option>
                        ))}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span>Cabecera CSV</span>
                      <select
                        className={field}
                        disabled={format === "json" || format === "text"}
                        value={header}
                        onChange={(event) => setHeader(event.target.value as QuizHeaderMode)}
                      >
                        <option value="auto">Detectar automáticamente</option>
                        <option value="yes">La primera fila es cabecera</option>
                        <option value="no">Sin cabecera</option>
                      </select>
                    </label>
                  </div>
                </>
              )}
            </fieldset>
          </div>

          <footer className="shrink-0 space-y-2 border-t border-border px-4 py-3 sm:px-5">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {message && <p role="status" className="text-sm">{message}</p>}
            {working && <p role="status" className="text-sm text-muted-foreground">Procesando…</p>}
            {confirming && (
              <p role="status" className="break-words text-sm">
                {targetQuiz
                  ? `¿Añadir ${selected.length} ${selected.length === 1 ? "pregunta" : "preguntas"} a «${targetQuiz.title}»? Las ${targetQuiz.questions.length} preguntas existentes no se modificarán.`
                  : `¿Guardar el examen «${title.trim()}» con ${selected.length} ${selected.length === 1 ? "pregunta" : "preguntas"} en «${destinationNotebookTitle ?? "Sin cuaderno"}»?`}
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" disabled={working} onClick={close}>Cerrar</Button>
              {recovery !== null ? (
                <Button type="button" disabled={working} onClick={() => void recover()}>Actualizar exámenes</Button>
              ) : !preview ? (
                <Button type="button" disabled={working || !source} onClick={buildPreview}>Ver vista previa</Button>
              ) : confirming ? (
                <Button type="button" disabled={working || !canConfirm} onClick={() => void confirmImport()}>
                  Confirmar importación
                </Button>
              ) : (
                <Button type="button" disabled={working || !canConfirm} onClick={() => setConfirming(true)}>
                  Revisar importación
                </Button>
              )}
            </div>
          </footer>
        </div>
      </dialog>
    </>
  );
}
