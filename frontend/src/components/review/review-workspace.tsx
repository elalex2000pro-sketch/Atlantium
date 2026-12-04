import { useEffect, useId, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { PanelLeftOpen, PanelRightOpen } from "lucide-react";
import Link from "next/link";
import { usePreferences } from "@/components/preferences-provider";
import { useRealtime } from "@/components/realtime-provider";
import { api } from "@/lib/api";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import type {
  Flashcard,
  Notebook,
  NotebookChatMessage,
  NotebookCitation,
  NotebookSource,
  NotebookToolAction,
  Quiz,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { ReviewChat } from "./review-chat";
import { ReviewSources } from "./review-sources";
import { ReviewStudio, type StudyTarget } from "./review-studio";

const panels = ["Fuentes", "Chat", "Studio"] as const;
const stages: Record<string, string> = {
  reading: "Leyendo fuentes…",
  answering: "Consultando al modelo…",
  create_flashcards: "Creando tarjetas…",
  create_quiz: "Creando cuestionario…",
  create_summary: "Guardando resumen…",
};

function isCardDue(card: Flashcard, now = Date.now()): boolean {
  const due = new Date(card.due_at).getTime();
  return !Number.isFinite(due) || due <= now;
}

export function ReviewWorkspace({
  notebook,
  cards,
  onNotebookChanged,
  onMaterialChanged,
  onStudy,
}: {
  notebook: Notebook;
  cards: Flashcard[];
  onNotebookChanged: (notebook: Notebook) => void;
  onMaterialChanged: () => Promise<void>;
  onStudy: (target: StudyTarget) => void;
}) {
  const {
    density,
    animationLevel,
    animationSpeed,
    effectivePerformanceProfile,
    systemReducedMotion,
    panelMotion,
    navigationMotion,
  } = usePreferences();
  const isDetailed = density === "detailed";
  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );
  const allowNavMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
  );
  const panelDuration = allowPanelMotion ? animationDuration(0.22, animationSpeed) : 0;
  const navDuration = allowNavMotion ? animationDuration(0.2, animationSpeed) : 0;

  const [panel, setPanel] = useState<(typeof panels)[number]>("Chat");
  const [sourcesOpen, setSourcesOpen] = useState(true);
  const [studioOpen, setStudioOpen] = useState(true);
  const [wide, setWide] = useState(false);
  const [sources, setSources] = useState<NotebookSource[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [messages, setMessages] = useState<NotebookChatMessage[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [citation, setCitation] = useState<NotebookCitation | null>(null);
  const [stage, setStage] = useState("");
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const turnId = useRef<string | null>(null);
  const indicatorId = useId();
  const hasNotes = Boolean(notebook.content?.trim());
  const hasMaterial = hasNotes || selected.length > 0;
  const [generating, setGenerating] = useState(false);
  const generationDisabled = loading || Boolean(stage) || saving !== null || generating;

  const notebookCards = useMemo(
    () => cards.filter((card) => card.notebook_id === notebook.id),
    [cards, notebook.id],
  );
  const sourceSummary = useMemo(() => {
    const dueCards = notebookCards.filter((card) => isCardDue(card)).length;
    const learnedCards = Math.max(0, notebookCards.length - dueCards);
    return {
      totalCards: notebookCards.length,
      learnedCards,
      dueCards,
      quizCount: quizzes.length,
    };
  }, [notebookCards, quizzes.length]);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setWide(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    let current = true;
    Promise.all([
      api.notebookSources(notebook.id),
      api.notebookMessages(notebook.id),
      api.quizzes(),
    ])
      .then(([sourceList, history, quizList]) => {
        if (!current) return;
        setSources(sourceList);
        setSelected(sourceList.map((source) => source.id));
        setMessages(history);
        setQuizzes(quizList.filter((quiz) => quiz.notebook_id === notebook.id));
      })
      .catch((error) => {
        if (current) setNotice(error.message);
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [notebook.id]);

  useRealtime((event) => {
    if (event.event !== "notebook_chat_progress") return;
    const data = event.data as { turn_id?: string; stage?: string } | undefined;
    if (
      turnId.current &&
      data?.turn_id === turnId.current &&
      data.stage &&
      stages[data.stage]
    ) {
      setStage(stages[data.stage]);
    }
  });

  async function send(question: string) {
    if (turnId.current || saving || loading || !hasMaterial) return;
    const id = crypto.randomUUID();
    turnId.current = id;
    setStage("Enviando consulta…");
    setNotice("");
    setPanel("Chat");
    const createdAt = new Date().toISOString();
    setMessages((history) => [
      ...history,
      {
        id,
        role: "user",
        content: question,
        citations: [],
        actions: [],
        created_at: createdAt,
      },
    ]);
    try {
      const result = await api.notebookChat(notebook.id, {
        question,
        source_ids: selected,
        turn_id: id,
      });
      setMessages((history) => [
        ...history,
        {
          id: result.id,
          role: "assistant",
          content: result.answer,
          citations: result.citations,
          actions: result.actions,
          created_at: createdAt,
        },
      ]);
      setNotice(result.warnings.join(" · "));
      if (result.actions.some((action) => action.ok)) {
        const [updated, quizList] = await Promise.all([
          api.notebook(notebook.id),
          api.quizzes(),
          onMaterialChanged(),
        ]);
        onNotebookChanged(updated);
        setQuizzes(quizList.filter((quiz) => quiz.notebook_id === notebook.id));
      }
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo completar la consulta.",
      );
    } finally {
      turnId.current = null;
      setStage("");
    }
  }

  async function save(id: string) {
    if (saving) return;
    setSaving(id);
    setNotice("");
    try {
      onNotebookChanged(await api.saveNotebookMessageNote(notebook.id, id));
      setSaved((previous) => [...previous, id]);
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "No se pudo guardar la nota.",
      );
    } finally {
      setSaving(null);
    }
  }

  async function generateMaterial(kind: "cards" | "quiz") {
    if (generationDisabled) return;
    setGenerating(true);
    setNotice("");
    try {
      if (kind === "cards") {
        const { created } = await api.generateFlashcards(notebook.id);
        await onMaterialChanged();
        setNotice(created === 1 ? "Tarjeta creada." : `${created} tarjetas creadas.`);
      } else {
        const quiz = await api.generateQuiz(notebook.id);
        setQuizzes((previous) => [quiz, ...previous]);
        setNotice("Cuestionario creado.");
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "No se pudo crear el material.");
    } finally {
      setGenerating(false);
    }
  }

  function viewAction(action: NotebookToolAction) {
    if (action.tool === "create_flashcards") {
      onStudy({ tab: "decks", id: notebook.id, cardIds: action.ids });
    } else if (action.tool === "create_quiz" && action.ids?.[0]) {
      onStudy({ tab: "exams", id: action.ids[0] });
    } else {
      setStudioOpen(true);
      setPanel("Studio");
      requestAnimationFrame(() => {
        document
          .getElementById("review-notes")
          ?.scrollIntoView({ block: "nearest" });
      });
    }
  }

  const disabled = generationDisabled || !hasMaterial;
  const desktopColumns =
    sourcesOpen && studioOpen
      ? "lg:grid-cols-[minmax(240px,280px)_minmax(0,1fr)_minmax(240px,280px)] 2xl:grid-cols-[310px_minmax(0,1fr)_310px]"
      : sourcesOpen
        ? "lg:grid-cols-[minmax(240px,280px)_minmax(0,1fr)_auto] 2xl:grid-cols-[310px_minmax(0,1fr)_auto]"
        : studioOpen
          ? "lg:grid-cols-[auto_minmax(0,1fr)_minmax(240px,280px)] 2xl:grid-cols-[auto_minmax(0,1fr)_310px]"
          : "lg:grid-cols-[auto_minmax(0,1fr)_auto]";

  return (
    <div className="space-y-3" data-review-workspace data-review-density={density}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[12.5px] text-slate-500 dark:text-white/55">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {!loading && (
            <p role="status">
              {!hasMaterial
                ? "Escribe apuntes en el cuaderno o añade una fuente para empezar."
                : hasNotes && selected.length === 0
                  ? "El chat y los resúmenes usarán los apuntes guardados del cuaderno."
                  : "El chat y los resúmenes usarán los adjuntos seleccionados."}
            </p>
          )}
          {isDetailed && (
            <p className="text-slate-400 dark:text-white/40">
              El chat y los resúmenes necesitan un modelo de IA configurado en{" "}
              <Link
                href="/settings"
                className="font-medium text-slate-600 underline hover:text-slate-900 dark:text-white/65 dark:hover:text-white"
              >
                Ajustes
              </Link>
              .
            </p>
          )}
        </div>
        {!isDetailed && (
          <Link
            href="/settings"
            className="text-[12px] text-slate-500 underline hover:text-slate-900 dark:text-white/50 dark:hover:text-white"
          >
            Ajustes de IA para chat y resúmenes
          </Link>
        )}
      </div>

      <div
        className="app-glass grid grid-cols-3 gap-1 rounded-xl border border-black/[0.07] p-1 lg:hidden dark:border-white/[0.09]"
        aria-label="Paneles de repaso"
      >
        {panels.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={panel === name}
            onClick={() => setPanel(name)}
            className={cn(
              "relative isolate rounded-lg px-2 py-2 text-[13px] font-medium transition-colors",
              panel === name
                ? "text-slate-900 dark:text-white"
                : "text-slate-500 hover:text-slate-800 dark:text-white/55 dark:hover:text-white/85",
            )}
          >
            {panel === name && (
              <motion.span
                layoutId={indicatorId}
                initial={false}
                transition={{ duration: navDuration, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 -z-10 rounded-lg bg-[#0066FF]/12 dark:bg-[#0066FF]/20"
              />
            )}
            {name}
          </button>
        ))}
      </div>

      {notice && (
        <p
          role="status"
          className="rounded-xl border border-amber-300/40 bg-amber-500/10 px-3.5 py-2.5 text-[12.5px] text-amber-800 dark:border-amber-400/25 dark:text-amber-200"
        >
          {notice}
        </p>
      )}

      {loading ? (
        <p role="status" className="p-4 text-sm text-slate-500 dark:text-white/55">
          Cargando cuaderno…
        </p>
      ) : (
        <div className={cn("grid items-stretch gap-3", desktopColumns)}>
          {/* Panel Fuentes (siempre montado en el árbol para preservar estado) */}
          <div
            data-review-panel="sources"
            data-collapsed={wide && !sourcesOpen ? "true" : "false"}
            className={cn(!wide && panel !== "Fuentes" && "hidden")}
          >
            {wide && !sourcesOpen ? (
              <div className="app-glass flex h-full flex-col items-center rounded-2xl border border-black/[0.07] p-2 dark:border-white/[0.09]">
                <button
                  type="button"
                  onClick={() => setSourcesOpen(true)}
                  aria-label="Mostrar panel de Fuentes"
                  aria-expanded={false}
                  title="Mostrar Fuentes"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-black/[0.05] hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35 dark:text-white/60 dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  <PanelLeftOpen className="h-4 w-4" aria-hidden />
                </button>
                <span className="mt-3 text-[11px] font-medium text-slate-500 [writing-mode:vertical-rl] dark:text-white/50">
                  Fuentes ({selected.length})
                </span>
              </div>
            ) : (
              <motion.div
                initial={allowPanelMotion ? { opacity: 0.92 } : false}
                animate={{ opacity: 1 }}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className={cn(
                  "app-glass h-full min-w-0 rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
                  isDetailed ? "p-4" : "p-3",
                )}
              >
                <ReviewSources
                  notebookId={notebook.id}
                  sources={sources}
                  selected={selected}
                  citation={citation}
                  onSelect={setSelected}
                  onCollapse={() => setSourcesOpen(false)}
                  density={density}
                  summary={sourceSummary}
                  hasNotes={hasNotes}
                />
              </motion.div>
            )}
          </div>

          {/* Panel Chat (siempre montado en la columna central para nunca perder borrador ni sesión) */}
          <div
            data-review-panel="chat"
            className={cn("min-w-0", !wide && panel !== "Chat" && "hidden")}
          >
            <motion.div
              initial={allowPanelMotion ? { opacity: 0.95 } : false}
              animate={{ opacity: 1 }}
              transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
              className={cn(
                "app-glass h-full min-w-0 rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
                isDetailed ? "p-4 sm:p-5" : "p-3.5",
              )}
            >
              <ReviewChat
                messages={messages}
                disabled={disabled}
                stage={stage}
                onSend={(question) => void send(question)}
                onCitation={(value) => {
                  setCitation(value);
                  setSourcesOpen(true);
                  setPanel("Fuentes");
                }}
                onAction={viewAction}
                onSave={(id) => void save(id)}
                saving={saving}
                saved={saved}
                density={density}
              />
            </motion.div>
          </div>

          {/* Panel Studio (plegable en escritorio sin perder estado del workspace) */}
          <div
            data-review-panel="studio"
            data-collapsed={wide && !studioOpen ? "true" : "false"}
            className={cn(!wide && panel !== "Studio" && "hidden")}
          >
            {wide && !studioOpen ? (
              <div className="app-glass flex h-full flex-col items-center rounded-2xl border border-black/[0.07] p-2 dark:border-white/[0.09]">
                <button
                  type="button"
                  onClick={() => setStudioOpen(true)}
                  aria-label="Mostrar panel de Studio"
                  aria-expanded={false}
                  title="Mostrar Studio"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition-colors hover:bg-black/[0.05] hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35 dark:text-white/60 dark:hover:bg-white/[0.08] dark:hover:text-white"
                >
                  <PanelRightOpen className="h-4 w-4" aria-hidden />
                </button>
                <span className="mt-3 text-[11px] font-medium text-slate-500 [writing-mode:vertical-rl] dark:text-white/50">
                  Studio
                </span>
              </div>
            ) : (
              <motion.div
                initial={allowPanelMotion ? { opacity: 0.92 } : false}
                animate={{ opacity: 1 }}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className={cn(
                  "app-glass h-full min-w-0 rounded-2xl border border-black/[0.07] dark:border-white/[0.09]",
                  isDetailed ? "p-4" : "p-3",
                )}
              >
                <ReviewStudio
                  notebook={notebook}
                  cardCount={notebookCards.length}
                  quizzes={quizzes}
                  disabled={disabled}
                  generationDisabled={generationDisabled}
                  onGenerate={(question) => void send(question)}
                  onGenerateMaterial={(kind) => void generateMaterial(kind)}
                  onStudy={onStudy}
                  onCollapse={() => setStudioOpen(false)}
                  density={density}
                />
              </motion.div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
