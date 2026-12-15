"use client";

import { useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Brain,
  CheckCircle2,
  Layers,
  PenLine,
  RefreshCw,
  Sparkles,
  Trophy,
  XCircle,
  Zap,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { awardXp } from "@/lib/gamification";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import {
  buildQuiz,
  clozeAnswerKey,
  prepareStudyGames,
  shuffle,
  type ClozeRound,
  type QuizRound,
} from "@/lib/study-game-rounds";
import type { Flashcard, Notebook } from "@/lib/types";
import { cn } from "@/lib/utils";

type GameMode = "quiz" | "match" | "cloze";
type Feedback = "correct" | "wrong" | null;

type MatchSelection = { id: string; side: "front" | "back" };

const DIFFICULTIES = {
  easy: { label: "Fácil", target: 3 },
  normal: { label: "Normal", target: 5 },
  hard: { label: "Difícil", target: 10 },
} as const;
type Difficulty = keyof typeof DIFFICULTIES;

const GAME_MODES: Array<{
  id: GameMode;
  title: string;
  description: string;
  icon: typeof Zap;
  badgeClass: string;
  minimum: number;
  unavailable: string;
}> = [
  {
    id: "quiz",
    title: "Quiz relámpago",
    description: "Elige la respuesta correcta entre las opciones.",
    minimum: 2,
    unavailable: "Hacen falta dos preguntas claras con respuestas distintas.",
    icon: Zap,
    badgeClass: "bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300",
  },
  {
    id: "match",
    title: "Unir conceptos",
    description: "Empareja cada concepto con su definición.",
    minimum: 2,
    unavailable: "Hacen falta dos parejas con conceptos y definiciones únicos.",
    icon: Layers,
    badgeClass: "bg-[#0066FF]/12 text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]",
  },
  {
    id: "cloze",
    title: "Rellenar huecos",
    description: "Completa la palabra que falta en la respuesta.",
    minimum: 1,
    unavailable: "Hace falta una respuesta con una palabra que pueda ocultarse y que deje contexto.",
    icon: PenLine,
    badgeClass: "bg-purple-500/12 text-purple-600 dark:bg-purple-400/15 dark:text-purple-300",
  },
];

interface StudyGamesProps {
  cards: Flashcard[];
  notebooks: Notebook[];
  initialDeck?: string;
}

export function StudyGames(props: StudyGamesProps) {
  const { user } = useAuth();
  return <StudyGameSession key={user?.id} {...props} userId={user?.id} />;
}

function StudyGameSession({ cards, notebooks, initialDeck, userId }: StudyGamesProps & { userId?: string }) {
  const {
    density,
    animationLevel,
    animationSpeed,
    effectivePerformanceProfile,
    systemReducedMotion,
    panelMotion,
  } = usePreferences();
  const isDetailed = density === "detailed";
  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );
  const progressMs = allowPanelMotion
    ? Math.round(animationDuration(300, animationSpeed))
    : 0;
  const deckInputId = useId();
  const difficultyInputId = useId();
  const [deck, setDeck] = useState(initialDeck ?? "all");
  const [difficulty, setDifficulty] = useState<Difficulty>("normal");
  const { label: difficultyLabel, target } = DIFFICULTIES[difficulty];
  const decks = useMemo(() => [
    { id: "all", name: "Todas las tarjetas" },
    ...notebooks.map(({ id, title }) => ({ id, name: title })),
    ...(cards.some((card) => !card.notebook_id) ? [{ id: "none", name: "Sin cuaderno" }] : []),
  ], [cards, notebooks]);
  const activeDeck = decks.some(({ id }) => id === deck) ? deck : "all";
  const material = useMemo(() => prepareStudyGames(
    activeDeck === "all" ? cards : cards.filter((card) =>
      activeDeck === "none" ? !card.notebook_id : card.notebook_id === activeDeck,
    ),
  ), [activeDeck, cards]);
  const [mode, setMode] = useState<GameMode | null>(null);
  const [quiz, setQuiz] = useState<QuizRound[]>([]);
  const [cloze, setCloze] = useState<ClozeRound[]>([]);
  const [matchPairs, setMatchPairs] = useState<Flashcard[]>([]);
  const [matchAnswers, setMatchAnswers] = useState<Flashcard[]>([]);
  const [matched, setMatched] = useState<string[]>([]);
  const [selected, setSelected] = useState<MatchSelection | null>(null);
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const [earnedXp, setEarnedXp] = useState(0);
  const awardedRef = useRef(false);
  const answeredRef = useRef<QuizRound | ClozeRound | null>(null);
  const advancedRef = useRef<QuizRound | ClozeRound | null>(null);
  const selectedRef = useRef<MatchSelection | null>(null);
  const matchedRef = useRef(new Set<string>());

  const total =
    mode === "quiz"
      ? quiz.length
      : mode === "match"
        ? matchPairs.length
        : mode === "cloze"
          ? cloze.length
          : 0;
  const currentQuiz = quiz[round] ?? null;
  const currentCloze = cloze[round] ?? null;

  function resetRoundState() {
    awardedRef.current = false;
    answeredRef.current = null;
    advancedRef.current = null;
    selectedRef.current = null;
    matchedRef.current.clear();
    setFinished(false);
    setEarnedXp(0);
    setRound(0);
    setScore(0);
    setFeedback(null);
    setPicked(null);
    setInput("");
    setMatched([]);
    setSelected(null);
  }

  function canStart(game: (typeof GAME_MODES)[number]) {
    return material[game.id].length >= game.minimum;
  }

  function startGame(nextMode: GameMode) {
    const game = GAME_MODES.find(({ id }) => id === nextMode);
    if (!game || !canStart(game)) return;
    resetRoundState();
    setMode(nextMode);

    if (nextMode === "quiz") {
      setQuiz(buildQuiz(material, target));
    } else if (nextMode === "match") {
      const pairs = shuffle(material.match).slice(0, target);
      setMatchPairs(pairs);
      setMatchAnswers(shuffle(pairs));
    } else {
      setCloze(shuffle(material.cloze).slice(0, target));
    }
  }

  function resetToMenu() {
    resetRoundState();
    setMode(null);
  }

  function finishGame(finalScore: number, totalCount: number, label: string) {
    if (awardedRef.current) return;
    awardedRef.current = true;
    const xp = Math.max(10, 20 + Math.round((finalScore / Math.max(1, totalCount)) * 50));
    setEarnedXp(finalScore > 0 ? xp : 0);
    setFinished(true);
    if (userId && finalScore > 0) {
      awardXp(userId, xp, `Minijuego: ${label}`);
    }
  }

  function recordAnswer(question: QuizRound | ClozeRound, correct: boolean) {
    answeredRef.current = question;
    setFeedback(correct ? "correct" : "wrong");
    if (correct) setScore((value) => value + 1);
  }

  function answerQuiz(index: number) {
    if (!currentQuiz || answeredRef.current === currentQuiz) return;
    recordAnswer(currentQuiz, index === currentQuiz.answer);
    setPicked(index);
  }

  function checkCloze() {
    if (!currentCloze || answeredRef.current === currentCloze || !input.trim()) return;
    recordAnswer(currentCloze, clozeAnswerKey(input) === clozeAnswerKey(currentCloze.answer));
  }

  function nextQuestion() {
    const question = mode === "quiz" ? currentQuiz : currentCloze;
    if (!feedback || !question || advancedRef.current === question) return;
    advancedRef.current = question;
    if (round + 1 >= total) {
      finishGame(score, total, mode === "quiz" ? "Quiz relámpago" : "Rellenar huecos");
      return;
    }
    setRound((value) => value + 1);
    setFeedback(null);
    setPicked(null);
    setInput("");
  }

  function chooseMatch(pairId: string, side: "front" | "back") {
    const found = matchedRef.current;
    if (awardedRef.current || found.has(pairId)) return;
    const previous = selectedRef.current;
    if (!previous || previous.side === side) {
      const next = { id: pairId, side };
      selectedRef.current = next;
      setSelected(next);
      setFeedback(null);
      return;
    }

    selectedRef.current = null;
    setSelected(null);
    if (previous.id !== pairId) {
      setFeedback("wrong");
      return;
    }

    found.add(pairId);
    setMatched([...found]);
    setFeedback("correct");
    setScore(found.size);
    if (found.size === matchPairs.length) {
      finishGame(found.size, matchPairs.length, "Unir conceptos");
    }
  }

  if (finished) {
    return (
      <section className="ws-surface mx-auto max-w-2xl p-6 text-center sm:p-8">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#34C759]/12 text-[#1a9e3a] dark:bg-[#34C759]/18 dark:text-[#7ee69a]">
          <Trophy className="h-7 w-7" aria-hidden />
        </span>
        <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400 dark:text-white/40">
          Ronda completada
        </p>
        <p className="mt-1 text-[12px] text-muted-foreground">{difficultyLabel}</p>
        <h2 className="mt-1 text-[24px] font-semibold tracking-[-0.03em] text-slate-900 dark:text-white/95">
          {score} de {total} aciertos
        </h2>
        {earnedXp > 0 ? (
          <p className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-500/10 px-3 py-1 text-[12px] font-semibold text-amber-700 dark:text-amber-200">
            <Sparkles className="h-3.5 w-3.5" aria-hidden /> +{earnedXp} EXP
          </p>
        ) : (
          <p className="mt-2 text-[12px] text-slate-500 dark:text-white/50">
            Sigue practicando para sumar EXP.
          </p>
        )}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button disabled={!mode || !GAME_MODES.some((game) => game.id === mode && canStart(game))}
            onClick={() => mode && startGame(mode)}>
            <RefreshCw className="h-4 w-4" aria-hidden /> Jugar otra ronda
          </Button>
          <Button variant="secondary" onClick={resetToMenu}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Elegir otro juego
          </Button>
        </div>
      </section>
    );
  }

  if (mode === "match") {
    const matchProgress = matchPairs.length > 0 ? Math.round((matched.length / matchPairs.length) * 100) : 0;
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="px-1 pb-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={resetToMenu} aria-label="Cambiar juego">
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-white/45">
                  Dificultad {difficultyLabel}
                </p>
                <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white/95">
                  Unir conceptos
                </h2>
              </div>
            </div>
            <span className="text-[12px] font-semibold tabular-nums text-slate-600 dark:text-white/60">
              {matched.length} / {matchPairs.length} parejas
            </span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-[#0066FF]"
              style={{ width: `${matchProgress}%`, transition: `width ${progressMs}ms cubic-bezier(0.22,1,0.36,1)` }}
            />
          </div>
        </div>

        <section className={cn("ws-surface", isDetailed ? "p-5" : "p-4")}>
          {isDetailed && (
            <p className="text-[12.5px] text-slate-500 dark:text-white/55">
              Toca un concepto y después su definición. Las parejas correctas se quedan en verde.
            </p>
          )}
          <div className={cn("grid grid-cols-2 gap-2 sm:gap-3", isDetailed ? "mt-4" : "mt-1")}>
            <div className="min-w-0 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400 dark:text-white/40">
                Conceptos
              </p>
              {matchPairs.map((pair) => {
                const isMatched = matched.includes(pair.id);
                const isSelected =
                  selected?.id === pair.id && selected.side === "front";
                return (
                  <button
                    key={pair.id}
                    type="button"
                    disabled={isMatched}
                    aria-pressed={isSelected}
                    onClick={() => chooseMatch(pair.id, "front")}
                    className={cn(
                      "w-full break-words rounded-lg border px-3.5 py-2.5 text-left text-[13px] font-medium leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                      isMatched
                        ? "border-[#34C759]/35 bg-[#34C759]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                        : isSelected
                          ? "border-[#0066FF]/45 bg-[#0066FF]/10 text-[#0055d4] dark:text-[#a9ccff]"
                          : "border-transparent bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.08]",
                    )}
                  >
                    {isMatched ? <CheckCircle2 className="mr-1.5 inline h-3.5 w-3.5" aria-hidden /> : null}
                    {pair.front.trim()}
                  </button>
                );
              })}
            </div>
            <div className="min-w-0 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400 dark:text-white/40">
                Definiciones
              </p>
              {matchAnswers.map((pair) => {
                const isMatched = matched.includes(pair.id);
                const isSelected =
                  selected?.id === pair.id && selected.side === "back";
                return (
                  <button
                    key={`answer-${pair.id}`}
                    type="button"
                    disabled={isMatched}
                    aria-pressed={isSelected}
                    onClick={() => chooseMatch(pair.id, "back")}
                    className={cn(
                      "w-full break-words rounded-lg border px-3.5 py-2.5 text-left text-[13px] leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                      isMatched
                        ? "border-[#34C759]/35 bg-[#34C759]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                        : isSelected
                          ? "border-[#0066FF]/45 bg-[#0066FF]/10 text-[#0055d4] dark:text-[#a9ccff]"
                          : "border-transparent bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.08]",
                    )}
                  >
                    {isMatched ? <CheckCircle2 className="mr-1.5 inline h-3.5 w-3.5" aria-hidden /> : null}
                    {pair.back.trim()}
                  </button>
                );
              })}
            </div>
          </div>
          {feedback === "wrong" ? (
            <p role="status" className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-rose-600 dark:text-rose-300">
              <XCircle className="h-4 w-4" aria-hidden /> Esa definición no corresponde. Prueba otra.
            </p>
          ) : null}
          {feedback === "correct" ? (
            <p role="status" className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-[#1a7f3a] dark:text-[#7ee69a]">
              <CheckCircle2 className="h-4 w-4" aria-hidden /> ¡Pareja encontrada!
            </p>
          ) : null}
        </section>
      </div>
    );
  }

  if (mode === "cloze" && currentCloze) {
    const clozeProgress = cloze.length > 0 ? Math.round(((round + (feedback ? 1 : 0)) / cloze.length) * 100) : 0;
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="px-1 pb-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={resetToMenu} aria-label="Cambiar juego">
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-white/45">
                  Dificultad {difficultyLabel}
                </p>
                <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white/95">
                  Rellenar huecos
                </h2>
              </div>
            </div>
            <span className="text-[12px] font-semibold tabular-nums text-slate-600 dark:text-white/60">
              {round + 1} / {cloze.length} · {score} aciertos
            </span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-[#0066FF]"
              style={{ width: `${clozeProgress}%`, transition: `width ${progressMs}ms cubic-bezier(0.22,1,0.36,1)` }}
            />
          </div>
        </div>

        <section className={cn("ws-surface", isDetailed ? "p-6" : "p-4 sm:p-5")}>
          <span className="inline-flex rounded-full bg-[#0066FF]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]">
            Concepto
          </span>
          <h3 className="mt-3 break-words text-[20px] font-semibold leading-snug tracking-[-0.02em] text-slate-900 dark:text-white/95">
            {currentCloze.card.front}
          </h3>
          <p className="mt-3 break-words rounded-lg bg-foreground/[0.04] p-3 text-[14px] leading-6 text-foreground">
            {currentCloze.prompt}
          </p>
          <form
            className="mt-4 flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!feedback) checkCloze();
            }}
          >
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              disabled={Boolean(feedback)}
              placeholder="Escribe la palabra que falta"
              aria-label="Palabra que falta"
              className="h-10 min-w-0 basis-40 flex-1 rounded-xl border border-black/[0.1] bg-white/80 px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 disabled:opacity-60 dark:border-white/[0.12] dark:bg-white/[0.05] dark:text-white/90"
            />
            {feedback ? (
              <Button key="next" type="button" onClick={nextQuestion}>Siguiente</Button>
            ) : (
              <Button key="check" type="submit" disabled={!input.trim()}>Comprobar</Button>
            )}
          </form>
          {feedback ? (
            <div
              className={cn(
                "mt-3 rounded-xl border px-3.5 py-2.5 text-[12.5px] font-medium",
                feedback === "correct"
                  ? "border-[#34C759]/30 bg-[#34C759]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                  : "border-amber-400/35 bg-amber-500/10 text-amber-800 dark:text-amber-200",
              )}
            >
              {feedback === "correct"
                ? "¡Correcto! La palabra encaja."
                : `La respuesta era «${currentCloze.answer}».`}
            </div>
          ) : null}
        </section>
      </div>
    );
  }

  if (mode === "quiz" && currentQuiz) {
    const quizProgress = quiz.length > 0 ? Math.round(((round + (feedback ? 1 : 0)) / quiz.length) * 100) : 0;
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="px-1 pb-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={resetToMenu} aria-label="Cambiar juego">
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-white/45">
                  Dificultad {difficultyLabel}
                </p>
                <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white/95">
                  Quiz relámpago
                </h2>
              </div>
            </div>
            <span className="text-[12px] font-semibold tabular-nums text-slate-600 dark:text-white/60">
              {round + 1} / {quiz.length} · {score} aciertos
            </span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-[#0066FF]"
              style={{ width: `${quizProgress}%`, transition: `width ${progressMs}ms cubic-bezier(0.22,1,0.36,1)` }}
            />
          </div>
        </div>

        <section className={cn("ws-surface", isDetailed ? "p-6" : "p-4 sm:p-5")}>
          <span className="inline-flex rounded-full bg-[#0066FF]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]">
            Pregunta
          </span>
          <h3 className="mt-3 break-words text-[20px] font-semibold leading-snug tracking-[-0.02em] text-slate-900 dark:text-white/95">
            {currentQuiz.card.front}
          </h3>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {currentQuiz.options.map((option, index) => {
              const isCorrect = index === currentQuiz.answer;
              const isPicked = picked === index;
              return (
                <button
                  key={`${option}-${index}`}
                  type="button"
                  disabled={Boolean(feedback)}
                  onClick={() => answerQuiz(index)}
                  className={cn(
                    "flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-left text-[13px] leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                    feedback && isCorrect
                      ? "border-[#34C759]/40 bg-[#34C759]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                      : feedback && isPicked
                        ? "border-rose-400/40 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                        : "border-transparent bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.08]",
                  )}
                >
                  <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-semibold">
                    {String.fromCharCode(65 + index)}
                  </span>
                  <span className="min-w-0 flex-1 break-words">{option}</span>
                </button>
              );
            })}
          </div>
          {feedback ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <span
                className={cn(
                  "flex items-center gap-1.5 text-[12.5px] font-medium",
                  feedback === "correct"
                    ? "text-[#1a7f3a] dark:text-[#7ee69a]"
                    : "text-rose-600 dark:text-rose-300",
                )}
              >
                {feedback === "correct" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                ) : (
                  <XCircle className="h-4 w-4 shrink-0" aria-hidden />
                )}
                {feedback === "correct"
                  ? "¡Correcto!"
                  : `La respuesta era «${currentQuiz.card.back.trim()}».`}
              </span>
              <Button size="sm" onClick={nextQuestion}>
                {round + 1 >= quiz.length ? "Ver resultado" : "Siguiente"}
              </Button>
            </div>
          ) : null}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className={cn("ws-surface", isDetailed ? "p-5" : "p-4")}>
        <h2 className="mb-3 text-[18px] font-semibold tracking-tight text-foreground">
          Minijuegos de estudio
        </h2>
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1 text-[13px] font-medium text-foreground">
            <label htmlFor={deckInputId}>Mazo</label>
            <select
              id={deckInputId}
              value={activeDeck}
              onChange={(event) => setDeck(event.target.value)}
              className="h-10 w-full rounded-xl border border-border bg-background px-3 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {decks.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1 text-[13px] font-medium text-foreground">
            <label htmlFor={difficultyInputId}>Dificultad</label>
            <select
              id={difficultyInputId}
              value={difficulty}
              onChange={(event) => setDifficulty(event.target.value as Difficulty)}
              className="h-10 w-full rounded-xl border border-border bg-background px-3 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {Object.entries(DIFFICULTIES).map(([id, { label }]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="divide-y divide-border border-y border-border">
          {GAME_MODES.map((game) => {
            const Icon = game.icon;
            const enabled = canStart(game);
            const count = enabled ? Math.min(target, material[game.id].length) : 0;
            const unit = game.id === "match" ? "pareja" : "pregunta";
            return (
              <button
                key={game.id}
                type="button"
                onClick={() => startGame(game.id)}
                disabled={!enabled}
                className={cn(
                  "ws-row flex w-full min-w-0 items-start gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed",
                  isDetailed ? "px-3 py-4" : "px-3 py-3",
                )}
              >
                <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", game.badgeClass)}>
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15.5px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white/95">
                    {game.title}
                  </span>
                  <span className="mt-0.5 block text-[13px] leading-5 text-muted-foreground">
                    {enabled ? game.description : game.unavailable}
                  </span>
                  <span className="mt-1 block text-[12px] font-semibold tabular-nums text-foreground">
                    {count} {unit}{count === 1 ? "" : "s"}
                  </span>
                </span>
                <ArrowLeft className="mt-2 h-4 w-4 shrink-0 rotate-180 text-muted-foreground" aria-hidden />
              </button>
            );
          })}
        </div>
      </section>

      {isDetailed && (
        <div className="flex items-center gap-2 rounded-xl border border-black/[0.06] bg-black/[0.02] px-3.5 py-2.5 text-[12px] text-slate-500 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-white/50">
          <Brain className="h-4 w-4 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
          Las preguntas se generan al momento desde tus tarjetas; no se envían a ningún servicio externo.
        </div>
      )}
    </div>
  );
}
