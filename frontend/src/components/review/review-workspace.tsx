import { useEffect, useId, useMemo, useState } from "react";
import { motion } from "framer-motion";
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
    const masteryPercent =
      notebookCards.length > 0
        ? Math.round((learnedCards / notebookCards.length) * 100)
        : 0;
    return {
      totalCards: notebookCards.length,
      learnedCards,
      dueCards,
      quizCount: quizzes.length,
      masteryPercent,
    };
  }, [notebookCards, quizzes.length]);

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

  return (
    <div className="space-y-3" data-review-workspace data-review-density={density}>
      {!loading && (
        <section
          aria-label="Progreso de estudio"
          className="ws-surface flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 px-4 py-3"
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12.5px]">
            <span className="font-semibold text-foreground">Progreso de estudio</span>
            <span className="tabular-nums text-muted-foreground">
              <strong className="font-semibold text-foreground">{sourceSummary.totalCards}</strong>{" "}
              {sourceSummary.totalCards === 1 ? "tarjeta" : "tarjetas"}
            </span>
            <span className="tabular-nums text-muted-foreground">
              <strong className="font-semibold text-foreground">{sourceSummary.dueCards}</strong>{" "}
              {sourceSummary.dueCards === 1 ? "pendiente" : "pendientes"}
            </span>
            <span className="tabular-nums text-muted-foreground">
              <strong className="font-semibold text-foreground">{sourceSummary.quizCount}</strong>{" "}
              {sourceSummary.quizCount === 1 ? "cuestionario" : "cuestionarios"}
            </span>
          </div>

          <div className="flex min-w-[160px] flex-1 items-center justify-end gap-2.5 sm:max-w-[260px]">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.1]">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300"
                style={{ width: `${sourceSummary.masteryPercent}%` }}
              />
            </div>
            <span className="text-[12px] font-medium tabular-nums text-muted-foreground">
              {sourceSummary.masteryPercent}%
            </span>
          </div>
        </section>
      )}

      <div
        className="grid grid-cols-2 gap-1 rounded-[9px] bg-black/[0.045] p-[3px] dark:bg-white/[0.07] lg:hidden"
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
              "relative isolate rounded-[6.5px] px-2 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              panel === name
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {panel === name && (
              <motion.span
                layoutId={indicatorId}
                initial={false}
                transition={{ duration: navDuration, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 -z-10 rounded-[6.5px] bg-white shadow-sm ring-1 ring-black/[0.05] dark:bg-white/[0.13] dark:ring-white/[0.06]"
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
        <div className="grid items-stretch gap-3 sm:gap-4 lg:grid-cols-[minmax(220px,260px)_minmax(0,1fr)] 2xl:grid-cols-[280px_minmax(0,1fr)]">
          <div
            data-review-panel="sources"
            className={cn("min-w-0", panel !== "Fuentes" && "hidden lg:block")}
          >
            <motion.div
              initial={allowPanelMotion ? { opacity: 0.92 } : false}
              animate={{ opacity: 1 }}
              transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
              className={cn("ws-surface h-full min-w-0", isDetailed ? "p-4" : "p-3")}
            >
              <ReviewSources
                notebookId={notebook.id}
                sources={sources}
                density={density}
                hasNotes={hasNotes}
                noteContent={notebook.content ?? ""}
              />
            </motion.div>
          </div>

          <div
            data-review-panel="material"
            className={cn("min-w-0", panel !== "Material" && "hidden lg:block")}
          >
            <motion.div
              initial={allowPanelMotion ? { opacity: 0.92 } : false}
              animate={{ opacity: 1 }}
              transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
              className={cn(
                "ws-surface h-full min-w-0",
                isDetailed ? "p-4 sm:p-5" : "p-3 sm:p-4",
              )}
            >
              <ReviewStudio
                notebook={notebook}
                cards={cards}
                cardCount={notebookCards.length}
                dueCount={sourceSummary.dueCards}
                quizzes={quizzes}
                generationDisabled={generationDisabled}
                onGenerateMaterial={(kind) => void generateMaterial(kind)}
                onQuizCreated={(quiz) => {
                  setQuizzes((previous) => [quiz, ...previous]);
                  setNotice("Examen creado por reglas.");
                }}
                onFlashcardsCreated={onMaterialChanged}
                onStudy={onStudy}
                density={density}
              />
            </motion.div>
          </div>
        </div>
      )}
    </div>
  );
}
