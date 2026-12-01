"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Brain,
  CheckCircle2,
  Gamepad2,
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
import type { Flashcard } from "@/lib/types";
import { cn } from "@/lib/utils";

type GameMode = "quiz" | "match" | "cloze";
type Feedback = "correct" | "wrong" | null;

interface QuizRound {
  card: Flashcard;
  options: string[];
  answer: number;
}

interface MatchPair {
  id: string;
  front: string;
  back: string;
}

interface ClozeRound {
  card: Flashcard;
  prompt: string;
  answer: string;
}

const GAME_MODES: Array<{
  id: GameMode;
  title: string;
  description: string;
  icon: typeof Zap;
  badgeClass: string;
}> = [
  {
    id: "quiz",
    title: "Quiz relámpago",
    description: "Una pregunta, cuatro opciones y tu memoria a prueba.",
    icon: Zap,
    badgeClass: "bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300",
  },
  {
    id: "match",
    title: "Unir conceptos",
    description: "Empareja cada concepto con su definición antes de fallar.",
    icon: Layers,
    badgeClass: "bg-[#0066FF]/12 text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]",
  },
  {
    id: "cloze",
    title: "Rellenar huecos",
    description: "Completa la palabra que falta en la respuesta.",
    icon: PenLine,
    badgeClass: "bg-purple-500/12 text-purple-600 dark:bg-purple-400/15 dark:text-purple-300",
  },
];

function shuffle<T>(items: T[]): T[] {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const random = Math.floor(Math.random() * (index + 1));
    [next[index], next[random]] = [next[random], next[index]];
  }
  return next;
}

function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function truncate(value: string, max = 76): string {
  const clean = value.trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function buildQuiz(cards: Flashcard[]): QuizRound[] {
  return shuffle(cards)
    .slice(0, 5)
    .flatMap((card) => {
      const distractors = [
        ...new Set(
          cards
            .filter(
              (candidate) =>
                candidate.id !== card.id &&
                normalize(candidate.back) !== normalize(card.back),
            )
            .map((candidate) => candidate.back.trim()),
        ),
      ].filter(Boolean);
      const options = shuffle([
        card.back.trim(),
        ...shuffle(distractors).slice(0, 3),
      ]);
      if (options.length < 2) return [];
      return [
        {
          card,
          options,
          answer: options.indexOf(card.back.trim()),
        },
      ];
    });
}

function buildMatch(cards: Flashcard[]): MatchPair[] {
  const pairs: MatchPair[] = [];
  const usedAnswers = new Set<string>();
  for (const card of shuffle(cards)) {
    const answerKey = normalize(card.back);
    if (!answerKey || usedAnswers.has(answerKey)) continue;
    usedAnswers.add(answerKey);
    pairs.push({ id: card.id, front: card.front.trim(), back: card.back.trim() });
    if (pairs.length >= 5) break;
  }
  return pairs;
}

function buildCloze(cards: Flashcard[]): ClozeRound[] {
  return shuffle(cards)
    .slice(0, 5)
    .flatMap((card) => {
      const words = card.back.trim().split(/\s+/);
      const index = words.findIndex(
        (word) => word.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]/g, "").length >= 4,
      );
      if (index < 0) return [];
      const answer = words[index].replace(/[.,;:!?¿¡"'()]/g, "");
      if (!answer) return [];
      const prompt = words
        .map((word, wordIndex) => (wordIndex === index ? "_____" : word))
        .join(" ");
      return [{ card, prompt, answer }];
    });
}

export function StudyGames({ cards }: { cards: Flashcard[] }) {
  const { user } = useAuth();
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
  const playableCards = useMemo(
    () => cards.filter((card) => card.front.trim() && card.back.trim()),
    [cards],
  );
  const [mode, setMode] = useState<GameMode | null>(null);
  const [quiz, setQuiz] = useState<QuizRound[]>([]);
  const [cloze, setCloze] = useState<ClozeRound[]>([]);
  const [matchPairs, setMatchPairs] = useState<MatchPair[]>([]);
  const [matchAnswers, setMatchAnswers] = useState<MatchPair[]>([]);
  const [matched, setMatched] = useState<string[]>([]);
  const [selected, setSelected] = useState<{
    id: string;
    side: "front" | "back";
  } | null>(null);
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [input, setInput] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [score, setScore] = useState(0);
  const [finished, setFinished] = useState(false);
  const [earnedXp, setEarnedXp] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const awardedRef = useRef(false);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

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

  function startGame(nextMode: GameMode) {
    if (playableCards.length < 2) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    awardedRef.current = false;
    setMode(nextMode);
    setFinished(false);
    setEarnedXp(0);
    setRound(0);
    setScore(0);
    setFeedback(null);
    setPicked(null);
    setInput("");
    setMatched([]);
    setSelected(null);

    if (nextMode === "quiz") {
      setQuiz(buildQuiz(playableCards));
    } else if (nextMode === "match") {
      const pairs = buildMatch(playableCards);
      setMatchPairs(pairs);
      setMatchAnswers(shuffle(pairs));
    } else {
      setCloze(buildCloze(playableCards));
    }
  }

  function resetToMenu() {
    if (timerRef.current) clearTimeout(timerRef.current);
    setMode(null);
    setFinished(false);
    setFeedback(null);
    setPicked(null);
    setInput("");
    setMatched([]);
    setSelected(null);
    setScore(0);
    setEarnedXp(0);
    awardedRef.current = false;
  }

  function finishGame(finalScore: number, totalCount: number, label: string) {
    if (awardedRef.current) return;
    awardedRef.current = true;
    const xp = Math.max(10, 20 + Math.round((finalScore / Math.max(1, totalCount)) * 50));
    setEarnedXp(finalScore > 0 ? xp : 0);
    setFinished(true);
    if (user?.id && finalScore > 0) {
      awardXp(user.id, xp, `Minijuego: ${label}`);
    }
  }

  function answerQuiz(index: number) {
    if (!currentQuiz || feedback) return;
    const correct = index === currentQuiz.answer;
    setPicked(index);
    setFeedback(correct ? "correct" : "wrong");
    if (correct) setScore((value) => value + 1);
  }

  function nextQuiz() {
    if (!feedback) return;
    if (round + 1 >= quiz.length) {
      finishGame(score, quiz.length, "Quiz relámpago");
      return;
    }
    setRound((value) => value + 1);
    setFeedback(null);
    setPicked(null);
  }

  function checkCloze() {
    if (!currentCloze || feedback || !input.trim()) return;
    const correct = normalize(input) === normalize(currentCloze.answer);
    setFeedback(correct ? "correct" : "wrong");
    if (correct) setScore((value) => value + 1);
  }

  function nextCloze() {
    if (!feedback) return;
    if (round + 1 >= cloze.length) {
      finishGame(score, cloze.length, "Rellenar huecos");
      return;
    }
    setRound((value) => value + 1);
    setFeedback(null);
    setInput("");
  }

  function chooseMatch(pairId: string, side: "front" | "back") {
    if (finished || matched.includes(pairId)) return;
    if (!selected) {
      setSelected({ id: pairId, side });
      return;
    }
    if (selected.id === pairId && selected.side !== side) {
      const nextMatched = [...matched, pairId];
      setMatched(nextMatched);
      setSelected(null);
      setFeedback("correct");
      setScore(nextMatched.length);
      if (nextMatched.length === matchPairs.length) {
        timerRef.current = setTimeout(
          () => finishGame(nextMatched.length, matchPairs.length, "Unir conceptos"),
          450,
        );
      }
      return;
    }
    if (selected.id === pairId) {
      setSelected({ id: pairId, side });
      return;
    }
    setFeedback("wrong");
    timerRef.current = setTimeout(() => {
      setSelected(null);
      setFeedback(null);
    }, 500);
  }

  if (playableCards.length < 2) {
    return (
      <section className="app-glass rounded-2xl border border-black/[0.07] p-6 text-center dark:border-white/[0.09]">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#0066FF]/18 dark:text-[#8ab9ff]">
          <Gamepad2 className="h-6 w-6" aria-hidden />
        </span>
        <h2 className="mt-3 text-[18px] font-semibold text-slate-900 dark:text-white/95">
          Necesitas al menos 2 tarjetas
        </h2>
        <p className="mx-auto mt-1 max-w-md text-[13px] leading-5 text-slate-500 dark:text-white/55">
          Crea o genera tarjetas en un mazo y vuelve para jugar.
        </p>
      </section>
    );
  }

  if (finished) {
    return (
      <section className="app-glass mx-auto max-w-2xl rounded-2xl border border-black/[0.07] p-6 text-center sm:p-8 dark:border-white/[0.09]">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#34C759]/12 text-[#1a9e3a] dark:bg-[#34C759]/18 dark:text-[#7ee69a]">
          <Trophy className="h-7 w-7" aria-hidden />
        </span>
        <p className="mt-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400 dark:text-white/40">
          Ronda completada
        </p>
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
          <Button onClick={() => startGame(mode ?? "quiz")}>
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
      <div className="space-y-4">
        <div className="app-glass rounded-2xl border border-black/[0.07] p-4 dark:border-white/[0.09]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={resetToMenu} aria-label="Cambiar juego">
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-white/45">
                  Minijuego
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

        <section className={cn("app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]", isDetailed ? "p-5" : "p-4")}>
          {isDetailed && (
            <p className="text-[12.5px] text-slate-500 dark:text-white/55">
              Toca un concepto y después su definición. Las parejas correctas se quedan en verde.
            </p>
          )}
          <div className={cn("grid gap-3 sm:grid-cols-2", isDetailed ? "mt-4" : "mt-1")}>
            <div className="space-y-2">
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
                    onClick={() => chooseMatch(pair.id, "front")}
                    className={cn(
                      "w-full rounded-xl border px-3.5 py-2.5 text-left text-[13px] font-medium leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                      isMatched
                        ? "border-[#34C759]/35 bg-[#34C759]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                        : isSelected
                          ? "border-[#0066FF]/45 bg-[#0066FF]/10 text-[#0055d4] dark:text-[#a9ccff]"
                          : "border-black/[0.08] bg-white/75 text-slate-800 hover:border-[#0066FF]/35 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.08]",
                    )}
                  >
                    {isMatched ? <CheckCircle2 className="mr-1.5 inline h-3.5 w-3.5" aria-hidden /> : null}
                    {truncate(pair.front)}
                  </button>
                );
              })}
            </div>
            <div className="space-y-2">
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
                    onClick={() => chooseMatch(pair.id, "back")}
                    className={cn(
                      "w-full rounded-xl border px-3.5 py-2.5 text-left text-[13px] leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                      isMatched
                        ? "border-[#34C759]/35 bg-[#34C759]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                        : isSelected
                          ? "border-[#0066FF]/45 bg-[#0066FF]/10 text-[#0055d4] dark:text-[#a9ccff]"
                          : "border-black/[0.08] bg-white/75 text-slate-700 hover:border-[#0066FF]/35 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.08]",
                    )}
                  >
                    {isMatched ? <CheckCircle2 className="mr-1.5 inline h-3.5 w-3.5" aria-hidden /> : null}
                    {truncate(pair.back, 96)}
                  </button>
                );
              })}
            </div>
          </div>
          {feedback === "wrong" ? (
            <p className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-rose-600 dark:text-rose-300">
              <XCircle className="h-4 w-4" aria-hidden /> Esa definición no corresponde. Prueba otra.
            </p>
          ) : null}
          {feedback === "correct" ? (
            <p className="mt-3 flex items-center gap-1.5 text-[12px] font-medium text-[#1a7f3a] dark:text-[#7ee69a]">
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
      <div className="space-y-4">
        <div className="app-glass rounded-2xl border border-black/[0.07] p-4 dark:border-white/[0.09]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={resetToMenu} aria-label="Cambiar juego">
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-white/45">
                  Minijuego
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

        <section className={cn("app-glass mx-auto max-w-3xl rounded-2xl border border-black/[0.07] dark:border-white/[0.09]", isDetailed ? "p-6" : "p-4 sm:p-5")}>
          <span className="inline-flex rounded-full bg-[#0066FF]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]">
            Concepto
          </span>
          <h3 className="mt-3 text-[20px] font-semibold leading-snug tracking-[-0.02em] text-slate-900 dark:text-white/95">
            {currentCloze.card.front}
          </h3>
          <p className="mt-3 rounded-xl border border-black/[0.06] bg-black/[0.02] p-3.5 text-[14px] leading-6 text-slate-700 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-white/80">
            {currentCloze.prompt}
          </p>
          <form
            className="mt-4 flex flex-wrap gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (feedback) nextCloze();
              else checkCloze();
            }}
          >
            <input
              value={input}
              onChange={(event) => setInput(event.target.value)}
              disabled={Boolean(feedback)}
              placeholder="Escribe la palabra que falta"
              aria-label="Palabra que falta"
              className="h-10 min-w-[200px] flex-1 rounded-xl border border-black/[0.1] bg-white/80 px-3.5 text-[13.5px] text-slate-900 outline-none focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 disabled:opacity-60 dark:border-white/[0.12] dark:bg-white/[0.05] dark:text-white/90"
            />
            <Button type="submit" disabled={!feedback && !input.trim()}>
              {feedback ? "Siguiente" : "Comprobar"}
            </Button>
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
      <div className="space-y-4">
        <div className="app-glass rounded-2xl border border-black/[0.07] p-4 dark:border-white/[0.09]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="icon" onClick={resetToMenu} aria-label="Cambiar juego">
                <ArrowLeft className="h-4 w-4" />
              </Button>
              <div>
                <p className="text-[11px] font-medium text-slate-500 dark:text-white/45">
                  Minijuego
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

        <section className={cn("app-glass mx-auto max-w-3xl rounded-2xl border border-black/[0.07] dark:border-white/[0.09]", isDetailed ? "p-6" : "p-4 sm:p-5")}>
          <span className="inline-flex rounded-full bg-[#0066FF]/10 px-2.5 py-0.5 text-[11px] font-semibold text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]">
            Pregunta
          </span>
          <h3 className="mt-3 text-[20px] font-semibold leading-snug tracking-[-0.02em] text-slate-900 dark:text-white/95">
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
                        : "border-black/[0.08] bg-white/75 text-slate-800 hover:border-[#0066FF]/35 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.08]",
                  )}
                >
                  <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-semibold">
                    {String.fromCharCode(65 + index)}
                  </span>
                  <span className="min-w-0 flex-1">{option}</span>
                </button>
              );
            })}
          </div>
          {feedback ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/[0.06] bg-black/[0.025] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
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
              <Button size="sm" onClick={nextQuiz}>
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
      <section className={cn("app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]", isDetailed ? "p-5" : "p-4")}>
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#0066FF]/18 dark:text-[#8ab9ff]">
            <Gamepad2 className="h-5 w-5" aria-hidden />
          </span>
          <div>
            <h2 className="text-[19px] font-semibold tracking-[-0.025em] text-slate-900 dark:text-white/95">
              Minijuegos de estudio
            </h2>
            <p className="mt-0.5 max-w-xl text-[13px] leading-5 text-slate-500 dark:text-white/55">
              Juega con tus {playableCards.length} tarjetas y gana EXP en cada ronda completada.
            </p>
          </div>
        </div>
      </section>

      <div className="grid gap-3 md:grid-cols-3">
        {GAME_MODES.map((game) => {
          const Icon = game.icon;
          return (
            <button
              key={game.id}
              type="button"
              onClick={() => startGame(game.id)}
              className={cn(
                "app-glass group flex h-full flex-col justify-between rounded-2xl border border-black/[0.07] text-left transition-colors hover:border-[#0066FF]/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35 dark:border-white/[0.09] dark:hover:border-[#6ea8ff]/35",
                isDetailed ? "min-h-[180px] p-5" : "min-h-[146px] p-4",
              )}
            >
              <div>
                <span
                  className={cn(
                    "flex h-11 w-11 items-center justify-center rounded-xl",
                    game.badgeClass,
                  )}
                >
                  <Icon className="h-5 w-5" aria-hidden />
                </span>
                <h3 className="mt-3.5 text-[15.5px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white/95">
                  {game.title}
                </h3>
                <p className="mt-1 text-[12.5px] leading-5 text-slate-500 dark:text-white/55">
                  {game.description}
                </p>
              </div>
              <span className="mt-4 inline-flex items-center gap-1 text-[12px] font-semibold text-[#0066FF] dark:text-[#8ab9ff]">
                Jugar ahora <ArrowLeft className="h-3.5 w-3.5 rotate-180" aria-hidden />
              </span>
            </button>
          );
        })}
      </div>

      {isDetailed && (
        <div className="flex items-center gap-2 rounded-xl border border-black/[0.06] bg-black/[0.02] px-3.5 py-2.5 text-[12px] text-slate-500 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-white/50">
          <Brain className="h-4 w-4 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
          Las preguntas se generan al momento desde tus tarjetas; no se envían a ningún servicio externo.
        </div>
      )}
    </div>
  );
}
