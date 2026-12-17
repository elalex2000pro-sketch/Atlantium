"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  Brain,
  Check,
  CheckCircle2,
  Clock,
  Flame,
  HelpCircle,
  Keyboard,
  Layers,
  PenLine,
  RefreshCw,
  RotateCcw,
  Scale,
  Sparkles,
  Trophy,
  X,
  XCircle,
  Zap,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { awardXp } from "@/lib/gamification";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import {
  buildAnswerHint,
  buildClozeRounds,
  buildMatchPairs,
  buildQuiz,
  buildRecall,
  buildTrueFalse,
  clozeAnswerKey,
  prepareStudyGames,
  recallAnswerMatches,
  shuffle,
  type ClozeRound,
  type QuizRound,
  type RecallRound,
  type StudyGameDifficulty,
  type TrueFalseRound,
} from "@/lib/study-game-rounds";
import type { Flashcard, Notebook } from "@/lib/types";
import { cn } from "@/lib/utils";

type GameMode = "quiz" | "match" | "cloze" | "trueFalse" | "recall";
type Feedback = "correct" | "wrong" | null;
type MatchSelection = { id: string; side: "front" | "back" };

interface MissedItem {
  id: string;
  prompt: string;
  answer: string;
  quizRound?: QuizRound;
  clozeRound?: ClozeRound;
  trueFalseRound?: TrueFalseRound;
  recallRound?: RecallRound;
  matchCard?: Flashcard;
}

const DIFFICULTIES: Record<
  StudyGameDifficulty,
  { label: string; target: number; summary: string }
> = {
  easy: {
    label: "Fácil",
    target: 3,
    summary: "Rondas cortas (3), pistas visibles, banco de palabras, descarte 50/50 y distractores claros.",
  },
  normal: {
    label: "Normal",
    target: 5,
    summary: "Rondas equilibradas (5) con pista opcional bajo demanda.",
  },
  hard: {
    label: "Difícil",
    target: 10,
    summary: "Rondas largas (10), distractores y parejas más parecidos, sin pistas y recuerdo inverso.",
  },
};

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
    badgeClass: "bg-amber-500/12 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300",
  },
  {
    id: "trueFalse",
    title: "Verdadero o Falso",
    description: "Decide rápido si la definición corresponde al concepto.",
    minimum: 2,
    unavailable: "Hacen falta dos preguntas claras con respuestas distintas.",
    icon: Scale,
    badgeClass: "bg-emerald-500/12 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300",
  },
  {
    id: "match",
    title: "Unir conceptos",
    description: "Empareja cada concepto con su definición.",
    minimum: 2,
    unavailable: "Hacen falta dos parejas con conceptos y definiciones únicos.",
    icon: Layers,
    badgeClass: "bg-primary/12 text-primary dark:bg-primary/20",
  },
  {
    id: "cloze",
    title: "Rellenar huecos",
    description: "Completa la palabra que falta en la respuesta.",
    minimum: 1,
    unavailable: "Hace falta una respuesta con una palabra que pueda ocultarse y que deje contexto.",
    icon: PenLine,
    badgeClass: "bg-violet-500/12 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300",
  },
  {
    id: "recall",
    title: "Respuesta escrita",
    description: "Recuerda y escribe la respuesta sin opciones delante.",
    minimum: 1,
    unavailable: "Hace falta al menos una tarjeta con pregunta y respuesta claras.",
    icon: Keyboard,
    badgeClass: "bg-sky-500/12 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300",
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
    ? Math.round(animationDuration(280, animationSpeed))
    : 0;
  const cardTransitionS = allowPanelMotion ? animationDuration(0.18, animationSpeed) : 0;

  const deckInputId = useId();
  const difficultyInputId = useId();
  const [deck, setDeck] = useState(initialDeck ?? "all");
  const [difficulty, setDifficulty] = useState<StudyGameDifficulty>("normal");
  const { label: difficultyLabel, target, summary: difficultySummary } = DIFFICULTIES[difficulty];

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
  const [trueFalse, setTrueFalse] = useState<TrueFalseRound[]>([]);
  const [recall, setRecall] = useState<RecallRound[]>([]);
  const [matchPairs, setMatchPairs] = useState<Flashcard[]>([]);
  const [matchAnswers, setMatchAnswers] = useState<Flashcard[]>([]);
  const [matched, setMatched] = useState<string[]>([]);
  const [selected, setSelected] = useState<MatchSelection | null>(null);
  const [wrongMatchPair, setWrongMatchPair] = useState<{ frontId: string; backId: string } | null>(null);
  const [matchMistakes, setMatchMistakes] = useState(0);

  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [pickedBool, setPickedBool] = useState<boolean | null>(null);
  const [eliminatedOptions, setEliminatedOptions] = useState<number[]>([]);
  const [hintRevealed, setHintRevealed] = useState(false);
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [score, setScore] = useState(0);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [missed, setMissed] = useState<MissedItem[]>([]);
  const [isRetryRound, setIsRetryRound] = useState(false);
  const [finished, setFinished] = useState(false);
  const [earnedXp, setEarnedXp] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const awardedRef = useRef(false);
  const startedAtRef = useRef(0);
  const textInputRef = useRef<HTMLInputElement>(null);
  const answeredRef = useRef<QuizRound | ClozeRound | TrueFalseRound | RecallRound | null>(null);
  const advancedRef = useRef<QuizRound | ClozeRound | TrueFalseRound | RecallRound | null>(null);
  const selectedRef = useRef<MatchSelection | null>(null);
  const matchedRef = useRef(new Set<string>());

  const total =
    mode === "quiz"
      ? quiz.length
      : mode === "match"
        ? matchPairs.length
        : mode === "cloze"
          ? cloze.length
          : mode === "trueFalse"
            ? trueFalse.length
            : mode === "recall"
              ? recall.length
              : 0;
  const currentQuiz = quiz[round] ?? null;
  const currentCloze = cloze[round] ?? null;
  const currentTrueFalse = trueFalse[round] ?? null;
  const currentRecall = recall[round] ?? null;

  const resetRoundState = useCallback(() => {
    awardedRef.current = false;
    startedAtRef.current = Date.now();
    answeredRef.current = null;
    advancedRef.current = null;
    selectedRef.current = null;
    matchedRef.current.clear();
    setFinished(false);
    setEarnedXp(0);
    setElapsedSeconds(0);
    setRound(0);
    setScore(0);
    setStreak(0);
    setBestStreak(0);
    setMissed([]);
    setFeedback(null);
    setPicked(null);
    setPickedBool(null);
    setEliminatedOptions([]);
    setHintRevealed(false);
    setInput("");
    setMatched([]);
    setSelected(null);
    setWrongMatchPair(null);
    setMatchMistakes(0);
  }, []);

  function canStart(game: (typeof GAME_MODES)[number]) {
    return material[game.id].length >= game.minimum;
  }

  function startGame(nextMode: GameMode) {
    const game = GAME_MODES.find(({ id }) => id === nextMode);
    if (!game || !canStart(game)) return;
    resetRoundState();
    setIsRetryRound(false);
    setMode(nextMode);

    if (nextMode === "quiz") {
      setQuiz(buildQuiz(material, target, difficulty));
    } else if (nextMode === "match") {
      const pairs = buildMatchPairs(material, target, difficulty);
      setMatchPairs(pairs);
      setMatchAnswers(shuffle(pairs));
    } else if (nextMode === "cloze") {
      setCloze(buildClozeRounds(material, target, difficulty));
    } else if (nextMode === "trueFalse") {
      setTrueFalse(buildTrueFalse(material, target, difficulty));
    } else {
      setRecall(buildRecall(material, target, difficulty));
    }
  }

  function startRetryMissed() {
    if (!mode || !missed.length) return;
    const retryItems = shuffle(missed);
    resetRoundState();
    setIsRetryRound(true);

    if (mode === "quiz") {
      setQuiz(
        retryItems
          .map((item) => item.quizRound)
          .filter((item): item is QuizRound => Boolean(item))
          .map((item) => {
            const correctText = item.options[item.answer];
            const options = shuffle(item.options);
            return { ...item, options, answer: options.indexOf(correctText) };
          }),
      );
    } else if (mode === "match") {
      const pairs = retryItems
        .map((item) => item.matchCard)
        .filter((item): item is Flashcard => Boolean(item));
      if (pairs.length >= 2) {
        setMatchPairs(pairs);
        setMatchAnswers(shuffle(pairs));
      }
    } else if (mode === "cloze") {
      setCloze(
        retryItems
          .map((item) => item.clozeRound)
          .filter((item): item is ClozeRound => Boolean(item)),
      );
    } else if (mode === "trueFalse") {
      setTrueFalse(
        retryItems
          .map((item) => item.trueFalseRound)
          .filter((item): item is TrueFalseRound => Boolean(item)),
      );
    } else if (mode === "recall") {
      setRecall(
        retryItems
          .map((item) => item.recallRound)
          .filter((item): item is RecallRound => Boolean(item)),
      );
    }
  }

  function resetToMenu() {
    resetRoundState();
    setIsRetryRound(false);
    setMode(null);
  }

  const finishGame = useCallback((finalScore: number, totalCount: number, label: string) => {
    if (awardedRef.current) return;
    awardedRef.current = true;
    const xp = Math.max(10, 20 + Math.round((finalScore / Math.max(1, totalCount)) * 50));
    setEarnedXp(finalScore > 0 ? xp : 0);
    setElapsedSeconds(Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)));
    setFinished(true);
    if (userId && finalScore > 0) {
      awardXp(userId, xp, `Minijuego: ${label}`);
    }
  }, [userId]);

  const recordAnswer = useCallback((
    question: QuizRound | ClozeRound | TrueFalseRound | RecallRound,
    correct: boolean,
    missedEntry?: MissedItem,
  ) => {
    answeredRef.current = question;
    setFeedback(correct ? "correct" : "wrong");
    if (correct) {
      setScore((value) => value + 1);
      setStreak((value) => {
        const next = value + 1;
        setBestStreak((best) => Math.max(best, next));
        return next;
      });
    } else {
      setStreak(0);
      if (missedEntry) {
        setMissed((current) =>
          current.some((item) => item.id === missedEntry.id) ? current : [...current, missedEntry],
        );
      }
    }
  }, []);

  const answerQuiz = useCallback((index: number) => {
    if (!currentQuiz || answeredRef.current === currentQuiz) return;
    const correct = index === currentQuiz.answer;
    recordAnswer(
      currentQuiz,
      correct,
      correct
        ? undefined
        : {
            id: `quiz-${currentQuiz.card.id}-${round}`,
            prompt: currentQuiz.card.front.trim(),
            answer: currentQuiz.card.back.trim(),
            quizRound: currentQuiz,
          },
    );
    setPicked(index);
  }, [currentQuiz, recordAnswer, round]);

  const answerTrueFalse = useCallback((value: boolean) => {
    if (!currentTrueFalse || answeredRef.current === currentTrueFalse) return;
    const correct = value === currentTrueFalse.isTrue;
    recordAnswer(
      currentTrueFalse,
      correct,
      correct
        ? undefined
        : {
            id: `tf-${currentTrueFalse.card.id}-${round}`,
            prompt: currentTrueFalse.card.front.trim(),
            answer: currentTrueFalse.card.back.trim(),
            trueFalseRound: currentTrueFalse,
          },
    );
    setPickedBool(value);
  }, [currentTrueFalse, recordAnswer, round]);

  const checkCloze = useCallback(() => {
    if (!currentCloze || answeredRef.current === currentCloze || !input.trim()) return;
    const correct = clozeAnswerKey(input) === clozeAnswerKey(currentCloze.answer);
    recordAnswer(
      currentCloze,
      correct,
      correct
        ? undefined
        : {
            id: `cloze-${currentCloze.card.id}-${round}`,
            prompt: currentCloze.card.front.trim(),
            answer: currentCloze.answer,
            clozeRound: currentCloze,
          },
    );
  }, [currentCloze, input, recordAnswer, round]);

  const checkRecall = useCallback(() => {
    if (!currentRecall || answeredRef.current === currentRecall || !input.trim()) return;
    const correct = recallAnswerMatches(input, currentRecall.answer);
    recordAnswer(
      currentRecall,
      correct,
      correct
        ? undefined
        : {
            id: `recall-${currentRecall.card.id}-${round}`,
            prompt: currentRecall.prompt,
            answer: currentRecall.answer,
            recallRound: currentRecall,
          },
    );
  }, [currentRecall, input, recordAnswer, round]);

  const nextQuestion = useCallback(() => {
    const question =
      mode === "quiz"
        ? currentQuiz
        : mode === "cloze"
          ? currentCloze
          : mode === "trueFalse"
            ? currentTrueFalse
            : mode === "recall"
              ? currentRecall
              : null;
    if (!feedback || !question || advancedRef.current === question) return;
    advancedRef.current = question;
    if (round + 1 >= total) {
      const label = GAME_MODES.find(({ id }) => id === mode)?.title ?? "Estudio";
      finishGame(score, total, label);
      return;
    }
    setRound((value) => value + 1);
    setFeedback(null);
    setPicked(null);
    setPickedBool(null);
    setEliminatedOptions([]);
    setHintRevealed(false);
    setInput("");
  }, [currentCloze, currentQuiz, currentRecall, currentTrueFalse, feedback, finishGame, mode, round, score, total]);

  function useQuizFiftyFifty() {
    if (!currentQuiz || feedback || eliminatedOptions.length > 0 || currentQuiz.options.length < 4) return;
    const wrongIndices = currentQuiz.options
      .map((_, index) => index)
      .filter((index) => index !== currentQuiz.answer);
    setEliminatedOptions(shuffle(wrongIndices).slice(0, 2));
  }

  function chooseMatch(pairId: string, side: "front" | "back") {
    const found = matchedRef.current;
    if (awardedRef.current || found.has(pairId)) return;
    setWrongMatchPair(null);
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
      const frontId = previous.side === "front" ? previous.id : pairId;
      const backId = previous.side === "back" ? previous.id : pairId;
      setWrongMatchPair({ frontId, backId });
      setMatchMistakes((count) => count + 1);
      setStreak(0);
      setFeedback("wrong");
      const missedCard = matchPairs.find((item) => item.id === frontId);
      if (missedCard) {
        setMissed((current) =>
          current.some((item) => item.id === `match-${missedCard.id}`)
            ? current
            : [
                ...current,
                {
                  id: `match-${missedCard.id}`,
                  prompt: missedCard.front.trim(),
                  answer: missedCard.back.trim(),
                  matchCard: missedCard,
                },
              ],
        );
      }
      return;
    }

    found.add(pairId);
    setMatched([...found]);
    setFeedback("correct");
    setScore(found.size);
    setStreak((value) => {
      const next = value + 1;
      setBestStreak((best) => Math.max(best, next));
      return next;
    });
    if (found.size === matchPairs.length) {
      finishGame(found.size, matchPairs.length, "Unir conceptos");
    }
  }

  useEffect(() => {
    if ((mode === "cloze" || mode === "recall") && !feedback && !finished) {
      textInputRef.current?.focus({ preventScroll: true });
    }
  }, [feedback, finished, mode, round]);

  useEffect(() => {
    if (!mode || finished || mode === "match") return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const targetEl = event.target as HTMLElement | null;
      const isTyping =
        targetEl?.tagName === "INPUT" ||
        targetEl?.tagName === "TEXTAREA" ||
        targetEl?.tagName === "SELECT";

      if (feedback && event.key === "Enter") {
        event.preventDefault();
        nextQuestion();
        return;
      }

      if (isTyping || feedback) return;

      if (mode === "quiz" && currentQuiz) {
        const idx = Number(event.key) - 1;
        if (idx >= 0 && idx < currentQuiz.options.length && !eliminatedOptions.includes(idx)) {
          event.preventDefault();
          answerQuiz(idx);
        }
      } else if (mode === "trueFalse" && currentTrueFalse) {
        const key = event.key.toLowerCase();
        if (key === "v" || key === "1") {
          event.preventDefault();
          answerTrueFalse(true);
        } else if (key === "f" || key === "2") {
          event.preventDefault();
          answerTrueFalse(false);
        }
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [answerQuiz, answerTrueFalse, currentQuiz, currentTrueFalse, eliminatedOptions, feedback, finished, mode, nextQuestion]);

  if (finished) {
    const canRetryMissed = Boolean(
      mode && (mode === "match" ? missed.length >= 2 : missed.length > 0),
    );
    const accuracy =
      mode === "match"
        ? Math.round((total / Math.max(1, total + matchMistakes)) * 100)
        : Math.round((score / Math.max(1, total)) * 100);
    return (
      <section className="ws-surface mx-auto max-w-2xl p-6 text-center sm:p-8">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300">
          <Trophy className="h-7 w-7" aria-hidden />
        </span>
        <p className="mt-3 text-[12px] font-medium text-muted-foreground">
          {isRetryRound ? "Repaso de fallos completado" : "Ronda completada"}
        </p>
        <p className="mt-0.5 text-[12px] text-muted-foreground">{difficultyLabel}</p>
        <h2 className="mt-1 text-[24px] font-semibold tabular-nums tracking-[-0.026em] text-foreground">
          {score} de {total} aciertos
        </h2>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          {earnedXp > 0 ? (
            <p className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-500/10 px-3 py-1 text-[12px] font-semibold tabular-nums text-amber-700 dark:text-amber-200">
              <Sparkles className="h-3.5 w-3.5" aria-hidden /> +{earnedXp} EXP
            </p>
          ) : (
            <p className="text-[12px] text-muted-foreground">
              Sigue practicando para sumar EXP.
            </p>
          )}
          <p className="inline-flex items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-3 py-1 text-[12px] font-semibold tabular-nums text-foreground">
            {accuracy}% precisión
          </p>
          {elapsedSeconds > 0 && (
            <p className="inline-flex items-center gap-1 rounded-full border border-border bg-foreground/[0.04] px-3 py-1 text-[12px] font-medium tabular-nums text-muted-foreground">
              <Clock className="h-3.5 w-3.5" aria-hidden /> {elapsedSeconds} s
            </p>
          )}
          {bestStreak >= 2 && (
            <p className="inline-flex items-center gap-1 rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-[12px] font-semibold tabular-nums text-primary">
              <Flame className="h-3.5 w-3.5" aria-hidden /> Mejor racha: {bestStreak}
            </p>
          )}
        </div>

        {missed.length > 0 && (
          <div className="mt-5 rounded-xl border border-border bg-foreground/[0.025] p-3.5 text-left">
            <p className="text-[12.5px] font-semibold text-foreground">
              Para repasar ({missed.length})
            </p>
            <ul className="mt-2 max-h-48 divide-y divide-border overflow-y-auto">
              {missed.map((item) => (
                <li key={item.id} className="py-2 text-[12.5px] leading-5">
                  <p className="font-medium text-foreground">{item.prompt}</p>
                  <p className="mt-0.5 text-muted-foreground">
                    Respuesta: <span className="font-medium text-foreground">{item.answer}</span>
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {canRetryMissed && (
            <Button onClick={startRetryMissed}>
              <RotateCcw className="h-4 w-4" aria-hidden /> Practicar fallos ({missed.length})
            </Button>
          )}
          <Button
            variant={canRetryMissed ? "secondary" : "default"}
            disabled={!mode || !GAME_MODES.some((game) => game.id === mode && canStart(game))}
            onClick={() => mode && startGame(mode)}
          >
            <RefreshCw className="h-4 w-4" aria-hidden /> Jugar otra ronda
          </Button>
          <Button variant="secondary" onClick={resetToMenu}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Elegir otro juego
          </Button>
        </div>
      </section>
    );
  }

  function renderGameHeader(title: string, progress: number, counterText: string) {
    return (
      <div className="px-1 pb-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={resetToMenu} aria-label="Cambiar juego">
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div>
              <p className="text-[11.5px] font-medium text-muted-foreground">
                Dificultad {difficultyLabel}
              </p>
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-foreground">
                {title}
              </h2>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {streak >= 2 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/12 px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-amber-700 dark:bg-amber-400/15 dark:text-amber-300">
                <Flame className="h-3 w-3" aria-hidden /> Racha ×{streak}
              </span>
            )}
            <span className="text-[12px] font-semibold tabular-nums text-muted-foreground">
              {counterText}
            </span>
          </div>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-foreground/[0.08]">
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${progress}%`, transition: `width ${progressMs}ms cubic-bezier(0.22,1,0.36,1)` }}
          />
        </div>
      </div>
    );
  }

  if (mode === "match") {
    const matchProgress = matchPairs.length > 0 ? Math.round((matched.length / matchPairs.length) * 100) : 0;
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        {renderGameHeader("Unir conceptos", matchProgress, `${matched.length} / ${matchPairs.length} parejas`)}

        <section className={cn("ws-surface", isDetailed ? "p-5" : "p-4")}>
          {isDetailed && (
            <p className="text-[12.5px] text-muted-foreground">
              Toca un concepto y después su definición. Las parejas correctas se quedan en verde.
            </p>
          )}
          <div className={cn("grid grid-cols-2 gap-2 sm:gap-3", isDetailed ? "mt-4" : "mt-1")}>
            <div className="min-w-0 space-y-2">
              <p className="text-[12px] font-semibold text-muted-foreground">
                Conceptos
              </p>
              {matchPairs.map((pair) => {
                const isMatched = matched.includes(pair.id);
                const isSelected =
                  selected?.id === pair.id && selected.side === "front";
                const isWrong = wrongMatchPair?.frontId === pair.id;
                return (
                  <button
                    key={pair.id}
                    type="button"
                    disabled={isMatched}
                    aria-pressed={isSelected}
                    onClick={() => chooseMatch(pair.id, "front")}
                    className={cn(
                      "w-full break-words rounded-lg border px-2.5 py-2 text-left text-[12.5px] font-medium leading-5 transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3.5 sm:py-2.5 sm:text-[13px]",
                      isMatched
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : isWrong
                          ? "border-rose-400/50 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                          : isSelected
                            ? "border-primary/45 bg-primary/10 text-primary"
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
              <p className="text-[12px] font-semibold text-muted-foreground">
                Definiciones
              </p>
              {matchAnswers.map((pair) => {
                const isMatched = matched.includes(pair.id);
                const isSelected =
                  selected?.id === pair.id && selected.side === "back";
                const isWrong = wrongMatchPair?.backId === pair.id;
                return (
                  <button
                    key={`answer-${pair.id}`}
                    type="button"
                    disabled={isMatched}
                    aria-pressed={isSelected}
                    onClick={() => chooseMatch(pair.id, "back")}
                    className={cn(
                      "w-full break-words rounded-lg border px-2.5 py-2 text-left text-[12.5px] leading-5 transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3.5 sm:py-2.5 sm:text-[13px]",
                      isMatched
                        ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : isWrong
                          ? "border-rose-400/50 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                          : isSelected
                            ? "border-primary/45 bg-primary/10 text-primary"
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
            <p role="status" className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4" aria-hidden /> ¡Pareja encontrada!
            </p>
          ) : null}
        </section>
      </div>
    );
  }

  if (mode === "cloze" && currentCloze) {
    const clozeProgress = cloze.length > 0 ? Math.round(((round + (feedback ? 1 : 0)) / cloze.length) * 100) : 0;
    const clozeHint = buildAnswerHint(currentCloze.answer);
    const showHint = difficulty === "easy" || (difficulty === "normal" && hintRevealed);
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        {renderGameHeader("Rellenar huecos", clozeProgress, `${round + 1} / ${cloze.length} · ${score} aciertos`)}

        <motion.section
          key={`cloze-${round}-${currentCloze.card.id}`}
          initial={allowPanelMotion ? { opacity: 0, y: 6 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: cardTransitionS, ease: [0.22, 1, 0.36, 1] }}
          className={cn("ws-surface", isDetailed ? "p-6" : "p-4 sm:p-5")}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex rounded-md bg-primary/10 px-2.5 py-0.5 text-[11.5px] font-semibold text-primary">
              Concepto
            </span>
            {difficulty === "normal" && !feedback && !hintRevealed && clozeHint && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setHintRevealed(true)}>
                <HelpCircle className="h-3.5 w-3.5" aria-hidden /> Ver pista
              </Button>
            )}
          </div>
          <h3 className="mt-3 break-words text-[20px] font-semibold leading-snug tracking-[-0.02em] text-foreground">
            {currentCloze.card.front}
          </h3>
          <p className="mt-3 break-words rounded-lg bg-foreground/[0.04] p-3 text-[14px] leading-6 text-foreground">
            {currentCloze.prompt}
          </p>
          {showHint && clozeHint && !feedback && (
            <p className="mt-2.5 text-[12px] text-muted-foreground">
              Pista: <span className="font-medium text-foreground">{clozeHint}</span>
            </p>
          )}
          <form
            className="mt-4 flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!feedback) checkCloze();
            }}
          >
            <input
              ref={textInputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              disabled={Boolean(feedback)}
              placeholder="Escribe la palabra que falta"
              aria-label="Palabra que falta"
              className="h-10 min-w-0 basis-40 flex-1 rounded-lg border border-border bg-background/80 px-3.5 text-[13.5px] text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-60"
            />
            {feedback ? (
              <Button key="next" type="button" onClick={nextQuestion}>
                Siguiente
              </Button>
            ) : (
              <Button key="check" type="submit" disabled={!input.trim()}>Comprobar</Button>
            )}
          </form>
          {difficulty === "easy" && !feedback && currentCloze.choices && currentCloze.choices.length >= 2 && (
            <div className="mt-3 space-y-1.5" role="group" aria-label="Banco de palabras">
              <p className="text-[11.5px] font-medium text-muted-foreground">
                Banco de palabras (opcional):
              </p>
              <div className="flex flex-wrap gap-1.5">
                {currentCloze.choices.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    onClick={() => {
                      setInput(choice);
                      textInputRef.current?.focus({ preventScroll: true });
                    }}
                    className={cn(
                      "rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      clozeAnswerKey(input) === clozeAnswerKey(choice)
                        ? "border-primary/45 bg-primary/10 text-primary"
                        : "border-border bg-foreground/[0.03] text-foreground hover:bg-foreground/[0.07]",
                    )}
                  >
                    {choice}
                  </button>
                ))}
              </div>
            </div>
          )}
          {feedback ? (
            <div
              className={cn(
                "mt-3 rounded-lg border px-3.5 py-2.5 text-[12.5px] font-medium",
                feedback === "correct"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-400/35 bg-amber-500/10 text-amber-800 dark:text-amber-200",
              )}
            >
              {feedback === "correct"
                ? "¡Correcto! La palabra encaja."
                : `La respuesta era «${currentCloze.answer}».`}
            </div>
          ) : null}
        </motion.section>
      </div>
    );
  }

  if (mode === "recall" && currentRecall) {
    const recallProgress = recall.length > 0 ? Math.round(((round + (feedback ? 1 : 0)) / recall.length) * 100) : 0;
    const showHint = difficulty === "easy" || (difficulty === "normal" && hintRevealed);
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        {renderGameHeader("Respuesta escrita", recallProgress, `${round + 1} / ${recall.length} · ${score} aciertos`)}

        <motion.section
          key={`recall-${round}-${currentRecall.card.id}`}
          initial={allowPanelMotion ? { opacity: 0, y: 6 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: cardTransitionS, ease: [0.22, 1, 0.36, 1] }}
          className={cn("ws-surface", isDetailed ? "p-6" : "p-4 sm:p-5")}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex rounded-md bg-primary/10 px-2.5 py-0.5 text-[11.5px] font-semibold text-primary">
              {currentRecall.reversed ? "Definición · escribe el concepto" : "Pregunta"}
            </span>
            {difficulty === "normal" && !feedback && !hintRevealed && currentRecall.hint && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setHintRevealed(true)}>
                <HelpCircle className="h-3.5 w-3.5" aria-hidden /> Ver pista
              </Button>
            )}
          </div>
          <h3 className="mt-3 break-words text-[20px] font-semibold leading-snug tracking-[-0.02em] text-foreground">
            {currentRecall.prompt}
          </h3>
          {showHint && currentRecall.hint && !feedback && (
            <p className="mt-2.5 text-[12px] text-muted-foreground">
              Pista: <span className="font-medium text-foreground">{currentRecall.hint}</span>
            </p>
          )}
          <form
            className="mt-4 flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (!feedback) checkRecall();
            }}
          >
            <input
              ref={textInputRef}
              value={input}
              onChange={(event) => setInput(event.target.value)}
              disabled={Boolean(feedback)}
              placeholder={currentRecall.reversed ? "Escribe el concepto" : "Escribe tu respuesta"}
              aria-label="Tu respuesta"
              className="h-10 min-w-0 basis-40 flex-1 rounded-lg border border-border bg-background/80 px-3.5 text-[13.5px] text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-60"
            />
            {feedback ? (
              <Button key="next" type="button" onClick={nextQuestion}>
                {round + 1 >= recall.length ? "Ver resultado" : "Siguiente"}
              </Button>
            ) : (
              <Button key="check" type="submit" disabled={!input.trim()}>Comprobar</Button>
            )}
          </form>
          {feedback ? (
            <div
              className={cn(
                "mt-3 rounded-lg border px-3.5 py-2.5 text-[12.5px] font-medium",
                feedback === "correct"
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-amber-400/35 bg-amber-500/10 text-amber-800 dark:text-amber-200",
              )}
            >
              {feedback === "correct"
                ? "¡Correcto!"
                : `La respuesta era «${currentRecall.answer}».`}
            </div>
          ) : null}
        </motion.section>
      </div>
    );
  }

  if (mode === "trueFalse" && currentTrueFalse) {
    const tfProgress = trueFalse.length > 0 ? Math.round(((round + (feedback ? 1 : 0)) / trueFalse.length) * 100) : 0;
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        {renderGameHeader("Verdadero o Falso", tfProgress, `${round + 1} / ${trueFalse.length} · ${score} aciertos`)}

        <motion.section
          key={`tf-${round}-${currentTrueFalse.card.id}`}
          initial={allowPanelMotion ? { opacity: 0, y: 6 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: cardTransitionS, ease: [0.22, 1, 0.36, 1] }}
          className={cn("ws-surface", isDetailed ? "p-6" : "p-4 sm:p-5")}
        >
          <span className="inline-flex rounded-md bg-primary/10 px-2.5 py-0.5 text-[11.5px] font-semibold text-primary">
            ¿Encaja esta respuesta?
          </span>
          <h3 className="mt-3 break-words text-[20px] font-semibold leading-snug tracking-[-0.02em] text-foreground">
            {currentTrueFalse.card.front}
          </h3>
          <p className="mt-3 break-words rounded-lg bg-foreground/[0.04] p-3.5 text-[14px] leading-6 text-foreground">
            {currentTrueFalse.statement}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2.5">
            {(
              [
                { value: true, label: "Verdadero", keyHint: "V", Icon: Check },
                { value: false, label: "Falso", keyHint: "F", Icon: X },
              ] as const
            ).map(({ value, label, keyHint, Icon }) => {
              const isCorrectChoice = value === currentTrueFalse.isTrue;
              const isPicked = pickedBool === value;
              return (
                <button
                  key={label}
                  type="button"
                  disabled={Boolean(feedback)}
                  onClick={() => answerTrueFalse(value)}
                  className={cn(
                    "flex min-h-11 items-center justify-center gap-2 rounded-xl border px-4 py-3 text-[13.5px] font-semibold transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    feedback && isCorrectChoice
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : feedback && isPicked
                        ? "border-rose-400/40 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                        : "border-transparent bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.08]",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden />
                  <span>{label}</span>
                  <span className="hidden rounded border border-current/25 px-1.5 py-0.5 text-[10px] font-medium opacity-60 sm:inline">
                    {keyHint}
                  </span>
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
                    ? "text-emerald-700 dark:text-emerald-300"
                    : "text-rose-600 dark:text-rose-300",
                )}
              >
                {feedback === "correct" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                ) : (
                  <XCircle className="h-4 w-4 shrink-0" aria-hidden />
                )}
                {feedback === "correct"
                  ? currentTrueFalse.isTrue
                    ? "¡Correcto! La respuesta coincide."
                    : `¡Correcto! La respuesta real era «${currentTrueFalse.card.back.trim()}».`
                  : `La respuesta correcta es «${currentTrueFalse.card.back.trim()}».`}
              </span>
              <Button size="sm" onClick={nextQuestion}>
                {round + 1 >= trueFalse.length ? "Ver resultado" : "Siguiente"}
              </Button>
            </div>
          ) : null}
        </motion.section>
      </div>
    );
  }

  if (mode === "quiz" && currentQuiz) {
    const quizProgress = quiz.length > 0 ? Math.round(((round + (feedback ? 1 : 0)) / quiz.length) * 100) : 0;
    const canUseFiftyFifty =
      difficulty === "easy" && !feedback && eliminatedOptions.length === 0 && currentQuiz.options.length >= 4;
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        {renderGameHeader("Quiz relámpago", quizProgress, `${round + 1} / ${quiz.length} · ${score} aciertos`)}

        <motion.section
          key={`quiz-${round}-${currentQuiz.card.id}`}
          initial={allowPanelMotion ? { opacity: 0, y: 6 } : false}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: cardTransitionS, ease: [0.22, 1, 0.36, 1] }}
          className={cn("ws-surface", isDetailed ? "p-6" : "p-4 sm:p-5")}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex rounded-md bg-primary/10 px-2.5 py-0.5 text-[11.5px] font-semibold text-primary">
              Pregunta
            </span>
            {canUseFiftyFifty && (
              <Button type="button" variant="ghost" size="sm" onClick={useQuizFiftyFifty}>
                <HelpCircle className="h-3.5 w-3.5" aria-hidden /> Descartar 2 opciones
              </Button>
            )}
          </div>
          <h3 className="mt-3 break-words text-[20px] font-semibold leading-snug tracking-[-0.02em] text-foreground">
            {currentQuiz.card.front}
          </h3>
          <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
            {currentQuiz.options.map((option, index) => {
              const isCorrect = index === currentQuiz.answer;
              const isPicked = picked === index;
              const isEliminated = eliminatedOptions.includes(index);
              return (
                <button
                  key={`${option}-${index}`}
                  type="button"
                  disabled={Boolean(feedback) || isEliminated}
                  onClick={() => answerQuiz(index)}
                  className={cn(
                    "flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-left text-[13px] leading-5 transition-colors active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isEliminated
                      ? "border-transparent bg-foreground/[0.02] text-muted-foreground/45 line-through opacity-45"
                      : feedback && isCorrect
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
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
                    ? "text-emerald-700 dark:text-emerald-300"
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
        </motion.section>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section className={cn("ws-surface", isDetailed ? "p-5" : "p-4")}>
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-foreground">
            Minijuegos de estudio
          </h2>
          <p className="text-[12px] text-muted-foreground">
            5 modos sin IA · conservan tu EXP
          </p>
        </div>

        <div className="mb-3 grid gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1 text-[13px] font-medium text-foreground">
            <label htmlFor={deckInputId}>Mazo</label>
            <select
              id={deckInputId}
              value={activeDeck}
              onChange={(event) => setDeck(event.target.value)}
              className="h-10 w-full rounded-lg border border-border bg-background/80 px-3 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {decks.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </div>
          <div className="flex min-w-0 flex-col gap-1 text-[13px] font-medium text-foreground">
            <label htmlFor={difficultyInputId}>Dificultad</label>
            <select
              id={difficultyInputId}
              value={difficulty}
              onChange={(event) => setDifficulty(event.target.value as StudyGameDifficulty)}
              className="h-10 w-full rounded-lg border border-border bg-background/80 px-3 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {Object.entries(DIFFICULTIES).map(([id, { label }]) => (
                <option key={id} value={id}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        {isDetailed && (
          <p className="mb-4 text-[12.5px] leading-5 text-muted-foreground">
            {difficultySummary}
          </p>
        )}

        <div className="grid gap-2.5 sm:grid-cols-2">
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
                  "group flex w-full min-w-0 items-start gap-3 rounded-xl border border-border bg-background/45 text-left transition-colors hover:border-foreground/15 hover:bg-foreground/[0.04] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                  isDetailed ? "p-3.5" : "p-3",
                )}
              >
                <span className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", game.badgeClass)}>
                  <Icon className="h-4 w-4" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                    <span className="min-w-0 break-words text-[14px] font-semibold tracking-[-0.015em] text-foreground sm:text-[14.5px]">
                      {game.title}
                    </span>
                    <span className="shrink-0 text-[12px] font-semibold tabular-nums text-muted-foreground">
                      {count} {unit}{count === 1 ? "" : "s"}
                    </span>
                  </span>
                  <span className="mt-1 block text-[12.5px] leading-5 text-muted-foreground">
                    {enabled ? game.description : game.unavailable}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {isDetailed && (
        <div className="flex items-center gap-2 rounded-xl border border-border bg-foreground/[0.02] px-3.5 py-2.5 text-[12px] text-muted-foreground">
          <Brain className="h-4 w-4 shrink-0 text-primary" aria-hidden />
          Las preguntas se generan al momento desde tus tarjetas; no se envían a ningún servicio externo.
        </div>
      )}
    </div>
  );
}
