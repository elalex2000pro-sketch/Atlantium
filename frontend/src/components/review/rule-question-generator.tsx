"use client";

import { useEffect, useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import { RefreshCw, SlidersHorizontal, Sparkles, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import {
  extractFactsFromNotes,
  factsFromFlashcards,
  generateRuleBasedFlashcards,
  generateRuleBasedQuestions,
  type ExtractedRuleType,
  type GeneratedRuleFlashcard,
  type GeneratedRuleQuestion,
  type RuleQuestionType,
} from "@/lib/rule-question-generator";
import type { StudyGameDifficulty } from "@/lib/study-game-rounds";
import type { Flashcard, Notebook, Quiz } from "@/lib/types";
import { cn } from "@/lib/utils";
import { importCardKey, MAX_IMPORT_BYTES, validateImportRow } from "./flashcard-import-parser";
import { validateQuizImportRow, validateQuizTitle } from "./quiz-import-parser";

type SourceKind = "notebook" | "deck" | "text";
type TargetKind = "quiz" | "flashcards";

const fieldClass =
  "inset-field w-full min-w-0 rounded-xl border border-border bg-background/65 px-3 py-2 text-[13px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

const RULE_LABELS: Record<ExtractedRuleType, string> = {
  definition_pair: "definiciones",
  heading_list: "apartados con lista",
  natural_definition: "oraciones descriptivas",
  date_event: "fechas",
  qa_pair: "preguntas P/R",
  cloze_sentence: "huecos de frase",
};

const QUESTION_TYPE_OPTIONS: Array<{ id: RuleQuestionType; label: string }> = [
  { id: "multiple_choice", label: "Opción múltiple" },
  { id: "reverse_choice", label: "Concepto inverso" },
  { id: "true_false", label: "Verdadero o falso" },
  { id: "cloze_choice", label: "Completar hueco" },
];

export function RuleQuestionGenerator({
  mode = "quiz",
  notebooks,
  cards,
  defaultNotebook,
  detailed = true,
  disabled = false,
  buttonLabel,
  buttonVariant = "outline",
  onQuizCreated,
  onFlashcardsCreated,
}: {
  mode?: TargetKind;
  notebooks: Notebook[];
  cards: Flashcard[];
  defaultNotebook: string;
  detailed?: boolean;
  disabled?: boolean;
  buttonLabel?: string;
  buttonVariant?: "default" | "outline" | "secondary" | "ghost";
  onQuizCreated?: (quiz: Quiz) => void;
  onFlashcardsCreated?: () => Promise<void> | void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const saving = useRef(false);

  const [target, setTarget] = useState<TargetKind>(mode);
  const [sourceKind, setSourceKind] = useState<SourceKind>(() => {
    const nb = notebooks.find((item) => item.id === defaultNotebook);
    if (nb?.content?.trim()) return "notebook";
    if (mode === "quiz" && cards.length >= 2) return "deck";
    return "notebook";
  });
  const [selectedNotebook, setSelectedNotebook] = useState(defaultNotebook || notebooks[0]?.id || "");
  const [selectedDeck, setSelectedDeck] = useState<string>(defaultNotebook || "all");
  const [customText, setCustomText] = useState("");
  const [questionTypes, setQuestionTypes] = useState<RuleQuestionType[]>([
    "multiple_choice",
    "true_false",
    "cloze_choice",
  ]);
  const [difficulty, setDifficulty] = useState<StudyGameDifficulty>("normal");
  const [maxCount, setMaxCount] = useState(10);
  const [title, setTitle] = useState("");
  const [destinationNotebook, setDestinationNotebook] = useState(defaultNotebook);
  const [generatedQuestions, setGeneratedQuestions] = useState<GeneratedRuleQuestion[]>([]);
  const [generatedCards, setGeneratedCards] = useState<GeneratedRuleFlashcard[]>([]);
  const [ruleCounts, setRuleCounts] = useState<Record<ExtractedRuleType, number> | null>(null);
  const [hasGenerated, setHasGenerated] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!isOpen) return;
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, [isOpen]);

  useEffect(() => {
    if (!selectedNotebook && notebooks[0]?.id) {
      setSelectedNotebook(notebooks[0].id);
    }
  }, [notebooks, selectedNotebook]);

  const deckOptions = useMemo(
    () => [
      { id: "all", name: "Todas las tarjetas" },
      ...notebooks.map(({ id, title: nbTitle }) => ({ id, name: nbTitle })),
      ...(cards.some((card) => !card.notebook_id) ? [{ id: "none", name: "Sin cuaderno" }] : []),
    ],
    [cards, notebooks],
  );

  const activeDeckCards = useMemo(() => {
    if (selectedDeck === "all") return cards;
    if (selectedDeck === "none") return cards.filter((card) => !card.notebook_id);
    return cards.filter((card) => card.notebook_id === selectedDeck);
  }, [cards, selectedDeck]);

  const activeNotebookObj = notebooks.find((item) => item.id === selectedNotebook);

  const existingDeckKeys = useMemo(() => {
    const dest = destinationNotebook || null;
    return new Set(
      cards
        .filter((card) => card.notebook_id === dest)
        .map((card) => importCardKey(card.front, card.back)),
    );
  }, [cards, destinationNotebook]);

  const includedQuestions = useMemo(
    () => generatedQuestions.filter((item) => item.included),
    [generatedQuestions],
  );

  const questionErrors = useMemo(
    () =>
      includedQuestions.map((item) =>
        validateQuizImportRow({
          line: 1,
          question: item.question,
          options: item.options,
          answer: item.answer,
          explanation: item.explanation ?? "",
          excluded: false,
        }),
      ),
    [includedQuestions],
  );

  const includedCards = useMemo(
    () => generatedCards.filter((item) => item.included),
    [generatedCards],
  );

  function openDialog() {
    const initialNb = defaultNotebook || notebooks[0]?.id || "";
    const nb = notebooks.find((item) => item.id === initialNb);
    setTarget(mode);
    setSelectedNotebook(initialNb);
    setDestinationNotebook(defaultNotebook);
    setSelectedDeck(defaultNotebook && cards.some((c) => c.notebook_id === defaultNotebook) ? defaultNotebook : "all");
    setSourceKind(nb?.content?.trim() ? "notebook" : mode === "quiz" && cards.length >= 2 ? "deck" : "text");
    setGeneratedQuestions([]);
    setGeneratedCards([]);
    setRuleCounts(null);
    setHasGenerated(false);
    setError("");
    setMessage("");
    setTitle(nb ? `Práctica: ${nb.title}`.slice(0, 300) : "Examen por reglas");
    setIsOpen(true);
  }

  function closeDialog() {
    if (saving.current) return;
    setIsOpen(false);
  }

  async function loadTextFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!/\.(txt|md|csv)$/i.test(file.name) || file.size > MAX_IMPORT_BYTES) {
      setError("Selecciona un archivo TXT, MD o CSV de hasta 3 MB.");
      return;
    }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      setCustomText(text);
      setError("");
      setHasGenerated(false);
    } catch {
      setError("No se pudo leer el archivo como UTF-8.");
    }
  }

  function toggleQuestionType(id: RuleQuestionType) {
    setQuestionTypes((current) => {
      if (current.includes(id)) {
        return current.length > 1 ? current.filter((item) => item !== id) : current;
      }
      return [...current, id];
    });
  }

  function runRuleGeneration() {
    setError("");
    setMessage("");

    if (target === "flashcards") {
      const rawText = sourceKind === "notebook" ? (activeNotebookObj?.content ?? "") : customText;
      if (!rawText.trim()) {
        setError(
          sourceKind === "notebook"
            ? "Este cuaderno no tiene apuntes guardados. Escribe notas o usa «Texto libre»."
            : "Pega apuntes o carga un archivo de texto antes de extraer tarjetas.",
        );
        return;
      }
      const result = generateRuleBasedFlashcards(rawText, maxCount);
      if (result.cards.length === 0) {
        setError(
          "No se detectaron conceptos o definiciones claros. Usa líneas «Concepto: definición», listas con encabezado u oraciones descriptivas.",
        );
        setGeneratedCards([]);
        setRuleCounts(null);
        setHasGenerated(true);
        return;
      }
      setGeneratedCards(result.cards);
      setRuleCounts(result.byRule);
      setHasGenerated(true);
      return;
    }

    const facts =
      sourceKind === "deck"
        ? factsFromFlashcards(activeDeckCards)
        : extractFactsFromNotes(sourceKind === "notebook" ? (activeNotebookObj?.content ?? "") : customText);

    if (facts.length === 0) {
      setError(
        sourceKind === "deck"
          ? "No hay tarjetas disponibles en el mazo seleccionado."
          : sourceKind === "notebook"
            ? "Este cuaderno no tiene apuntes suficientes para extraer reglas. Prueba con «Tarjetas del mazo» o «Texto libre»."
            : "No se detectaron conceptos o definiciones claros en el texto.",
      );
      setGeneratedQuestions([]);
      setRuleCounts(null);
      setHasGenerated(true);
      return;
    }

    const { questions, summary } = generateRuleBasedQuestions({
      facts,
      types: questionTypes,
      difficulty,
      maxQuestions: maxCount,
    });

    if (questions.length === 0) {
      setError(
        "Se detectaron datos pero faltan al menos dos respuestas distintas para crear preguntas de elección o verdadero/falso.",
      );
      setGeneratedQuestions([]);
      setRuleCounts(summary.byRule);
      setHasGenerated(true);
      return;
    }

    if (!title.trim()) {
      const fallbackTitle =
        sourceKind === "notebook" && activeNotebookObj
          ? `Práctica: ${activeNotebookObj.title}`
          : sourceKind === "deck"
            ? `Repaso: ${deckOptions.find((d) => d.id === selectedDeck)?.name ?? "Mazo"}`
            : "Examen por reglas";
      setTitle(fallbackTitle.slice(0, 300));
    }

    setGeneratedQuestions(questions);
    setRuleCounts(summary.byRule);
    setHasGenerated(true);
  }

  async function saveResult() {
    if (saving.current) return;
    setError("");
    setMessage("");

    if (target === "flashcards") {
      if (includedCards.length === 0) {
        setError("Selecciona al menos una tarjeta para guardar.");
        return;
      }
      const uniqueBatch = includedCards.filter(
        (card) => !existingDeckKeys.has(importCardKey(card.front, card.back)),
      );
      if (uniqueBatch.length === 0) {
        setError("Todas las tarjetas seleccionadas ya existen en el mazo de destino.");
        return;
      }
      for (const card of uniqueBatch) {
        const invalid = validateImportRow({
          line: 1,
          front: card.front,
          back: card.back,
          excluded: false,
        });
        if (invalid) {
          setError(invalid);
          return;
        }
      }

      saving.current = true;
      setBusy(true);
      try {
        const dest = destinationNotebook || null;
        const result = await api.importFlashcards(
          uniqueBatch.map((card) => ({
            front: card.front.trim(),
            back: card.back.trim(),
            notebook_id: dest,
          })),
        );
        await onFlashcardsCreated?.();
        setMessage(
          result.created === 1
            ? "Se ha guardado 1 tarjeta generada por reglas."
            : `Se han guardado ${result.created} tarjetas generadas por reglas.`,
        );
        setGeneratedCards([]);
        setHasGenerated(false);
      } catch (reason) {
        setError(reason instanceof ApiError || reason instanceof Error ? reason.message : "No se pudieron guardar las tarjetas.");
      } finally {
        saving.current = false;
        setBusy(false);
      }
      return;
    }

    const titleErr = validateQuizTitle(title);
    if (titleErr) {
      setError(titleErr);
      return;
    }
    if (includedQuestions.length === 0) {
      setError("Incluye al menos una pregunta antes de guardar el examen.");
      return;
    }
    const firstErr = questionErrors.find(Boolean);
    if (firstErr) {
      setError(firstErr);
      return;
    }

    saving.current = true;
    setBusy(true);
    try {
      const saved = await api.createManualQuiz({
        title: title.trim(),
        notebook_id: destinationNotebook || null,
        questions: includedQuestions.map((item) => ({
          question: item.question.trim(),
          options: item.options.map((opt) => opt.trim()),
          answer: item.answer,
          explanation: item.explanation?.trim() || null,
        })),
      });
      setIsOpen(false);
      onQuizCreated?.(saved);
    } catch (reason) {
      setError(reason instanceof ApiError || reason instanceof Error ? reason.message : "No se pudo guardar el examen.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const appliedRulesText = useMemo(() => {
    if (!ruleCounts) return "";
    return (Object.entries(ruleCounts) as Array<[ExtractedRuleType, number]>)
      .filter(([, count]) => count > 0)
      .map(([rule, count]) => `${count} ${RULE_LABELS[rule]}`)
      .join(" · ");
  }, [ruleCounts]);

  return (
    <>
      <Button type="button" size="sm" variant={buttonVariant} onClick={openDialog} disabled={disabled} className="h-8 rounded-[7px] text-[12px]">
        <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
        {buttonLabel ?? (mode === "flashcards" ? "Extraer desde notas" : "Rápido desde notas")}
      </Button>

      {isOpen && (
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onCancel={(event) => {
          event.preventDefault();
          closeDialog();
        }}
        className="fixed inset-0 m-auto w-[min(94vw,52rem)] max-w-none overflow-clip rounded-3xl bg-transparent p-0 text-foreground shadow-xl backdrop:bg-black/40"
      >
        <div className="app-glass flex max-h-[90dvh] flex-col overflow-clip">
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-5">
            <div>
              <h2 id={headingId} className="text-base font-semibold sm:text-lg">
                Generador por reglas sin IA
              </h2>
              {detailed && (
                <p className="text-[12px] text-muted-foreground">
                  Extrae preguntas y tarjetas de forma determinista en tu dispositivo.
                </p>
              )}
            </div>
            <div className="flex items-center gap-1 rounded-lg bg-foreground/[0.04] p-1" role="group" aria-label="Tipo de material">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setTarget("quiz");
                  setHasGenerated(false);
                  setError("");
                  setMessage("");
                }}
                aria-pressed={target === "quiz"}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors",
                  target === "quiz"
                    ? "bg-background text-foreground shadow-sm dark:bg-white/15"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Examen
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setTarget("flashcards");
                  if (sourceKind === "deck") setSourceKind("notebook");
                  setHasGenerated(false);
                  setError("");
                  setMessage("");
                }}
                aria-pressed={target === "flashcards"}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors",
                  target === "flashcards"
                    ? "bg-background text-foreground shadow-sm dark:bg-white/15"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Tarjetas
              </button>
            </div>
          </header>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 sm:px-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid min-w-0 gap-1 text-[12px] font-medium">
                Origen del material
                <select
                  value={sourceKind}
                  disabled={busy}
                  onChange={(event) => {
                    setSourceKind(event.target.value as SourceKind);
                    setHasGenerated(false);
                    setError("");
                  }}
                  className={fieldClass}
                >
                  <option value="notebook">Apuntes de un cuaderno</option>
                  {target === "quiz" && <option value="deck">Tarjetas existentes ({cards.length})</option>}
                  <option value="text">Texto libre o archivo</option>
                </select>
              </label>

              {sourceKind === "notebook" && (
                <label className="grid min-w-0 gap-1 text-[12px] font-medium">
                  Cuaderno de origen
                  <select
                    value={selectedNotebook}
                    disabled={busy || notebooks.length === 0}
                    onChange={(event) => {
                      const nextId = event.target.value;
                      setSelectedNotebook(nextId);
                      setDestinationNotebook(nextId);
                      const nb = notebooks.find((item) => item.id === nextId);
                      if (nb) setTitle(`Práctica: ${nb.title}`.slice(0, 300));
                      setHasGenerated(false);
                    }}
                    className={fieldClass}
                  >
                    {notebooks.length === 0 && <option value="">Sin cuadernos</option>}
                    {notebooks.map((nb) => (
                      <option key={nb.id} value={nb.id}>
                        {nb.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {sourceKind === "deck" && target === "quiz" && (
                <label className="grid min-w-0 gap-1 text-[12px] font-medium">
                  Mazo de tarjetas
                  <select
                    value={selectedDeck}
                    disabled={busy}
                    onChange={(event) => {
                      setSelectedDeck(event.target.value);
                      setHasGenerated(false);
                    }}
                    className={fieldClass}
                  >
                    {deckOptions.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {sourceKind === "text" && (
                <div className="flex items-end">
                  <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-border bg-background/65 px-3 text-[12.5px] font-medium text-foreground hover:bg-foreground/[0.04]">
                    <Upload className="h-4 w-4 shrink-0" aria-hidden />
                    <span>Cargar archivo (.txt, .md)</span>
                    <input
                      type="file"
                      accept=".txt,.md,.csv,text/plain"
                      className="sr-only"
                      disabled={busy}
                      onChange={(event) => void loadTextFile(event)}
                    />
                  </label>
                </div>
              )}
            </div>

            {sourceKind === "notebook" && (
              <div className="rounded-xl border border-border bg-foreground/[0.025] p-3 text-[12px] text-muted-foreground">
                {activeNotebookObj?.content?.trim() ? (
                  <p className="line-clamp-3 whitespace-pre-wrap break-words">
                    {activeNotebookObj.content.trim()}
                  </p>
                ) : (
                  <p>Este cuaderno no tiene apuntes guardados todavía.</p>
                )}
              </div>
            )}

            {sourceKind === "text" && (
              <label className="grid gap-1 text-[12px] font-medium">
                Apuntes o texto estructurado
                <textarea
                  rows={5}
                  value={customText}
                  disabled={busy}
                  onChange={(event) => {
                    setCustomText(event.target.value);
                    setHasGenerated(false);
                  }}
                  placeholder={
                    "Ejemplos compatibles:\n# La célula\n- Mitocondria: produce ATP mediante respiración celular.\nEl cloroplasto realiza la fotosíntesis en células vegetales.\nEn 1789 comenzó la Revolución Francesa."
                  }
                  className={fieldClass}
                />
              </label>
            )}

            {target === "quiz" && (
              <div className="space-y-3 rounded-xl border border-border bg-foreground/[0.02] p-3">
                <div className="flex flex-wrap gap-3">
                  <label className="grid min-w-[10rem] flex-1 gap-1 text-[12px] font-medium">
                    Dificultad de opciones
                    <select
                      value={difficulty}
                      disabled={busy}
                      onChange={(event) => setDifficulty(event.target.value as StudyGameDifficulty)}
                      className={fieldClass}
                    >
                      <option value="easy">Fácil (distractores muy distintos)</option>
                      <option value="normal">Normal (equilibrada)</option>
                      <option value="hard">Difícil (distractores más parecidos)</option>
                    </select>
                  </label>

                  <label className="grid w-36 gap-1 text-[12px] font-medium">
                    Máximo de preguntas
                    <select
                      value={maxCount}
                      disabled={busy}
                      onChange={(event) => setMaxCount(Number(event.target.value))}
                      className={fieldClass}
                    >
                      {[5, 10, 15, 20, 30].map((count) => (
                        <option key={count} value={count}>
                          {count} preguntas
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <fieldset className="space-y-1.5">
                  <legend className="text-[12px] font-medium">Formatos incluidos</legend>
                  <div className="flex flex-wrap gap-1.5">
                    {QUESTION_TYPE_OPTIONS.map(({ id, label }) => {
                      const active = questionTypes.includes(id);
                      return (
                        <button
                          key={id}
                          type="button"
                          disabled={busy}
                          aria-pressed={active}
                          onClick={() => toggleQuestionType(id)}
                          className={cn(
                            "rounded-lg border px-2.5 py-1.5 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            active
                              ? "border-primary/45 bg-primary/10 text-primary"
                              : "border-border bg-background/60 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" onClick={runRuleGeneration} disabled={busy}>
                {hasGenerated ? <RefreshCw className="h-4 w-4" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
                {hasGenerated ? "Regenerar variación" : "Generar vista previa"}
              </Button>
              {appliedRulesText && (
                <span className="text-[12px] text-muted-foreground">
                  Reglas aplicadas: {appliedRulesText}
                </span>
              )}
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12.5px] font-medium text-destructive">
                {error}
              </p>
            )}

            {message && (
              <p role="status" className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[12.5px] font-medium text-emerald-700 dark:text-emerald-300">
                {message}
              </p>
            )}

            {target === "quiz" && generatedQuestions.length > 0 && (
              <div className="space-y-3 border-t border-border pt-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid min-w-0 gap-1 text-[12px] font-medium">
                    Título del examen
                    <Input
                      value={title}
                      disabled={busy}
                      maxLength={300}
                      onChange={(event) => setTitle(event.target.value)}
                    />
                  </label>
                  <label className="grid min-w-0 gap-1 text-[12px] font-medium">
                    Cuaderno de destino (opcional)
                    <select
                      value={destinationNotebook}
                      disabled={busy}
                      onChange={(event) => setDestinationNotebook(event.target.value)}
                      className={fieldClass}
                    >
                      <option value="">Sin cuaderno</option>
                      {notebooks.map((nb) => (
                        <option key={nb.id} value={nb.id}>
                          {nb.title}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <p className="text-[12px] font-medium text-muted-foreground">
                  {includedQuestions.length} de {generatedQuestions.length} preguntas seleccionadas
                </p>

                <div className="space-y-2.5">
                  {generatedQuestions.map((item, idx) => (
                    <div
                      key={item.id}
                      className={cn(
                        "rounded-xl border border-border p-3",
                        item.included ? "bg-foreground/[0.02]" : "bg-foreground/[0.01] opacity-55",
                      )}
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <label className="flex items-center gap-2 text-[12.5px] font-semibold">
                          <input
                            type="checkbox"
                            checked={item.included}
                            disabled={busy}
                            onChange={(event) =>
                              setGeneratedQuestions((current) =>
                                current.map((q) => (q.id === item.id ? { ...q, included: event.target.checked } : q)),
                              )
                            }
                          />
                          Pregunta {idx + 1}
                        </label>
                        <span className="text-[11px] font-medium text-muted-foreground">
                          {QUESTION_TYPE_OPTIONS.find((t) => t.id === item.questionType)?.label}
                        </span>
                      </div>
                      <Input
                        aria-label={`Enunciado de la pregunta generada ${idx + 1}`}
                        value={item.question}
                        disabled={busy || !item.included}
                        onChange={(event) =>
                          setGeneratedQuestions((current) =>
                            current.map((q) => (q.id === item.id ? { ...q, question: event.target.value } : q)),
                          )
                        }
                      />
                      <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
                        {item.options.map((opt, optIdx) => (
                          <div key={optIdx} className="flex items-center gap-1.5">
                            <input
                              type="radio"
                              name={`${headingId}-ans-${item.id}`}
                              checked={item.answer === optIdx}
                              disabled={busy || !item.included}
                              aria-label={`Respuesta correcta pregunta ${idx + 1} opción ${optIdx + 1}`}
                              onChange={() =>
                                setGeneratedQuestions((current) =>
                                  current.map((q) => (q.id === item.id ? { ...q, answer: optIdx } : q)),
                                )
                              }
                            />
                            <Input
                              aria-label={`Opción ${optIdx + 1} pregunta ${idx + 1}`}
                              value={opt}
                              disabled={busy || !item.included}
                              onChange={(event) =>
                                setGeneratedQuestions((current) =>
                                  current.map((q) =>
                                    q.id === item.id
                                      ? {
                                          ...q,
                                          options: q.options.map((o, i) => (i === optIdx ? event.target.value : o)),
                                        }
                                      : q,
                                  ),
                                )
                              }
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {target === "flashcards" && generatedCards.length > 0 && (
              <div className="space-y-3 border-t border-border pt-3">
                <label className="grid min-w-0 max-w-sm gap-1 text-[12px] font-medium">
                  Mazo de destino
                  <select
                    value={destinationNotebook}
                    disabled={busy}
                    onChange={(event) => setDestinationNotebook(event.target.value)}
                    className={fieldClass}
                  >
                    <option value="">Sin cuaderno</option>
                    {notebooks.map((nb) => (
                      <option key={nb.id} value={nb.id}>
                        {nb.title}
                      </option>
                    ))}
                  </select>
                </label>

                <p className="text-[12px] font-medium text-muted-foreground">
                  {includedCards.length} tarjetas preparadas
                </p>

                <div className="space-y-2">
                  {generatedCards.map((card, idx) => {
                    const isDup = existingDeckKeys.has(importCardKey(card.front, card.back));
                    return (
                      <div
                        key={card.id}
                        className={cn(
                          "rounded-xl border border-border p-3",
                          card.included ? "bg-foreground/[0.02]" : "opacity-55",
                        )}
                      >
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-[12px] font-semibold">
                            <input
                              type="checkbox"
                              checked={card.included}
                              disabled={busy}
                              onChange={(event) =>
                                setGeneratedCards((current) =>
                                  current.map((c) => (c.id === card.id ? { ...c, included: event.target.checked } : c)),
                                )
                              }
                            />
                            Tarjeta {idx + 1}
                          </label>
                          {isDup && (
                            <span className="text-[11px] font-medium text-amber-600 dark:text-amber-300">
                              Ya existe en el mazo
                            </span>
                          )}
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Input
                            aria-label={`Pregunta tarjeta generada ${idx + 1}`}
                            value={card.front}
                            disabled={busy || !card.included}
                            onChange={(event) =>
                              setGeneratedCards((current) =>
                                current.map((c) => (c.id === card.id ? { ...c, front: event.target.value } : c)),
                              )
                            }
                          />
                          <Input
                            aria-label={`Respuesta tarjeta generada ${idx + 1}`}
                            value={card.back}
                            disabled={busy || !card.included}
                            onChange={(event) =>
                              setGeneratedCards((current) =>
                                current.map((c) => (c.id === card.id ? { ...c, back: event.target.value } : c)),
                              )
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-4 py-3 sm:px-5">
            <Button type="button" variant="ghost" onClick={closeDialog} disabled={busy}>
              Cerrar
            </Button>
            {target === "quiz" && generatedQuestions.length > 0 && (
              <Button type="button" onClick={() => void saveResult()} disabled={busy || includedQuestions.length === 0}>
                {busy ? "Guardando…" : `Guardar examen (${includedQuestions.length})`}
              </Button>
            )}
            {target === "flashcards" && generatedCards.length > 0 && (
              <Button type="button" onClick={() => void saveResult()} disabled={busy || includedCards.length === 0}>
                {busy ? "Guardando…" : `Guardar tarjetas (${includedCards.length})`}
              </Button>
            )}
          </footer>
        </div>
      </dialog>
      )}
    </>
  );
}
