"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Brain,
  CheckCircle2,
  ChevronRight,
  Eye,
  Gamepad2,
  GraduationCap,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Shuffle,
  Sparkles,
  Trash2,
  XCircle,
} from "lucide-react";

import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { usePreferences } from "@/components/preferences-provider";
import { ReviewWorkspace } from "@/components/review/review-workspace";
import type { StudyTarget } from "@/components/review/review-studio";
import { StudyGames } from "@/components/review/study-games";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import type { Flashcard, FlashcardStats, Notebook, Quiz, QuizResult } from "@/lib/types";
import { cn } from "@/lib/utils";

type Tab = "decks" | "games" | "exams";
const LAST_NOTEBOOK_KEY = "atlantium:review-last-notebook";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

function isDue(card: Flashcard, now = Date.now()): boolean {
  const due = new Date(card.due_at).getTime();
  return !Number.isFinite(due) || due <= now;
}

function learnedCount(cards: Flashcard[]): number {
  return cards.filter((card) => !isDue(card)).length;
}

function ReviewRing({
  value,
  total,
  label,
  color,
  size = 76,
  durationMs = 420,
}: {
  value: number;
  total: number;
  label: string;
  color: string;
  size?: number;
  durationMs?: number;
}) {
  const stroke = 7;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const percent = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return (
    <div className="flex items-center gap-3">
      <div className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            className="text-slate-900/[0.08] dark:text-white/10"
            stroke="currentColor"
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            stroke={color}
            strokeDasharray={circumference}
            strokeDashoffset={circumference - (percent / 100) * circumference}
            style={{
              transition:
                durationMs > 0
                  ? `stroke-dashoffset ${durationMs}ms cubic-bezier(0.22,1,0.36,1)`
                  : "none",
            }}
          />
        </svg>
        <span className="absolute inset-0 flex items-center justify-center text-[17px] font-semibold tabular-nums tracking-[-0.03em] text-slate-900 dark:text-white/95">
          {value}
        </span>
      </div>
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-white/45">
          {label}
        </p>
        <p className="mt-0.5 text-[12.5px] font-medium text-slate-600 dark:text-white/60">
          {total > 0 ? `${Math.round(percent)}% del total` : "Sin tarjetas"}
        </p>
      </div>
    </div>
  );
}

export default function ReviewPage() {
  const {
    density,
    animationLevel,
    animationSpeed,
    effectivePerformanceProfile,
    systemReducedMotion,
    navigationMotion,
    panelMotion,
  } = usePreferences();
  const isDetailed = density === "detailed";
  const allowNavMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
  );
  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );
  const navDuration = allowNavMotion ? animationDuration(0.2, animationSpeed) : 0;
  const panelDuration = allowPanelMotion ? animationDuration(0.22, animationSpeed) : 0;
  const tabIndicatorId = useId();

  const [tab, setTab] = useState<Tab>("decks");
  const [study, setStudy] = useState<StudyTarget | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [stats, setStats] = useState<FlashcardStats>({ total: 0, due: 0 });
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [notebookList, cardList, statsData] = await Promise.all([
        api.notebooks(),
        api.flashcards(),
        api.flashcardStats(),
      ]);
      setNotebooks(notebookList);
      setSelectedId((current) => {
        let remembered: string | null = null;
        try {
          remembered = window.localStorage.getItem(LAST_NOTEBOOK_KEY);
        } catch {
          remembered = null;
        }
        const fromUrl = new URLSearchParams(window.location.search).get("notebook");
        const requested = current || fromUrl || remembered;
        return notebookList.find((item) => item.id === requested)?.id ?? notebookList[0]?.id ?? "";
      });
      setCards(cardList);
      setStats(statsData);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selectedId) return;
    try {
      window.localStorage.setItem(LAST_NOTEBOOK_KEY, selectedId);
    } catch {
      /* El almacenamiento puede estar bloqueado. */
    }
  }, [selectedId]);

  const notebook = notebooks.find((item) => item.id === selectedId);
  function enterStudy(target: StudyTarget) {
    setTab(target.tab);
    setStudy(target);
  }

  if (!study) {
    return (
      <div
        className="mx-auto w-full max-w-[2200px] space-y-4 pb-10"
        data-review-view
        data-review-mode="workspace"
        data-review-density={density}
      >
        <header
          className={cn(
            "app-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
            isDetailed ? "px-5 py-4" : "px-4 py-3",
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-2">
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-[22px] font-semibold tracking-[-0.03em] text-slate-900 sm:text-[24px] dark:text-white/95">
                <Brain className="h-5 w-5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
                Repaso
              </h1>
              {isDetailed && (
                <p className="mt-0.5 text-[12.5px] text-slate-500 dark:text-white/50">
                  Tu espacio de estudio, repaso y evaluación.
                </p>
              )}
            </div>
            <label className="flex items-center gap-2 text-[12.5px] font-medium text-slate-600 dark:text-white/60">
              <span>Cuaderno</span>
              <select
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
                className="h-9 max-w-[240px] rounded-xl border border-black/[0.09] bg-white/80 px-3 text-[13px] font-medium text-slate-900 outline-none focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-white/90"
              >
                {notebooks.length === 0 && <option value="">{loading ? "Cargando…" : "Sin cuadernos"}</option>}
                {notebooks.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>
          </div>

          <div
            className="flex flex-wrap items-center gap-1 rounded-xl border border-black/[0.07] bg-black/[0.025] p-1 dark:border-white/[0.09] dark:bg-white/[0.04]"
            aria-label="Modos de estudio"
          >
            <Button
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-slate-700 hover:bg-white hover:text-slate-900 dark:text-white/75 dark:hover:bg-white/[0.1] dark:hover:text-white"
              onClick={() => enterStudy({ tab: "decks" })}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden /> Mazos
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-slate-700 hover:bg-white hover:text-slate-900 dark:text-white/75 dark:hover:bg-white/[0.1] dark:hover:text-white"
              onClick={() => enterStudy({ tab: "games" })}
            >
              <Gamepad2 className="h-3.5 w-3.5" aria-hidden /> Minijuegos
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5 rounded-lg px-2.5 text-[12px] font-medium text-slate-700 hover:bg-white hover:text-slate-900 dark:text-white/75 dark:hover:bg-white/[0.1] dark:hover:text-white"
              onClick={() => enterStudy({ tab: "exams" })}
            >
              <GraduationCap className="h-3.5 w-3.5" aria-hidden /> Modo examen
            </Button>
          </div>
        </header>

        {notice && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-amber-300/40 bg-amber-500/10 px-4 py-2.5 text-[12.5px] text-amber-800 dark:border-amber-400/25 dark:text-amber-200"
          >
            <span className="min-w-0 flex-1">{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label="Cerrar aviso">
              <XCircle className="h-4 w-4 opacity-70" />
            </button>
          </div>
        )}

        <AnimatePresence mode="wait" initial={false}>
          {notebook && (
            <motion.div
              key={notebook.id}
              initial={allowPanelMotion ? { opacity: 0, x: 8 } : false}
              animate={{ opacity: 1, x: 0 }}
              exit={allowPanelMotion ? { opacity: 0, x: -8 } : { opacity: 1 }}
              transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
            >
              <ReviewWorkspace
                notebook={notebook}
                cards={cards}
                onNotebookChanged={(updated) =>
                  setNotebooks((list) =>
                    list.map((item) => (item.id === updated.id ? updated : item)),
                  )
                }
                onMaterialChanged={() => load(true)}
                onStudy={enterStudy}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {!loading && !notebook && (
          <p className="app-glass rounded-2xl border border-black/[0.07] p-5 text-[13.5px] text-slate-600 dark:border-white/[0.09] dark:text-white/70">
            Crea un{" "}
            <Link className="font-medium text-[#0066FF] underline dark:text-[#8ab9ff]" href="/notebooks">
              cuaderno
            </Link>{" "}
            para consultar sus fuentes.
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      className="mx-auto w-full max-w-[2200px] space-y-4 pb-10"
      data-review-view
      data-review-mode="study"
      data-review-density={density}
    >
      <header
        className={cn(
          "app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
          isDetailed ? "px-5 py-4" : "px-4 py-3",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              className="h-9 gap-1.5 rounded-xl px-2.5 text-[12.5px] text-slate-600 hover:text-slate-900 dark:text-white/70 dark:hover:text-white"
              onClick={() => {
                setStudy(null);
                setNotice(null);
              }}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden /> Volver al cuaderno
            </Button>
            <div className="hidden h-5 w-px bg-black/[0.08] sm:block dark:bg-white/[0.1]" aria-hidden />
            <div className="min-w-0">
              <h1 className="flex items-center gap-2 text-[20px] font-semibold tracking-[-0.03em] text-slate-900 sm:text-[22px] dark:text-white/95">
                <Brain className="h-5 w-5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
                Repaso
              </h1>
              {isDetailed && (
                <p className="text-[12px] text-slate-500 dark:text-white/50">
                  Abre un mazo y decide cuándo repasar cada tarjeta.
                </p>
              )}
            </div>
          </div>

          <div
            className="flex flex-wrap items-center gap-1 rounded-xl border border-black/[0.07] bg-black/[0.03] p-1 dark:border-white/[0.09] dark:bg-white/[0.05]"
            role="group"
            aria-label="Secciones de repaso"
          >
            {(
              [
                { id: "decks", label: "Mazos", icon: Layers },
                { id: "games", label: "Minijuegos", icon: Gamepad2 },
                { id: "exams", label: "Modo examen", icon: GraduationCap },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                aria-pressed={tab === id}
                className={cn(
                  "relative isolate flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                  tab === id
                    ? "text-slate-900 dark:text-white"
                    : "text-slate-500 hover:text-slate-800 dark:text-white/55 dark:hover:text-white/85",
                )}
              >
                {tab === id && (
                  <motion.span
                    layoutId={tabIndicatorId}
                    initial={false}
                    transition={{ duration: navDuration, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute inset-0 -z-10 rounded-lg bg-white shadow-sm dark:bg-white/15"
                  />
                )}
                <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {notice && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-xl border border-amber-300/40 bg-amber-500/10 px-4 py-2.5 text-[12.5px] text-amber-800 dark:border-amber-400/25 dark:text-amber-200"
        >
          <span className="min-w-0 flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Cerrar aviso">
            <XCircle className="h-4 w-4 opacity-70" />
          </button>
        </div>
      )}

      {tab === "decks" ? (
        <DecksView
          notebooks={notebooks}
          cards={cards}
          stats={stats}
          loading={loading}
          busy={busy}
          setBusy={setBusy}
          notify={setNotice}
          reload={load}
          initialTarget={study.tab === "decks" ? study : undefined}
        />
      ) : tab === "games" ? (
        <StudyGames cards={cards} />
      ) : (
        <ExamsTab
          initialId={study.tab === "exams" ? study.id : undefined}
          notebooks={notebooks}
          notify={setNotice}
          busy={busy}
          setBusy={setBusy}
        />
      )}
    </div>
  );
}

function DecksView({
  notebooks,
  cards,
  stats,
  loading,
  busy,
  setBusy,
  notify,
  reload,
  initialTarget,
}: {
  notebooks: Notebook[];
  cards: Flashcard[];
  stats: FlashcardStats;
  loading: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
  notify: (message: string | null) => void;
  reload: (silent?: boolean) => Promise<void>;
  initialTarget?: StudyTarget;
}) {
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
  const flipMs = allowPanelMotion ? Math.round(animationDuration(380, animationSpeed)) : 0;
  const barMs = allowPanelMotion ? Math.round(animationDuration(360, animationSpeed)) : 0;

  const [activeDeck, setActiveDeck] = useState<string | null>(initialTarget?.id ?? null);
  const [dueOnly, setDueOnly] = useState(!initialTarget?.id);
  const [queue, setQueue] = useState<Flashcard[]>(() => cards.filter((card) =>
    card.notebook_id === initialTarget?.id &&
    (!initialTarget.cardIds || initialTarget.cardIds.includes(card.id)),
  ));
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [front, setFront] = useState("");
  const [back, setBack] = useState("");
  const [generateNotebook, setGenerateNotebook] = useState(notebooks[0]?.id ?? "");
  const [adding, setAdding] = useState(false);
  const [deckToDelete, setDeckToDelete] = useState<string | null>(null);
  const [deletingDeck, setDeletingDeck] = useState(false);
  const [sessionStats, setSessionStats] = useState({ again: 0, hard: 0, good: 0, easy: 0 });

  useEffect(() => {
    if (!generateNotebook && notebooks[0]) setGenerateNotebook(notebooks[0].id);
  }, [generateNotebook, notebooks]);

  const decks = useMemo(() => {
    const list = [
      {
        id: "all",
        name: "Todos los mazos",
        color: "#0066FF",
        cards,
      },
      ...notebooks.map((notebook) => ({
        id: notebook.id,
        name: notebook.title,
        color: notebook.color || "#AF52DE",
        cards: cards.filter((card) => card.notebook_id === notebook.id),
      })),
    ];
    const withoutNotebook = cards.filter((card) => !card.notebook_id);
    if (withoutNotebook.length > 0) {
      list.push({
        id: "none",
        name: "Sin cuaderno",
        color: "#8E8E93",
        cards: withoutNotebook,
      });
    }
    return list;
  }, [cards, notebooks]);

  // El recuento de cada mazo recorre todas sus tarjetas dos veces. Se calcula
  // una sola vez por cambio de mazos y no en cada render (al girar la tarjeta,
  // escribir en el formulario o abrir un dialogo), que es lo que hacia lenta
  // la navegacion entre pestanas cuando hay muchos mazos.
  const deckStats = useMemo(() => {
    const map = new Map<string, { due: number; learned: number; percent: number }>();
    for (const deck of decks) {
      const learnedCountForDeck = learnedCount(deck.cards);
      const due = deck.cards.filter((card) => isDue(card)).length;
      const percent =
        deck.cards.length > 0 ? (learnedCountForDeck / deck.cards.length) * 100 : 0;
      map.set(deck.id, { due, learned: learnedCountForDeck, percent });
    }
    return map;
  }, [decks]);

  const activeDeckData = decks.find((deck) => deck.id === activeDeck) ?? null;

  const learned = Math.max(0, stats.total - stats.due);
  const duePercent = stats.total > 0 ? (stats.due / stats.total) * 100 : 0;

  function openDeck(deckId: string, onlyDue = dueOnly) {
    const deck = decks.find((item) => item.id === deckId);
    if (!deck) return;
    const source = onlyDue ? deck.cards.filter((card) => isDue(card)) : deck.cards;
    setActiveDeck(deckId);
    setDueOnly(onlyDue);
    setQueue(source);
    setIndex(0);
    setFlipped(false);
    setSessionStats({ again: 0, hard: 0, good: 0, easy: 0 });
  }

  function shuffleQueue() {
    setQueue((previous) => {
      const next = [...previous];
      for (let index = next.length - 1; index > 0; index -= 1) {
        const random = Math.floor(Math.random() * (index + 1));
        [next[index], next[random]] = [next[random], next[index]];
      }
      return next;
    });
    setIndex(0);
    setFlipped(false);
  }

  async function deleteDeck(deckId: string) {
    const deck = decks.find((item) => item.id === deckId);
    if (!deck || deck.id === "all" || deletingDeck) return;
    setDeletingDeck(true);
    try {
      await Promise.all(deck.cards.map((card) => api.deleteFlashcard(card.id)));
      setDeckToDelete(null);
      if (activeDeck === deckId) setActiveDeck(null);
      notify(
        `${deck.cards.length} tarjeta${deck.cards.length === 1 ? "" : "s"} eliminada${
          deck.cards.length === 1 ? "" : "s"
        } de «${deck.name}».`,
      );
      await reload(true);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setDeletingDeck(false);
    }
  }

  function changeDueOnly(value: boolean) {
    if (!activeDeck) return;
    openDeck(activeDeck, value);
  }

  async function review(quality: number) {
    const current = queue[index];
    if (!current || sessionBusy) return;
    setSessionBusy(true);
    setSessionStats((previous) => ({
      again: previous.again + (quality === 1 ? 1 : 0),
      hard: previous.hard + (quality === 3 ? 1 : 0),
      good: previous.good + (quality === 4 ? 1 : 0),
      easy: previous.easy + (quality === 5 ? 1 : 0),
    }));
    try {
      const result = await api.reviewFlashcard(current.id, quality);
      setQueue((previous) => {
        const next = previous.map((card) => (card.id === current.id ? result.card : card));
        return quality < 3 ? [...next, result.card] : next;
      });
      setFlipped(false);
      setIndex((value) => value + 1);
      const updatedStats = await api.flashcardStats();
      notify(null);
      await reload(true);
      if (updatedStats.total === 0) setActiveDeck(null);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setSessionBusy(false);
    }
  }

  useEffect(() => {
    if (!activeDeckData) return;
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT") {
        return;
      }
      if (event.code === "Space" || event.key === "Enter") {
        event.preventDefault();
        setFlipped((value) => !value);
        return;
      }
      if (!flipped || sessionBusy) return;
      const quality = event.key === "1" ? 1 : event.key === "2" ? 3 : event.key === "3" ? 4 : event.key === "4" ? 5 : null;
      if (quality !== null) {
        event.preventDefault();
        void review(quality);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeDeckData, flipped, sessionBusy, queue, index]);

  async function removeCard(id: string) {
    if (!window.confirm("¿Eliminar esta tarjeta?")) return;
    try {
      await api.deleteFlashcard(id);
      setQueue((previous) => previous.filter((card) => card.id !== id));
      await reload(true);
    } catch (error) {
      notify(errorMessage(error));
    }
  }

  async function generate() {
    if (!generateNotebook) {
      notify("Primero crea un cuaderno con apuntes.");
      return;
    }
    setBusy(true);
    notify(null);
    try {
      const result = await api.generateFlashcards(generateNotebook);
      notify(
        `${result.created} tarjetas creadas${
          result.source === "heuristic" ? " (modo local, sin IA)" : " con IA"
        }.`,
      );
      await reload(true);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function addCard() {
    if (!front.trim() || !back.trim()) {
      notify("Escribe la pregunta y la respuesta.");
      return;
    }
    setAdding(true);
    try {
      await api.createFlashcard({
        front: front.trim(),
        back: back.trim(),
        notebook_id: generateNotebook || null,
      });
      setFront("");
      setBack("");
      notify("Tarjeta añadida.");
      await reload(true);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setAdding(false);
    }
  }

  if (activeDeckData) {
    const current = queue[index] ?? null;
    const progress = queue.length > 0 ? Math.round((index / queue.length) * 100) : 0;
    return (
      <div className="space-y-4">
        <section
          className={cn(
            "app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
            isDetailed ? "p-4 sm:p-5" : "p-3.5 sm:p-4",
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveDeck(null)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-black/[0.05] hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35 dark:text-white/60 dark:hover:bg-white/10 dark:hover:text-white"
                aria-label="Volver a los mazos"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-500 dark:text-white/45">
                  Sesión de repaso
                </p>
                <h2 className="truncate text-[18px] font-semibold tracking-[-0.025em] text-slate-900 dark:text-white/95">
                  {activeDeckData.name}
                </h2>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex rounded-xl border border-black/[0.08] bg-black/[0.03] p-0.5 dark:border-white/[0.1] dark:bg-white/[0.05]">
                <button
                  type="button"
                  onClick={() => changeDueOnly(true)}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition-colors",
                    dueOnly
                      ? "bg-white text-slate-900 shadow-sm dark:bg-white/15 dark:text-white"
                      : "text-slate-500 hover:text-slate-800 dark:text-white/55 dark:hover:text-white",
                  )}
                >
                  Pendientes
                </button>
                <button
                  type="button"
                  onClick={() => changeDueOnly(false)}
                  className={cn(
                    "rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition-colors",
                    !dueOnly
                      ? "bg-white text-slate-900 shadow-sm dark:bg-white/15 dark:text-white"
                      : "text-slate-500 hover:text-slate-800 dark:text-white/55 dark:hover:text-white",
                  )}
                >
                  Todas
                </button>
              </div>
              <Button variant="ghost" size="icon" onClick={shuffleQueue} aria-label="Barajar tarjetas" title="Barajar">
                <Shuffle className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="icon" onClick={() => openDeck(activeDeckData.id)} aria-label="Reiniciar sesión" title="Reiniciar">
                <RotateCcw className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="mt-3.5 flex items-center gap-3">
            <span className="text-[12px] font-semibold tabular-nums text-slate-700 dark:text-white/75">
              {Math.min(index, queue.length)} de {queue.length}
            </span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-900/[0.08] dark:bg-white/10">
              <div
                className="h-full rounded-full bg-[#0066FF]"
                style={{
                  width: `${progress}%`,
                  transition: barMs > 0 ? `width ${barMs}ms cubic-bezier(0.22,1,0.36,1)` : "none",
                }}
              />
            </div>
            <span className="text-[12px] font-medium tabular-nums text-slate-500 dark:text-white/50">
              {progress}%
            </span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
            <span className="rounded-full bg-rose-500/10 px-2.5 py-0.5 text-rose-700 dark:text-rose-300">
              Otra vez {sessionStats.again}
            </span>
            <span className="rounded-full bg-amber-500/10 px-2.5 py-0.5 text-amber-800 dark:text-amber-300">
              Difícil {sessionStats.hard}
            </span>
            <span className="rounded-full bg-[#0066FF]/10 px-2.5 py-0.5 text-[#0066FF] dark:text-[#8ab9ff]">
              Bien {sessionStats.good}
            </span>
            <span className="rounded-full bg-[#34C759]/10 px-2.5 py-0.5 text-[#1a9e3a] dark:text-[#7ee69a]">
              Fácil {sessionStats.easy}
            </span>
          </div>
        </section>

        {queue.length === 0 ? (
          <section className="app-glass mx-auto max-w-2xl rounded-2xl border border-black/[0.07] p-6 text-center md:p-8 dark:border-white/[0.09]">
            <CheckCircle2 className="mx-auto h-10 w-10 text-[#34C759]" aria-hidden />
            <h3 className="mt-3 text-[18px] font-semibold text-slate-900 dark:text-white/95">
              {dueOnly ? "No quedan tarjetas pendientes" : "Este mazo está vacío"}
            </h3>
            <p className="mt-1 text-[13px] text-slate-500 dark:text-white/55">
              {dueOnly
                ? "Cambia a «Todas» para repasar también las que ya están aprendidas."
                : "Genera tarjetas desde un cuaderno o añade una manualmente."}
            </p>
            <Button className="mt-4" variant="secondary" onClick={() => setActiveDeck(null)}>
              <ArrowLeft className="h-4 w-4" aria-hidden /> Volver a los mazos
            </Button>
          </section>
        ) : index >= queue.length ? (
          <section className="app-glass mx-auto max-w-2xl rounded-2xl border border-black/[0.07] p-6 text-center md:p-8 dark:border-white/[0.09]">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#34C759]/12 text-[#1a9e3a] dark:bg-[#34C759]/18 dark:text-[#7ee69a]">
              <CheckCircle2 className="h-7 w-7" aria-hidden />
            </span>
            <h3 className="mt-3 text-[20px] font-semibold tracking-[-0.03em] text-slate-900 dark:text-white/95">
              Sesión completada
            </h3>
            <p className="mt-1 text-[13px] text-slate-500 dark:text-white/55">
              Has repasado {queue.length} tarjeta{queue.length === 1 ? "" : "s"}. El repaso espaciado
              volverá a traerlas en el momento adecuado.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Button variant="secondary" onClick={() => openDeck(activeDeckData.id)}>
                <RotateCcw className="h-4 w-4" aria-hidden /> Repetir
              </Button>
              <Button onClick={() => setActiveDeck(null)}>Volver a los mazos</Button>
            </div>
          </section>
        ) : current ? (
          <section className="app-glass mx-auto max-w-4xl rounded-2xl border border-black/[0.07] p-4 sm:p-6 lg:p-8 dark:border-white/[0.09]">
            <div className="flex items-center justify-between gap-3">
              <Badge variant="secondary" className="rounded-full px-2.5 py-0.5 text-[11px] font-medium">
                Tarjeta {index + 1} de {queue.length}
              </Badge>
              <button
                type="button"
                onClick={() => void removeCard(current.id)}
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-500/10 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/35 dark:text-white/40 dark:hover:text-rose-300"
                aria-label="Eliminar tarjeta actual"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>

            <div className="mx-auto mt-5 max-w-3xl [perspective:1400px]">
              <button
                type="button"
                onClick={() => setFlipped((value) => !value)}
                className="group relative min-h-[280px] w-full rounded-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/40 [transform-style:preserve-3d] sm:min-h-[340px]"
                style={{
                  transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)",
                  transition:
                    flipMs > 0
                      ? `transform ${flipMs}ms cubic-bezier(0.22,1,0.36,1)`
                      : "none",
                }}
                aria-label={flipped ? "Ver pregunta" : "Ver respuesta"}
              >
                <span className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl border border-black/[0.08] bg-white/90 p-6 text-center shadow-sm [backface-visibility:hidden] sm:p-10 dark:border-white/[0.1] dark:bg-white/[0.05]">
                  <span className="rounded-full bg-[#0066FF]/10 px-3 py-1 text-[11px] font-semibold text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]">
                    Pregunta
                  </span>
                  <span className="mt-5 whitespace-pre-wrap text-[22px] font-semibold leading-snug tracking-[-0.025em] text-slate-900 sm:text-[28px] dark:text-white/95">
                    {current.front}
                  </span>
                  <span className="mt-6 text-[12px] text-slate-400 dark:text-white/40">
                    Toca la tarjeta o pulsa Espacio para ver la respuesta
                  </span>
                </span>
                <span className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl border border-[#0066FF]/25 bg-[#0066FF]/[0.05] p-6 text-center shadow-sm [backface-visibility:hidden] [transform:rotateY(180deg)] sm:p-10 dark:border-[#6ea8ff]/30 dark:bg-[#0066FF]/12">
                  <span className="rounded-full bg-[#0066FF]/12 px-3 py-1 text-[11px] font-semibold text-[#0066FF] dark:bg-[#6ea8ff]/20 dark:text-[#8ab9ff]">
                    Respuesta
                  </span>
                  <span className="mt-5 whitespace-pre-wrap text-[20px] font-medium leading-relaxed text-slate-900 sm:text-[24px] dark:text-white/95">
                    {current.back}
                  </span>
                  <span className="mt-6 text-[12px] text-slate-500 dark:text-white/45">
                    ¿Qué tan bien la recordabas?
                  </span>
                </span>
              </button>
            </div>

            <div className="mx-auto mt-5 flex max-w-3xl justify-center">
              <Button
                type="button"
                variant={flipped ? "secondary" : "default"}
                onClick={() => setFlipped((value) => !value)}
                className="min-w-[200px] gap-2 rounded-xl"
              >
                <Eye className="h-4 w-4" aria-hidden />
                {flipped ? "Ver pregunta" : "Mostrar respuesta"}
              </Button>
            </div>

            {flipped && (
              <div className="mx-auto mt-5 max-w-3xl rounded-2xl border border-black/[0.07] bg-black/[0.02] p-3.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                {isDetailed && (
                  <p className="mb-2.5 text-center text-[12px] font-medium text-slate-600 dark:text-white/60">
                    ¿Qué tan bien lo recordaste?
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Button
                    variant="secondary"
                    onClick={() => void review(1)}
                    disabled={sessionBusy}
                    className="h-10 gap-2 rounded-xl border border-black/[0.07] bg-white/85 text-slate-800 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/90"
                  >
                    <span className="h-2 w-2 rounded-full bg-rose-500" aria-hidden />
                    <span>Otra vez</span>
                    <span className="rounded bg-black/[0.06] px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-white/10 dark:text-white/55">
                      1
                    </span>
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => void review(3)}
                    disabled={sessionBusy}
                    className="h-10 gap-2 rounded-xl border border-black/[0.07] bg-white/85 text-slate-800 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/90"
                  >
                    <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
                    <span>Difícil</span>
                    <span className="rounded bg-black/[0.06] px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-white/10 dark:text-white/55">
                      2
                    </span>
                  </Button>
                  <Button
                    onClick={() => void review(4)}
                    disabled={sessionBusy}
                    className="h-10 gap-2 rounded-xl"
                  >
                    <span className="h-2 w-2 rounded-full bg-white/90" aria-hidden />
                    <span>Bien</span>
                    <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px]">
                      3
                    </span>
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => void review(5)}
                    disabled={sessionBusy}
                    className="h-10 gap-2 rounded-xl border border-black/[0.07] bg-white/85 text-slate-800 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/90"
                  >
                    <span className="h-2 w-2 rounded-full bg-[#34C759]" aria-hidden />
                    <span>Fácil</span>
                    <span className="rounded bg-black/[0.06] px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-white/10 dark:text-white/55">
                      4
                    </span>
                  </Button>
                </div>
              </div>
            )}
            {isDetailed && (
              <p className="mt-4 text-center text-[11.5px] text-slate-400 dark:text-white/40">
                Espacio para girar · 1–4 para valorar · SM-2 calcula la próxima fecha según tu respuesta.
              </p>
            )}
          </section>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <section
        className={cn(
          "app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
          isDetailed ? "p-5" : "p-4",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-400 dark:text-white/40">
              Tu progreso
            </p>
            <h2 className="mt-1 text-[20px] font-semibold tracking-[-0.025em] text-slate-900 dark:text-white/95">
              {stats.total} tarjeta{stats.total === 1 ? "" : "s"} en total
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-6">
            <ReviewRing value={learned} total={stats.total} label="Aprendidas" color="#34C759" durationMs={barMs} />
            <ReviewRing value={stats.due} total={stats.total} label="Para repasar" color="#FF9500" durationMs={barMs} />
          </div>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-900/[0.07] dark:bg-white/10">
          <div
            className="h-full rounded-full bg-[#0066FF]"
            style={{
              width: `${100 - duePercent}%`,
              transition: barMs > 0 ? `width ${barMs}ms cubic-bezier(0.22,1,0.36,1)` : "none",
            }}
          />
        </div>
      </section>

      <section
        className={cn(
          "app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
          isDetailed ? "p-5" : "p-4",
        )}
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-400 dark:text-white/40">
              Mazos
            </p>
            <h2 className="mt-0.5 text-[18px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white/95">
              Elige un mazo para empezar
            </h2>
          </div>
          <span className="text-[12px] font-medium text-slate-500 dark:text-white/45">
            {decks.length} mazo{decks.length === 1 ? "" : "s"}
          </span>
        </div>

        {loading ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {[0, 1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-44 animate-pulse rounded-2xl border border-black/[0.07] bg-black/[0.03] dark:border-white/[0.08] dark:bg-white/[0.03]"
              />
            ))}
          </div>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {decks.map((deck) => {
              const {
                due: deckDue,
                learned: deckLearned,
                percent,
              } = deckStats.get(deck.id) ?? { due: 0, learned: 0, percent: 0 };
              return (
                <div
                  key={deck.id}
                  data-review-deck-card
                  className={cn(
                    "group relative flex h-full flex-col overflow-hidden rounded-2xl border border-black/[0.08] bg-white/75 transition-colors hover:border-[#0066FF]/35 hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.04] dark:hover:border-[#6ea8ff]/35 dark:hover:bg-white/[0.07]",
                    isDetailed ? "min-h-[184px]" : "min-h-[152px]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => openDeck(deck.id)}
                    className={cn(
                      "relative flex h-full w-full flex-1 flex-col justify-between text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0066FF]/40",
                      isDetailed ? "p-4 pr-11" : "p-3.5 pr-11",
                    )}
                  >
                    <div>
                      <span className="flex items-center justify-between gap-2">
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
                          style={{ backgroundColor: deck.color }}
                        >
                          <Layers className="h-4 w-4" aria-hidden />
                        </span>
                        <span className="rounded-full border border-black/[0.07] bg-black/[0.03] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-slate-600 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/60">
                          {deck.cards.length} tarjeta{deck.cards.length === 1 ? "" : "s"}
                        </span>
                      </span>
                      <span className="mt-3.5 line-clamp-2 block min-h-[2.5rem] text-[15px] font-semibold leading-5 tracking-[-0.015em] text-slate-900 dark:text-white/95">
                        {deck.name}
                      </span>
                    </div>

                    <div className="mt-3">
                      <span className="flex items-center justify-between gap-2 text-[11.5px] font-medium tabular-nums">
                        <span className="text-[#1a9e3a] dark:text-[#7ee69a]">
                          {deckLearned} aprendida{deckLearned === 1 ? "" : "s"}
                        </span>
                        <span className="text-[#c27400] dark:text-[#ffc266]">
                          {deckDue} pendiente{deckDue === 1 ? "" : "s"}
                        </span>
                      </span>
                      <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-slate-900/[0.08] dark:bg-white/10">
                        <span
                          className="block h-full rounded-full"
                          style={{
                            width: `${percent}%`,
                            backgroundColor: deck.color,
                            transition: barMs > 0 ? `width ${barMs}ms cubic-bezier(0.22,1,0.36,1)` : "none",
                          }}
                        />
                      </span>
                      <span className="mt-2.5 flex items-center justify-end text-[11.5px] font-semibold text-[#0066FF] dark:text-[#8ab9ff]">
                        Abrir mazo
                        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                      </span>
                    </div>
                  </button>

                  {deck.id !== "all" && deck.cards.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDeckToDelete(deck.id)}
                      className="absolute right-3 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-lg bg-white/80 text-slate-400 opacity-100 transition-colors hover:bg-rose-500/10 hover:text-rose-600 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/35 sm:opacity-0 sm:group-hover:opacity-100 dark:bg-black/30 dark:text-white/40 dark:hover:text-rose-300"
                      title={`Eliminar las tarjetas de ${deck.name}`}
                      aria-label={`Eliminar el mazo ${deck.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}

                  {deckToDelete === deck.id && (
                    <div className="absolute inset-0 z-20 flex flex-col justify-center gap-3 bg-white/95 p-4 backdrop-blur-xl dark:bg-[#0b0f18]/95">
                      <p className="text-[13px] font-semibold text-slate-900 dark:text-white/90">
                        ¿Eliminar el mazo «{deck.name}»?
                      </p>
                      <p className="text-[11.5px] leading-4 text-slate-500 dark:text-white/55">
                        Se borrarán sus {deck.cards.length} tarjeta
                        {deck.cards.length === 1 ? "" : "s"} y su progreso de repaso. El cuaderno de
                        apuntes no se elimina.
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="destructive"
                          className="h-8 px-3 text-[12px]"
                          onClick={() => void deleteDeck(deck.id)}
                          disabled={deletingDeck}
                        >
                          {deletingDeck ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                          Eliminar
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 px-3 text-[12px]"
                          onClick={() => setDeckToDelete(null)}
                          disabled={deletingDeck}
                        >
                          Cancelar
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="grid gap-3 lg:grid-cols-2">
        <div
          className={cn(
            "app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
            isDetailed ? "p-5" : "p-4",
          )}
        >
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-slate-900 dark:text-white/95">
            <Sparkles className="h-4 w-4 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden /> Generar desde un cuaderno
          </h2>
          {isDetailed && (
            <p className="mt-1 text-[12px] leading-5 text-slate-500 dark:text-white/50">
              La IA crea las tarjetas; si no hay modelo configurado, se extraen del texto del cuaderno.
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <select
              value={generateNotebook}
              onChange={(event) => setGenerateNotebook(event.target.value)}
              className="h-9 min-w-0 flex-1 rounded-xl border border-black/[0.1] bg-white/80 px-3 text-[13px] text-slate-900 outline-none focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-white/90"
              aria-label="Cuaderno de origen"
            >
              <option value="">Selecciona un cuaderno</option>
              {notebooks.map((notebook) => (
                <option key={notebook.id} value={notebook.id}>
                  {notebook.title}
                </option>
              ))}
            </select>
            <Button onClick={() => void generate()} disabled={busy || !generateNotebook} className="shrink-0">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Generar
            </Button>
          </div>
        </div>

        <div
          className={cn(
            "app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
            isDetailed ? "p-5" : "p-4",
          )}
        >
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-slate-900 dark:text-white/95">
            <Plus className="h-4 w-4 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden /> Añadir tarjeta manual
          </h2>
          <div className="mt-3 space-y-2">
            <Input
              value={front}
              onChange={(event) => setFront(event.target.value)}
              placeholder="Pregunta o concepto"
              aria-label="Pregunta de la tarjeta"
            />
            <textarea
              value={back}
              onChange={(event) => setBack(event.target.value)}
              placeholder="Respuesta o definición"
              className="min-h-[72px] w-full rounded-xl border border-black/[0.1] bg-white/80 px-3 py-2 text-[13px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-white/90 dark:placeholder:text-white/35"
              aria-label="Respuesta de la tarjeta"
            />
            <Button onClick={() => void addCard()} disabled={adding} className="w-full">
              {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              Añadir al mazo
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}

// --------------------------------------------------------------------------- //
// Modo examen
// --------------------------------------------------------------------------- //
function ExamsTab({
  notebooks,
  initialId,
  notify,
  busy,
  setBusy,
}: {
  notebooks: Notebook[];
  initialId?: string;
  notify: (message: string | null) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const { density } = usePreferences();
  const isDetailed = density === "detailed";
  const [notebookId, setNotebookId] = useState(notebooks[0]?.id ?? "");
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const pendingQuiz = useRef(initialId);
  const [active, setActive] = useState<Quiz | null>(null);
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<QuizResult | null>(null);

  useEffect(() => {
    if (!notebookId && notebooks[0]) setNotebookId(notebooks[0].id);
  }, [notebookId, notebooks]);

  const load = useCallback(async () => {
    try {
      const quizList = await api.quizzes();
      setQuizzes(quizList);
      if (pendingQuiz.current) {
        const quiz = quizList.find((item) => item.id === pendingQuiz.current);
        pendingQuiz.current = undefined;
        if (quiz) {
          setActive(quiz);
          setAnswers(quiz.questions.map(() => -1));
        }
      }
    } catch (error) {
      notify(errorMessage(error));
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const answered = useMemo(
    () => answers.filter((answer) => typeof answer === "number" && answer >= 0).length,
    [answers],
  );

  async function generate() {
    if (!notebookId) {
      notify("Primero crea un cuaderno con apuntes.");
      return;
    }
    setBusy(true);
    notify(null);
    try {
      const quiz = await api.generateQuiz(notebookId);
      setActive(quiz);
      setAnswers(new Array(quiz.questions.length).fill(-1));
      setResult(null);
      await load();
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!active) return;
    if (answered < active.questions.length) {
      notify("Responde todas las preguntas antes de corregir.");
      return;
    }
    setBusy(true);
    try {
      const graded = await api.submitQuiz(active.id, answers);
      setResult(graded);
      setActive(graded.quiz);
      notify(null);
      await load();
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function removeQuiz(id: string) {
    if (!window.confirm("¿Eliminar este examen y su resultado?")) return;
    try {
      await api.deleteQuiz(id);
      if (active?.id === id) {
        setActive(null);
        setResult(null);
      }
      await load();
    } catch (error) {
      notify(errorMessage(error));
    }
  }

  return (
    <div className="space-y-4">
      <section
        className={cn(
          "app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
          isDetailed ? "p-5" : "p-4",
        )}
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-[220px] flex-1 text-[12.5px]">
            <span className="mb-1 block font-medium text-slate-600 dark:text-white/55">
              Cuaderno para el examen
            </span>
            <select
              value={notebookId}
              onChange={(event) => setNotebookId(event.target.value)}
              className="h-9 w-full rounded-xl border border-black/[0.1] bg-white/80 px-3 text-[13px] text-slate-900 outline-none focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-white/90"
            >
              <option value="">Selecciona un cuaderno</option>
              {notebooks.map((notebook) => (
                <option key={notebook.id} value={notebook.id}>
                  {notebook.title}
                </option>
              ))}
            </select>
          </label>
          <Button onClick={() => void generate()} disabled={busy || !notebookId}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            Crear examen
          </Button>
        </div>
        {isDetailed && (
          <p className="mt-2 text-[12px] text-slate-500 dark:text-white/50">
            Preguntas tipo test con cuatro opciones y explicación de cada respuesta.
          </p>
        )}
      </section>

      {active && (
        <section
          className={cn(
            "app-glass space-y-4 rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
            isDetailed ? "p-5" : "p-4",
          )}
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-black/[0.07] pb-3.5 dark:border-white/[0.08]">
            <div>
              <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white/95">
                {active.title}
              </h2>
              <p className="mt-0.5 text-[12px] text-slate-500 dark:text-white/50">
                {active.questions.length} preguntas
                {result ? ` · Nota: ${result.score}/${result.total}` : ` · ${answered} respondidas`}
              </p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setActive(null);
                setResult(null);
              }}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden /> Salir
            </Button>
          </div>

          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_248px]">
            <div className="space-y-3">
              {active.questions.map((question, questionIndex) => {
                const detail = result?.details[questionIndex];
                return (
                  <div
                    key={questionIndex}
                    id={`exam-q-${questionIndex}`}
                    className={cn(
                      "rounded-2xl border border-black/[0.07] bg-white/75 dark:border-white/[0.08] dark:bg-white/[0.04]",
                      isDetailed ? "p-4" : "p-3.5",
                    )}
                  >
                    <p className="text-[14px] font-semibold leading-snug text-slate-900 dark:text-white/95">
                      {questionIndex + 1}. {question.question}
                    </p>
                    <div className="mt-3 grid gap-2 md:grid-cols-2">
                      {question.options.map((option, optionIndex) => {
                        const selected = answers[questionIndex] === optionIndex;
                        const correct = result && question.answer === optionIndex;
                        const wrong = result && selected && !correct;
                        return (
                          <button
                            key={optionIndex}
                            type="button"
                            disabled={Boolean(result)}
                            onClick={() => {
                              const next = [...answers];
                              next[questionIndex] = optionIndex;
                              setAnswers(next);
                            }}
                            className={cn(
                              "flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                              correct
                                ? "border-[#34C759]/40 bg-[#34C759]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                                : wrong
                                  ? "border-rose-400/40 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                                  : selected
                                    ? "border-[#0066FF]/45 bg-[#0066FF]/10 text-[#004fcc] dark:text-[#9cc4ff]"
                                    : "border-black/[0.08] bg-white/80 text-slate-800 hover:border-[#0066FF]/35 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.08]",
                            )}
                          >
                            {correct ? (
                              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
                            ) : wrong ? (
                              <XCircle className="h-4 w-4 shrink-0" aria-hidden />
                            ) : (
                              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-semibold">
                                {String.fromCharCode(65 + optionIndex)}
                              </span>
                            )}
                            <span className="min-w-0 flex-1">{option}</span>
                          </button>
                        );
                      })}
                    </div>
                    {result && question.explanation && (
                      <p className="mt-2.5 rounded-xl bg-black/[0.03] px-3 py-2 text-[12px] leading-5 text-slate-600 dark:bg-white/[0.05] dark:text-white/65">
                        {question.explanation}
                      </p>
                    )}
                    {result && detail === false && (
                      <p className="mt-1.5 text-[12px] font-medium text-rose-600 dark:text-rose-300">
                        Respuesta correcta: {question.options[question.answer]}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            <aside
              aria-label="Navegación del examen"
              className="space-y-3 rounded-2xl border border-black/[0.07] bg-white/75 p-4 lg:sticky lg:top-4 dark:border-white/[0.08] dark:bg-white/[0.04]"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white/90">
                  Navegación
                </h3>
                <span className="text-[11.5px] font-medium tabular-nums text-slate-500 dark:text-white/50">
                  {answered}/{active.questions.length}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {active.questions.map((_, qIndex) => {
                  const isAnswered = typeof answers[qIndex] === "number" && answers[qIndex] >= 0;
                  const detail = result?.details[qIndex];
                  return (
                    <button
                      key={qIndex}
                      type="button"
                      onClick={() => {
                        document
                          .getElementById(`exam-q-${qIndex}`)
                          ?.scrollIntoView({ block: "nearest" });
                      }}
                      aria-label={`Ir a pregunta ${qIndex + 1}`}
                      className={cn(
                        "flex h-8 w-full items-center justify-center rounded-lg border text-[12px] font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                        result && detail === true
                          ? "border-[#34C759]/40 bg-[#34C759]/12 text-[#1a7f3a] dark:text-[#7ee69a]"
                          : result && detail === false
                            ? "border-rose-400/40 bg-rose-500/12 text-rose-700 dark:text-rose-300"
                            : isAnswered
                              ? "border-[#0066FF]/40 bg-[#0066FF]/12 text-[#0055d4] dark:text-[#8ab9ff]"
                              : "border-black/[0.08] bg-white/80 text-slate-600 hover:border-[#0066FF]/30 dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/60",
                      )}
                    >
                      {qIndex + 1}
                    </button>
                  );
                })}
              </div>

              {!result ? (
                <div className="space-y-2 border-t border-black/[0.07] pt-3 dark:border-white/[0.08]">
                  <p className="text-[11.5px] text-slate-500 dark:text-white/50">
                    {answered} de {active.questions.length} respondidas
                  </p>
                  <Button
                    className="w-full"
                    onClick={() => void submit()}
                    disabled={busy || answered < active.questions.length}
                  >
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    Corregir examen
                  </Button>
                </div>
              ) : (
                <div className="rounded-xl border border-[#0066FF]/20 bg-[#0066FF]/[0.06] p-3.5 text-center dark:border-[#6ea8ff]/25 dark:bg-[#0066FF]/12">
                  <p className="text-[11.5px] font-medium text-slate-500 dark:text-white/55">
                    Resultado
                  </p>
                  <p className="mt-0.5 text-[26px] font-semibold tabular-nums tracking-[-0.04em] text-[#0066FF] dark:text-[#8ab9ff]">
                    {result.score} / {result.total}
                  </p>
                  <p className="text-[12px] text-slate-600 dark:text-white/60">
                    {Math.round((result.score / Math.max(result.total, 1)) * 100)}% de aciertos
                  </p>
                </div>
              )}
            </aside>
          </div>
        </section>
      )}

      <section
        className={cn(
          "app-glass rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
          isDetailed ? "p-5" : "p-4",
        )}
      >
        <h2 className="text-[14px] font-semibold text-slate-900 dark:text-white/95">
          Historial de exámenes
        </h2>
        <div className="mt-3 space-y-2">
          {quizzes.length === 0 && (
            <p className="py-6 text-center text-[13px] text-slate-500 dark:text-white/50">
              Todavía no has creado ningún examen.
            </p>
          )}
          {quizzes.map((quiz) => (
            <div
              key={quiz.id}
              className="flex items-center gap-3 rounded-xl border border-black/[0.07] bg-white/75 p-3 dark:border-white/[0.08] dark:bg-white/[0.04]"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#0066FF]/18 dark:text-[#8ab9ff]">
                <GraduationCap className="h-4 w-4" aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-slate-900 dark:text-white/90">
                  {quiz.title}
                </p>
                <p className="text-[11.5px] text-slate-500 dark:text-white/50">
                  {quiz.completed_at
                    ? `Nota: ${quiz.score}/${quiz.total} · ${new Date(
                        quiz.completed_at,
                      ).toLocaleDateString("es-ES")}`
                    : "Sin completar"}
                </p>
              </div>
              {quiz.completed_at && (
                <span className="hidden items-center gap-1 text-[12px] font-semibold tabular-nums text-[#0066FF] sm:flex dark:text-[#8ab9ff]">
                  {Math.round(((quiz.score ?? 0) / Math.max(quiz.total, 1)) * 100)}%
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  setActive(quiz);
                  setAnswers(new Array(quiz.questions.length).fill(-1));
                  setResult(null);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
                className="rounded-lg px-2.5 py-1 text-[12px] font-semibold text-[#0066FF] transition-colors hover:bg-[#0066FF]/10 dark:text-[#8ab9ff]"
              >
                Abrir
              </button>
              <button
                type="button"
                onClick={() => void removeQuiz(quiz.id)}
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-500/10 hover:text-rose-600 dark:text-white/40 dark:hover:text-rose-300"
                aria-label="Eliminar examen"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
