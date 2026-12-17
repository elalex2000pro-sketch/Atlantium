import { useEffect, useId, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { PanelLeftOpen, PanelRightOpen } from "lucide-react";
import { usePreferences } from "@/components/preferences-provider";
import { api } from "@/lib/api";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import type {
  Flashcard,
  Notebook,
  NotebookSource,
  Quiz,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { ReviewSources } from "./review-sources";
import { ReviewStudio, type StudyTarget } from "./review-studio";

const panels = ["Fuentes", "Material"] as const;

function isCardDue(card: Flashcard, now = Date.now()): boolean {
  const due = new Date(card.due_at).getTime();
  return !Number.isFinite(due) || due <= now;
}

export function ReviewWorkspace({
  notebook,
  cards,
  onMaterialChanged,
  onStudy,
}: {
  notebook: Notebook;
  cards: Flashcard[];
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

  const [panel, setPanel] = useState<(typeof panels)[number]>("Material");
  const [sourcesOpen, setSourcesOpen] = useState(true);
  const [materialOpen, setMaterialOpen] = useState(true);
  const [wide, setWide] = useState(false);
  const [sources, setSources] = useState<NotebookSource[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState("");
  const indicatorId = useId();
  const hasNotes = Boolean(notebook.content?.trim());
  const [generating, setGenerating] = useState(false);
  const generationDisabled = loading || generating;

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
      api.quizzes(),
    ])
      .then(([sourceList, quizList]) => {
        if (!current) return;
        setSources(sourceList);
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

  const restorePanelClass =
    "ws-row flex min-h-9 items-center gap-2 px-2.5 py-2 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  const desktopColumns = materialOpen
    ? sourcesOpen
      ? "lg:grid-cols-[minmax(210px,240px)_minmax(0,1fr)] 2xl:grid-cols-[264px_minmax(0,1fr)]"
      : "lg:grid-cols-[auto_minmax(0,1fr)]"
    : sourcesOpen
      ? "lg:grid-cols-[minmax(0,1fr)_auto]"
      : "lg:grid-cols-[auto_auto] lg:justify-start";

  return (
    <div className="space-y-3" data-review-workspace data-review-density={density}>
      <div
        className="grid grid-cols-2 gap-1 rounded-lg bg-foreground/[0.04] p-1 lg:hidden"
        role="group"
        aria-label="Paneles de repaso"
      >
        {panels.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={panel === name}
            onClick={() => setPanel(name)}
            className={cn(
              "relative isolate rounded-md px-2 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
                className="absolute inset-0 -z-10 rounded-md bg-background shadow-sm dark:bg-white/10"
              />
            )}
            {name}
          </button>
        ))}
      </div>

      {notice && (
        <p
          role="status"
          className="rounded-lg border-l-2 border-amber-500/60 bg-amber-500/10 px-3.5 py-2.5 text-[12.5px] text-amber-800 dark:text-amber-200"
        >
          {notice}
        </p>
      )}

      {loading ? (
        <p role="status" className="ws-surface px-5 py-8 text-sm text-muted-foreground">
          Cargando cuaderno…
        </p>
      ) : (
        <div className={cn("grid items-start gap-3 sm:gap-4", desktopColumns)}>
          <div
            data-review-panel="sources"
            data-collapsed={wide && !sourcesOpen ? "true" : "false"}
            className={cn("min-w-0", !wide && panel !== "Fuentes" && "hidden")}
          >
            {wide && !sourcesOpen ? (
              <button
                type="button"
                onClick={() => setSourcesOpen(true)}
                aria-label="Mostrar panel de Fuentes"
                aria-expanded={false}
                className={cn(restorePanelClass, materialOpen && "flex-col px-2")}
              >
                <PanelLeftOpen className="h-4 w-4 shrink-0" aria-hidden />
                <span className={materialOpen ? "[writing-mode:vertical-rl]" : undefined}>Fuentes ({sources.length})</span>
              </button>
            ) : (
              <motion.div
                initial={allowPanelMotion ? { opacity: 0.92 } : false}
                animate={{ opacity: 1 }}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className={cn("ws-surface min-w-0", isDetailed ? "p-4" : "p-3")}
              >
                <ReviewSources
                  notebookId={notebook.id}
                  sources={sources}
                  onCollapse={() => setSourcesOpen(false)}
                  density={density}
                  summary={sourceSummary}
                  hasNotes={hasNotes}
                />
              </motion.div>
            )}
          </div>

          {/* Panel de material (plegable en escritorio sin perder estado del workspace) */}
          <div
            data-review-panel="material"
            data-collapsed={wide && !materialOpen ? "true" : "false"}
            className={cn(
              "min-w-0",
              !wide && panel !== "Material" && "hidden",
            )}
          >
            {wide && !materialOpen ? (
              <button
                type="button"
                onClick={() => setMaterialOpen(true)}
                aria-label="Mostrar panel de material"
                aria-expanded={false}
                className={restorePanelClass}
              >
                <PanelRightOpen className="h-4 w-4 shrink-0" aria-hidden />
                <span>Material</span>
              </button>
            ) : (
              <motion.div
                initial={allowPanelMotion ? { opacity: 0.92 } : false}
                animate={{ opacity: 1 }}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className={cn(
                  "ws-surface min-w-0",
                  isDetailed ? "p-4 sm:p-5" : "p-3 sm:p-4",
                )}
              >
                <ReviewStudio
                  notebook={notebook}
                  cards={cards}
                  cardCount={notebookCards.length}
                  quizzes={quizzes}
                  generationDisabled={generationDisabled}
                  onGenerateMaterial={(kind) => void generateMaterial(kind)}
                  onQuizCreated={(quiz) => {
                    setQuizzes((previous) => [quiz, ...previous]);
                    setNotice("Examen creado por reglas.");
                  }}
                  onFlashcardsCreated={onMaterialChanged}
                  onStudy={onStudy}
                  onCollapse={() => setMaterialOpen(false)}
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
