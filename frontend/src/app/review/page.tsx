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
  Trash2,
  XCircle,
} from "lucide-react";

import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import { FlashcardImport } from "@/components/review/flashcard-import";
import { ManualQuizEditor } from "@/components/review/manual-quiz-editor";
import { QuizImport } from "@/components/review/quiz-import";
import { ReviewWorkspace } from "@/components/review/review-workspace";
import type { StudyTarget } from "@/components/review/review-studio";
import { RuleQuestionGenerator } from "@/components/review/rule-question-generator";
import { StudyGames } from "@/components/review/study-games";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, ApiError } from "@/lib/api";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import type { Flashcard, FlashcardStats, Notebook, Quiz, QuizResult } from "@/lib/types";
import { cn } from "@/lib/utils";

import studyStyles from "./study-card.module.css";

const LAST_NOTEBOOK_KEY = "atlantium:review-last-notebook";
type CardDraft = { front: string; back: string; destination: string };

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
  size = 48,
  durationMs = 420,
}: {
  value: number;
  total: number;
  label: string;
  color: string;
  size?: number;
  durationMs?: number;
}) {
  const stroke = 4;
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
        <span className="absolute inset-0 flex items-center justify-center text-[14px] font-semibold tabular-nums tracking-[-0.03em] text-slate-900 dark:text-white/95">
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
  const { user } = useAuth();
  return user ? <AccountReview key={user.id} ownerId={user.id} /> : null;
}

function AccountReview({ ownerId }: { ownerId: string }) {
  const lastNotebookKey = `${LAST_NOTEBOOK_KEY}:${ownerId}`;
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

  const [study, setStudy] = useState<StudyTarget | null>(null);
  const tab = study?.tab;
  const [selectedId, setSelectedId] = useState("");
  // El borrador sobrevive al cambio de modo, nunca a un cambio de cuenta.
  const [draft, setDraft] = useState<CardDraft | null>(null);
  const [adding, setAdding] = useState(false);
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
      let remembered: string | null = null;
      try {
        remembered = window.localStorage.getItem(lastNotebookKey)
          ?? window.localStorage.getItem(LAST_NOTEBOOK_KEY);
      } catch {
        /* Las preferencias son opcionales. */
      }
      const fromUrl = new URLSearchParams(window.location.search).get("notebook");
      setSelectedId((current) =>
        [current, fromUrl, remembered].find((id) => id && notebookList.some((item) => item.id === id))
          ?? notebookList[0]?.id ?? "",
      );
      setCards(cardList);
      setStats(statsData);
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      setLoading(false);
    }
  }, [lastNotebookKey]);

  const refreshImportedDecks = useCallback(async () => {
    const fresh = { cache: "no-store" } as const;
    const [cardList, statsData] = await Promise.all([
      api.flashcards(undefined, fresh),
      api.flashcardStats(fresh),
    ]);
    if (!Array.isArray(cardList) || !statsData || typeof statsData.total !== "number" || typeof statsData.due !== "number") {
      throw new Error("No se pudieron actualizar los mazos.");
    }
    setCards(cardList);
    setStats(statsData);
    return cardList;
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selectedId) return;
    try {
      window.localStorage.setItem(lastNotebookKey, selectedId);
      // Solo retirar la clave antigua si el cuaderno pertenece a esta cuenta.
      const previous = window.localStorage.getItem(LAST_NOTEBOOK_KEY);
      if (previous && notebooks.some((item) => item.id === previous)) {
        window.localStorage.removeItem(LAST_NOTEBOOK_KEY);
      }
    } catch {
      /* El almacenamiento puede estar bloqueado. */
    }
  }, [lastNotebookKey, notebooks, selectedId]);

  const notebook = notebooks.find((item) => item.id === selectedId);
  function enterStudy(target: StudyTarget) {
    setStudy(target);
  }

  if (!study) {
    return (
      <div
        className="mx-auto w-full min-w-0 max-w-[1680px] space-y-4 px-4 pb-10 pt-2 sm:px-6 lg:px-8"
        data-review-view
        data-review-mode="workspace"
        data-review-density={density}
      >
        <header className={cn("flex flex-wrap items-center justify-between gap-x-6 gap-y-3", isDetailed ? "pb-2" : "pb-1")}>
          <div className="grid min-w-0 basis-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 sm:flex sm:flex-wrap sm:gap-x-5 lg:basis-auto">
            <h1 className="flex items-center gap-2 text-[26px] font-semibold leading-tight tracking-[-0.026em] text-foreground sm:text-[30px]">
              <Brain className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              Repaso
            </h1>
            <label className="flex min-w-0 max-w-full items-center gap-2 text-[12px] font-medium text-muted-foreground">
              <span>Cuaderno</span>
              <select
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
                className="h-9 w-full min-w-0 truncate sm:w-auto sm:max-w-[16rem] rounded-lg border border-border bg-background/70 px-2.5 text-[13px] font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {notebooks.length === 0 && <option value="">{loading ? "Cargando…" : "Sin cuadernos"}</option>}
                {notebooks.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select>
            </label>
          </div>

          <div
            className="flex flex-wrap items-center gap-0.5 sm:gap-1"
            role="group"
            aria-label="Modos de estudio"
          >
            <Button
              size="sm"
              variant="ghost"
              className="ws-row h-9 gap-1.5 px-2 text-[12px] font-medium text-muted-foreground hover:text-foreground sm:px-2.5"
              onClick={() => enterStudy({ tab: "decks" })}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden /> Mazos
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ws-row h-9 gap-1.5 px-2 text-[12px] font-medium text-muted-foreground hover:text-foreground sm:px-2.5"
              onClick={() => enterStudy({ tab: "games" })}
            >
              <Gamepad2 className="h-3.5 w-3.5" aria-hidden /> Minijuegos
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="ws-row h-9 gap-1.5 px-2 text-[12px] font-medium text-muted-foreground hover:text-foreground sm:px-2.5"
              onClick={() => enterStudy({ tab: "exams" })}
            >
              <GraduationCap className="h-3.5 w-3.5" aria-hidden /> Modo examen
            </Button>
          </div>
        </header>

        {notice && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-lg border-l-2 border-amber-500/60 bg-amber-500/10 px-4 py-2.5 text-[12.5px] text-amber-800 dark:text-amber-200"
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
                onMaterialChanged={() => load(true)}
                onStudy={enterStudy}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {loading && !notebook && (
          <p role="status" className="ws-surface px-5 py-8 text-sm text-muted-foreground">
            Cargando cuadernos…
          </p>
        )}

        {!loading && !notebook && (
          <p className="ws-surface px-5 py-8 text-[13.5px] text-muted-foreground">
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
      className="mx-auto w-full min-w-0 max-w-[1680px] space-y-4 px-4 pb-10 pt-2 sm:px-6 lg:px-8"
      data-review-view
      data-review-mode="study"
      data-review-density={density}
    >
      <header className={cn("border-b border-border", isDetailed ? "pb-3" : "pb-2")}>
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
            <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.026em] text-foreground sm:text-[26px]">
              Repaso
            </h1>
          </div>

          <div
            className="flex flex-wrap items-center gap-0.5 rounded-lg bg-foreground/[0.04] p-1"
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
                onClick={() => { if (tab !== id) enterStudy({ tab: id }); }}
                aria-pressed={tab === id}
                className={cn(
                  "relative isolate flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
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
                    className="absolute inset-0 -z-10 rounded-md bg-background shadow-sm dark:bg-white/10"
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
          className="flex items-start gap-2 rounded-lg border-l-2 border-amber-500/60 bg-amber-500/10 px-4 py-2.5 text-[12.5px] text-amber-800 dark:text-amber-200"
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
          notebookId={selectedId}
          onNotebookChange={setSelectedId}
          draft={draft}
          setDraft={setDraft}
          adding={adding}
          setAdding={setAdding}
          cards={cards}
          stats={stats}
          loading={loading}
          busy={busy}
          setBusy={setBusy}
          notify={setNotice}
          reload={load}
          refreshImportedDecks={refreshImportedDecks}
          initialTarget={study}
        />
      ) : tab === "games" ? (
        <StudyGames cards={cards} notebooks={notebooks} initialDeck={study.id} />
      ) : (
        <ExamsTab
          initialId={study.id}
          notebooks={notebooks}
          cards={cards}
          notebookId={selectedId}
          onNotebookChange={setSelectedId}
          notify={setNotice}
          busy={busy || loading}
          setBusy={setBusy}
        />
      )}
    </div>
  );
}

function DecksView({
  notebooks,
  notebookId,
  onNotebookChange,
  draft,
  setDraft,
  adding,
  setAdding,
  cards,
  stats,
  loading,
  busy,
  setBusy,
  notify,
  reload,
  refreshImportedDecks,
  initialTarget,
}: {
  notebooks: Notebook[];
  notebookId: string;
  onNotebookChange: (id: string) => void;
  draft: CardDraft | null;
  setDraft: (draft: CardDraft | null) => void;
  adding: boolean;
  setAdding: (adding: boolean) => void;
  cards: Flashcard[];
  stats: FlashcardStats;
  loading: boolean;
  busy: boolean;
  setBusy: (value: boolean) => void;
  notify: (message: string | null) => void;
  reload: (silent?: boolean) => Promise<void>;
  refreshImportedDecks: () => Promise<Flashcard[]>;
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
    card.notebook_id === initialTarget?.id,
  ));
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [unassigned, setUnassigned] = useState(false);
  const defaultDestination = unassigned ? "" : notebookId;
  const { front, back, destination } = draft ?? { front: "", back: "", destination: defaultDestination };
  const missingDestination = Boolean(destination && !notebooks.some((item) => item.id === destination));
  const [deckToDelete, setDeckToDelete] = useState<string | null>(null);
  const [deletingDeck, setDeletingDeck] = useState(false);
  const [sessionStats, setSessionStats] = useState({ again: 0, hard: 0, good: 0, easy: 0 });

  function chooseDestination(id: string) {
    setUnassigned(!id);
    if (id) onNotebookChange(id);
  }

  function editDraft(nextFront: string, nextBack: string) {
    setDraft(nextFront || nextBack ? { front: nextFront, back: nextBack, destination } : null);
  }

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
    if (deckId !== "all") chooseDestination(deckId === "none" ? "" : deckId);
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

  const studyCard = useRef<HTMLDivElement>(null);
  const studyAction = useRef<HTMLDivElement>(null);
  const currentCardId = activeDeckData && queue[index]?.id;
  useEffect(() => {
    if (!currentCardId) return;
    const revealActions = () => {
      const card = studyCard.current;
      const actions = studyAction.current;
      if (!card || !actions) return;

      // «nearest» puede considerar visible un elemento bajo una barra fija.
      // Comprobar los márgenes de estudio y dar prioridad a las acciones si falta espacio.
      const top = parseFloat(getComputedStyle(card).scrollMarginTop);
      const bottom = window.innerHeight - parseFloat(getComputedStyle(actions).scrollMarginBottom);
      if (card.getBoundingClientRect().top < top) {
        card.scrollIntoView({ block: "start", behavior: "instant" });
      }
      if (actions.getBoundingClientRect().bottom > bottom) {
        actions.scrollIntoView({ block: "end", behavior: "instant" });
      }
    };
    revealActions();
    window.addEventListener("resize", revealActions);
    return () => window.removeEventListener("resize", revealActions);
  }, [currentCardId, flipped]);

  useEffect(() => {
    if (!activeDeckData) return;
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT") {
        return;
      }
      if (event.code === "Space" || event.key === "Enter") {
        if (target?.closest("button")) return;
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
    if (!notebookId) {
      notify("Primero crea un cuaderno con apuntes.");
      return;
    }
    setBusy(true);
    notify(null);
    try {
      const result = await api.generateFlashcards(notebookId);
      notify(result.created === 1 ? "Tarjeta creada." : `${result.created} tarjetas creadas.`);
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
        notebook_id: destination || null,
      });
      setDraft(null);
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
            "ws-surface",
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
          <section className="ws-surface mx-auto max-w-2xl p-6 text-center md:p-8">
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
          <section className="ws-surface mx-auto max-w-2xl p-6 text-center md:p-8">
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
          <section className="mx-auto max-w-4xl px-1 sm:px-4">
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

            <div
              ref={studyCard}
              className={cn(studyStyles.card, "mx-auto mt-5 max-w-3xl scroll-mt-[calc(var(--mobile-header-height)+0.5rem)] [perspective:1400px]")}
            >
              <button
                type="button"
                onClick={() => setFlipped((value) => !value)}
                className="relative grid min-h-[238px] w-full min-w-0 grid-cols-1 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/40 [transform-style:preserve-3d] sm:min-h-[280px]"
                style={{
                  transform: flipped ? "rotateY(180deg)" : "rotateY(0deg)",
                  transition:
                    flipMs > 0
                      ? `transform ${flipMs}ms cubic-bezier(0.22,1,0.36,1)`
                      : "none",
                }}
                aria-label={flipped ? "Ver pregunta" : "Ver respuesta"}
              >
                <span className="col-start-1 row-start-1 rounded-xl border border-border bg-background/80 shadow-sm flex min-w-0 flex-col items-center justify-center p-5 text-center [backface-visibility:hidden] sm:p-8">
                  <span className={cn(studyStyles.hint, "rounded-full bg-[#0066FF]/10 px-3 py-1 text-[11px] font-semibold text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]")}>
                    Pregunta
                  </span>
                  <span key={current.id} className={cn(studyStyles.text, "mt-4 max-w-full text-[22px] font-semibold leading-snug tracking-[-0.025em] text-slate-900 sm:text-[28px] dark:text-white/95")}>
                    {current.front}
                  </span>
                  <span className={cn(studyStyles.hint, "mt-5 text-[12px] text-muted-foreground")}>
                    Toca la tarjeta o pulsa Espacio para ver la respuesta
                  </span>
                </span>
                <span className="col-start-1 row-start-1 rounded-xl border border-border bg-background/80 shadow-sm flex min-w-0 flex-col items-center justify-center p-5 text-center [backface-visibility:hidden] [transform:rotateY(180deg)] sm:p-8">
                  <span className={cn(studyStyles.hint, "rounded-full bg-[#0066FF]/12 px-3 py-1 text-[11px] font-semibold text-[#0066FF] dark:bg-[#6ea8ff]/20 dark:text-[#8ab9ff]")}>
                    Respuesta
                  </span>
                  <span key={current.id} className={cn(studyStyles.text, "mt-4 max-w-full text-[20px] font-medium leading-relaxed text-slate-900 sm:text-[24px] dark:text-white/95")}>
                    {current.back}
                  </span>
                </span>
              </button>
            </div>

            <div
              ref={flipped ? null : studyAction}
              className={cn(studyStyles.actions, "mx-auto mt-5 flex max-w-3xl scroll-mb-[var(--mobile-nav-offset)] justify-center md:scroll-mb-4")}
            >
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
              <div
                ref={studyAction}
                role="group"
                aria-label="Valorar respuesta"
                className={cn(studyStyles.actions, "mx-auto mt-4 max-w-3xl scroll-mb-[var(--mobile-nav-offset)] border-t border-border pt-3 md:scroll-mb-4")}
              >
                {isDetailed && (
                  <p className={cn(studyStyles.hint, "mb-2.5 text-center text-[12px] font-medium text-slate-600 dark:text-white/60")}>
                    ¿Qué tan bien lo recordaste?
                  </p>
                )}
                <div className="grid grid-cols-2 gap-2 min-[520px]:grid-cols-4 max-sm:[&>button]:gap-1 max-sm:[&>button]:px-1">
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
          "ws-surface",
          isDetailed ? "p-5" : "p-4",
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-[17px] font-semibold tracking-tight text-foreground">
              Progreso de tarjetas
            </h2>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {stats.total} tarjeta{stats.total === 1 ? "" : "s"} en total
            </p>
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
          "ws-surface",
          isDetailed ? "p-5" : "p-4",
        )}
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-[18px] font-semibold tracking-tight text-foreground">
              Mazos
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <span className="text-[12px] font-medium text-slate-500 dark:text-white/45">
              {decks.length} mazo{decks.length === 1 ? "" : "s"}
            </span>
            <RuleQuestionGenerator
              mode="flashcards"
              notebooks={notebooks}
              cards={cards}
              defaultNotebook={defaultDestination}
              detailed={isDetailed}
              disabled={loading || adding || busy}
              buttonVariant="outline"
              onFlashcardsCreated={async () => {
                await refreshImportedDecks();
              }}
            />
            <FlashcardImport cards={cards} notebooks={notebooks} defaultNotebook={defaultDestination} detailed={isDetailed} disabled={loading || adding || busy}
              refresh={refreshImportedDecks} />
          </div>
        </div>

        {loading ? (
          <div role="status" aria-label="Cargando mazos" className="mt-3 grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3">
            {[0, 1, 2, 3].map((item) => (
              <div
                key={item}
                className="h-36 rounded-lg bg-foreground/[0.04]"
              />
            ))}
          </div>
        ) : (
          <div className="mt-3 grid auto-rows-fr grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-3">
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
                    "group relative flex h-full min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-foreground/[0.025] transition-colors hover:border-primary/40 hover:bg-foreground/[0.05]",
                    isDetailed ? "min-h-[184px]" : "min-h-[152px]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => openDeck(deck.id)}
                    className={cn(
                      "relative flex h-full w-full flex-1 flex-col justify-between text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0066FF]/40",
                      isDetailed ? "p-4" : "p-3.5",
                    )}
                  >
                    <div>
                      <span className="flex items-center gap-2 pr-7">
                        <span
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
                          style={{ backgroundColor: deck.color }}
                        >
                          <Layers className="h-4 w-4" aria-hidden />
                        </span>
                        <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                          {deck.cards.length} tarjeta{deck.cards.length === 1 ? "" : "s"}
                        </span>
                      </span>
                      <span className="mt-3 line-clamp-2 break-words min-h-[2.5rem] text-[15px] font-semibold leading-5 tracking-[-0.015em] text-slate-900 dark:text-white/95">
                        {deck.name}
                      </span>
                    </div>

                    <div className="mt-3">
                      <span className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11.5px] font-medium tabular-nums">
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
                    <div className="absolute inset-0 z-20 flex flex-col justify-center gap-3 bg-background p-4">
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
                          {deletingDeck ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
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

      <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div
          className={cn(
            "ws-surface",
            isDetailed ? "p-5" : "p-4",
          )}
        >
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-slate-900 dark:text-white/95">
            <Layers className="h-4 w-4 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden /> Generar desde un cuaderno
          </h2>
          {isDetailed && (
            <p className="mt-1 text-[12px] leading-5 text-slate-500 dark:text-white/50">
              Las tarjetas se extraen de los apuntes guardados. Escribe conceptos con su definición o listas con encabezados.
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <select
              value={notebookId}
              disabled={loading || busy || adding || !notebooks.length}
              onChange={(event) => chooseDestination(event.target.value)}
              className="h-9 min-w-0 flex-1 rounded-xl border border-black/[0.1] bg-white/80 px-3 text-[13px] text-slate-900 outline-none focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-white/90"
              aria-label="Cuaderno de origen"
            >
              {!notebooks.length && <option value="">{loading ? "Cargando…" : "Sin cuadernos"}</option>}
              {notebooks.map((notebook) => (
                <option key={notebook.id} value={notebook.id}>
                  {notebook.title}
                </option>
              ))}
            </select>
            <Button onClick={() => void generate()} disabled={busy || adding || loading || !notebookId} className="shrink-0">
              {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : <Layers className="h-4 w-4" />}
              Generar
            </Button>
          </div>
        </div>

        <div
          className={cn(
            "ws-surface",
            isDetailed ? "p-5" : "p-4",
          )}
        >
          <h2 className="flex items-center gap-2 text-[14px] font-semibold text-slate-900 dark:text-white/95">
            <Plus className="h-4 w-4 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden /> Añadir tarjeta manual
          </h2>
          <div className="mt-3 space-y-2">
            <label className="block text-xs font-medium text-muted-foreground">
              Destino de la tarjeta
              <select
                value={destination}
                onChange={(event) => {
                  const id = event.target.value;
                  chooseDestination(id);
                  if (draft) setDraft({ ...draft, destination: id });
                }}
                disabled={loading || adding || busy}
                className="mt-1 h-10 w-full min-w-0 truncate rounded-xl border border-border bg-background/70 px-3 text-[13px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="">{loading ? "Cargando…" : "Sin cuaderno"}</option>
                {missingDestination && <option value={destination} disabled>Elige otro destino</option>}
                {notebooks.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
              </select>
            </label>
            <Input
              value={front}
              disabled={adding}
              onChange={(event) => editDraft(event.target.value, back)}
              placeholder="Pregunta o concepto"
              aria-label="Pregunta de la tarjeta"
            />
            <textarea
              value={back}
              disabled={adding}
              onChange={(event) => editDraft(front, event.target.value)}
              placeholder="Respuesta o definición"
              className="min-h-[72px] w-full rounded-xl border border-black/[0.1] bg-white/80 px-3 py-2 text-[13px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-white/90 dark:placeholder:text-white/35"
              aria-label="Respuesta de la tarjeta"
            />
            <Button onClick={() => void addCard()} disabled={adding || loading || busy || missingDestination} className="w-full">
              {adding ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : <Plus className="h-4 w-4" />}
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
  cards,
  notebookId,
  onNotebookChange,
  initialId,
  notify,
  busy,
  setBusy,
}: {
  notebooks: Notebook[];
  cards: Flashcard[];
  notebookId: string;
  onNotebookChange: (id: string) => void;
  initialId?: string;
  notify: (message: string | null) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const { density } = usePreferences();
  const isDetailed = density === "detailed";
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const pendingQuiz = useRef(initialId);
  const [active, setActive] = useState<Quiz | null>(null);
  const [answers, setAnswers] = useState<number[]>([]);
  const [result, setResult] = useState<QuizResult | null>(null);
  const [editor, setEditor] = useState<{ quiz: Quiz | null } | null>(null);
  const submitting = useRef(false);
  const savedResult = result ?? (active?.source === "manual" && active.completed_at
    ? { score: active.score ?? 0, total: active.total }
    : null);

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

  const refreshImportedQuizzes = useCallback(async () => {
    const quizList = await api.quizzes({ cache: "no-store" });
    if (!Array.isArray(quizList)) {
      throw new Error("No se pudieron actualizar los exámenes.");
    }
    setQuizzes(quizList);
    return quizList;
  }, []);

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
    if (!active || savedResult || submitting.current) return;
    if (answered < active.questions.length) {
      notify("Responde todas las preguntas antes de corregir.");
      return;
    }
    submitting.current = true;
    setBusy(true);
    try {
      const graded = await api.submitQuiz(
        active.id, answers, active.source === "manual" ? active.questions : undefined,
      );
      setResult(graded);
      setActive(graded.quiz);
      notify(null);
      await load();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) await load();
      notify(errorMessage(error));
    } finally {
      submitting.current = false;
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
          "ws-surface",
          isDetailed ? "p-5" : "p-4",
        )}
      >
        <div className="flex flex-wrap items-end gap-3">
          <label className="w-full min-w-0 text-[12.5px] sm:w-auto sm:max-w-sm sm:flex-1">
            <span className="mb-1 block font-medium text-slate-600 dark:text-white/55">
              Cuaderno para el examen
            </span>
            <select
              value={notebookId}
              disabled={busy || !notebooks.length}
              onChange={(event) => onNotebookChange(event.target.value)}
              className="h-9 w-full rounded-xl border border-black/[0.1] bg-white/80 px-3 text-[13px] text-slate-900 outline-none focus:border-[#0066FF] focus:ring-2 focus:ring-[#0066FF]/20 dark:border-white/[0.12] dark:bg-white/[0.06] dark:text-white/90"
            >
              {!notebooks.length && <option value="">Sin cuadernos</option>}
              {notebooks.map((notebook) => (
                <option key={notebook.id} value={notebook.id}>
                  {notebook.title}
                </option>
              ))}
            </select>
          </label>
          <Button variant="outline" onClick={() => void generate()} disabled={busy || !notebookId}>
            {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : <GraduationCap className="h-4 w-4" />}
            Generar desde apuntes
          </Button>
          <RuleQuestionGenerator
            mode="quiz"
            notebooks={notebooks}
            cards={cards}
            defaultNotebook={notebookId}
            detailed={isDetailed}
            disabled={busy}
            onQuizCreated={(saved) => {
              setQuizzes((current) => [saved, ...current]);
              setActive(saved);
              setAnswers(new Array(saved.questions.length).fill(-1));
              setResult(null);
              notify(null);
            }}
          />
          <QuizImport
            defaultNotebook={notebookId}
            notebooks={notebooks}
            quizzes={quizzes}
            detailed={isDetailed}
            disabled={busy}
            refresh={refreshImportedQuizzes}
            onImported={(saved) => {
              if (active?.id === saved.id) {
                setActive(null);
                setResult(null);
              }
              setQuizzes((current) =>
                current.some((quiz) => quiz.id === saved.id)
                  ? current.map((quiz) => (quiz.id === saved.id ? saved : quiz))
                  : [saved, ...current],
              );
            }}
          />
          <Button onClick={() => setEditor({ quiz: null })} disabled={busy}>
            <Plus className="h-4 w-4" aria-hidden /> Crear examen
          </Button>
        </div>
        {isDetailed && (
          <p className="mt-2 text-[12px] text-slate-500 dark:text-white/50">
            Para crear preguntas tipo test, añade al menos cuatro conceptos con respuestas distintas a los apuntes guardados.
          </p>
        )}
      </section>

      {editor && (
        <ManualQuizEditor
          quiz={editor.quiz}
          defaultNotebook={notebookId}
          notebooks={notebooks}
          onDismiss={() => setEditor(null)}
          onSaved={(saved) => {
            setEditor(null);
            if (active?.id === saved.id) {
              setActive(null);
              setResult(null);
            }
            setQuizzes((current) => current.some((quiz) => quiz.id === saved.id)
              ? current.map((quiz) => quiz.id === saved.id ? saved : quiz)
              : [saved, ...current]);
            void load();
          }}
        />
      )}

      {active && (
        <section
          className={cn(
            "ws-surface space-y-4",
            isDetailed ? "p-5" : "p-4",
          )}
        >
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border pb-3.5">
            <div className="min-w-0">
              <h2 className="break-words text-[18px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white/95">
                {active.title}
              </h2>
              <p className="mt-0.5 text-[12px] text-slate-500 dark:text-white/50">
                {active.questions.length} preguntas
                {savedResult ? ` · Nota: ${savedResult.score}/${savedResult.total}` : ` · ${answered} respondidas`}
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

          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_218px]">
            <div className="min-w-0 divide-y divide-border">
              {active.questions.map((question, questionIndex) => {
                const detail = result?.details[questionIndex];
                return (
                  <div
                    key={questionIndex}
                    id={`exam-q-${questionIndex}`}
                    className={cn(
                      "scroll-mt-24 first:pt-0 xl:scroll-mt-6",
                      isDetailed ? "py-4" : "py-3",
                    )}
                  >
                    <p className="break-words text-[14px] font-semibold leading-snug text-slate-900 dark:text-white/95">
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
                            disabled={Boolean(savedResult) || busy}
                            onClick={() => {
                              const next = [...answers];
                              next[questionIndex] = optionIndex;
                              setAnswers(next);
                            }}
                            className={cn(
                              "flex min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-left text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35",
                              correct
                                ? "border-[#34C759]/40 bg-[#34C759]/10 text-[#1a7f3a] dark:text-[#7ee69a]"
                                : wrong
                                  ? "border-rose-400/40 bg-rose-500/10 text-rose-700 dark:text-rose-200"
                                  : selected
                                    ? "border-[#0066FF]/45 bg-[#0066FF]/10 text-[#004fcc] dark:text-[#9cc4ff]"
                                    : "border-transparent bg-foreground/[0.04] text-foreground hover:bg-foreground/[0.08]",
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
                            <span className="min-w-0 flex-1 break-words">{option}</span>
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
              className="space-y-3 border-t border-border pt-3 xl:sticky xl:top-4 xl:border-l xl:border-t-0 xl:pl-4 xl:pt-0"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white/90">
                  Navegación
                </h3>
                {(!savedResult || result) && (
                  <span className="text-[11.5px] font-medium tabular-nums text-slate-500 dark:text-white/50">
                    {answered}/{active.questions.length}
                  </span>
                )}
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

              {!savedResult ? (
                <div className="space-y-2 border-t border-black/[0.07] pt-3 dark:border-white/[0.08]">
                  <p className="text-[11.5px] text-slate-500 dark:text-white/50">
                    {answered} de {active.questions.length} respondidas
                  </p>
                  <Button
                    className="w-full"
                    onClick={() => void submit()}
                    disabled={busy || answered < active.questions.length}
                  >
                    {busy ? <Loader2 className="h-4 w-4 motion-safe:animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    Corregir examen
                  </Button>
                </div>
              ) : (
                <div className="rounded-xl border border-[#0066FF]/20 bg-[#0066FF]/[0.06] p-3.5 text-center dark:border-[#6ea8ff]/25 dark:bg-[#0066FF]/12">
                  <p className="text-[11.5px] font-medium text-slate-500 dark:text-white/55">
                    Resultado
                  </p>
                  <p className="mt-0.5 text-[26px] font-semibold tabular-nums tracking-[-0.04em] text-[#0066FF] dark:text-[#8ab9ff]">
                    {savedResult.score} / {savedResult.total}
                  </p>
                  <p className="text-[12px] text-slate-600 dark:text-white/60">
                    {Math.round((savedResult.score / Math.max(savedResult.total, 1)) * 100)}% de aciertos
                  </p>
                </div>
              )}
            </aside>
          </div>
        </section>
      )}

      <section
        className={cn(
          "ws-surface",
          isDetailed ? "p-5" : "p-4",
        )}
      >
        <h2 className="text-[14px] font-semibold text-slate-900 dark:text-white/95">
          Historial de exámenes
        </h2>
        <div className="mt-2 divide-y divide-border">
          {quizzes.length === 0 && (
            <p className="py-6 text-center text-[13px] text-slate-500 dark:text-white/50">
              Todavía no has creado ningún examen.
            </p>
          )}
          {quizzes.map((quiz) => (
            <div
              key={quiz.id}
              className="flex min-w-0 items-center gap-2 py-2.5 sm:gap-3"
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
              {quiz.source === "manual" && !quiz.completed_at && (
                <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setEditor({ quiz })}>
                  Editar
                </Button>
              )}
              {quiz.completed_at && (
                <span className="hidden items-center gap-1 text-[12px] font-semibold tabular-nums text-[#0066FF] sm:flex dark:text-[#8ab9ff]">
                  {Math.round(((quiz.score ?? 0) / Math.max(quiz.total, 1)) * 100)}%
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden />
                </span>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setActive(quiz);
                  setAnswers(new Array(quiz.questions.length).fill(-1));
                  setResult(null);
                  window.scrollTo({ top: 0 });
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
