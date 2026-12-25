import {
  BookCopy,
  ChevronRight,
  GraduationCap,
  Play,
} from "lucide-react";
import { NotebookHistory } from "@/components/notebook-history";
import { RuleQuestionGenerator } from "@/components/review/rule-question-generator";
import { Button } from "@/components/ui/button";
import type { Flashcard, Notebook, Quiz } from "@/lib/types";
import { cn } from "@/lib/utils";

export type StudyTarget = {
  tab: "decks" | "exams" | "games";
  id?: string;
};

export function ReviewStudio({
  notebook,
  cards,
  cardCount,
  dueCount,
  quizzes,
  generationDisabled,
  onGenerateMaterial,
  onQuizCreated,
  onFlashcardsCreated,
  onStudy,
  density = "detailed",
}: {
  notebook: Notebook;
  cards: Flashcard[];
  cardCount: number;
  dueCount?: number;
  quizzes: Quiz[];
  generationDisabled: boolean;
  onGenerateMaterial: (kind: "cards" | "quiz") => void;
  onQuizCreated: (quiz: Quiz) => void;
  onFlashcardsCreated: () => Promise<void>;
  onStudy: (target: StudyTarget) => void;
  onCollapse?: () => void;
  density?: "essential" | "detailed";
}) {
  const isDetailed = density === "detailed";
  const pendingCount = dueCount ?? cardCount;
  const studyRow =
    "ws-row h-auto min-h-10 w-full justify-start gap-2.5 whitespace-normal px-2.5 py-2 text-left text-[13px] font-medium leading-snug text-foreground";
  const notebookCards = cards.filter((card) => card.notebook_id === notebook.id);
  const actions = [
    { label: "Tarjetas", Icon: BookCopy, disabled: generationDisabled, run: () => onGenerateMaterial("cards") },
    { label: "Cuestionario", Icon: GraduationCap, disabled: generationDisabled, run: () => onGenerateMaterial("quiz") },
  ];

  return (
    <section
      className={cn("flex h-full min-w-0 flex-col", isDetailed ? "gap-4" : "gap-3")}
      aria-label="Material"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
            Estudio y material
          </h2>
          {isDetailed ? (
            <p className="mt-0.5 text-[12px] text-muted-foreground">
              Repasa tus tarjetas pendientes o genera nuevo material desde este cuaderno.
            </p>
          ) : null}
        </div>
        {cardCount > 0 ? (
          <Button
            size="sm"
            onClick={() => onStudy({ tab: "decks", id: notebook.id })}
            className="h-8 rounded-[7px] bg-primary px-3 text-[12.5px] font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
          >
            <Play className="h-3.5 w-3.5" aria-hidden />
            {pendingCount > 0
              ? `Estudiar ${pendingCount} ${pendingCount === 1 ? "pendiente" : "pendientes"}`
              : `Repasar ${cardCount} ${cardCount === 1 ? "tarjeta" : "tarjetas"}`}
          </Button>
        ) : null}
      </div>

      <div className="space-y-2 rounded-[9px] border border-[var(--ws-border)] bg-black/[0.015] p-3 dark:bg-white/[0.025]">
        <p className="text-[11.5px] font-semibold text-muted-foreground">Generar material</p>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Generar material desde las notas">
          {actions.map(({ label, Icon, disabled, run }) => (
            <Button
              key={label}
              variant="secondary"
              size="sm"
              disabled={disabled}
              onClick={run}
              className="h-8 rounded-[7px] text-[12px]"
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {label}
            </Button>
          ))}
          <RuleQuestionGenerator
            mode="quiz"
            notebooks={[notebook]}
            cards={cards}
            defaultNotebook={notebook.id}
            detailed={isDetailed}
            disabled={generationDisabled}
            buttonLabel="Rápido desde notas"
            buttonVariant="secondary"
            onQuizCreated={onQuizCreated}
            onFlashcardsCreated={onFlashcardsCreated}
          />
        </div>
      </div>

      {quizzes.length > 0 ? (
        <div className="space-y-1.5">
          <h3 className="text-[12px] font-semibold text-muted-foreground">Cuestionarios y exámenes</h3>
          <div className="divide-y divide-[var(--ws-border)] rounded-[9px] border border-[var(--ws-border)]">
            {quizzes.map((quiz) => (
              <Button
                key={quiz.id}
                size="sm"
                variant="ghost"
                className={studyRow}
                onClick={() => onStudy({ tab: "exams", id: quiz.id })}
              >
                <GraduationCap className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 flex-1 break-words">{quiz.title}</span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </Button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12px] font-semibold text-muted-foreground">
            Tarjetas recientes ({notebookCards.length})
          </h3>
          {notebookCards.length > 0 ? (
            <button
              type="button"
              onClick={() => onStudy({ tab: "decks", id: notebook.id })}
              className="text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
            >
              Ver mazo
            </button>
          ) : null}
        </div>
        {notebookCards.length === 0 ? (
          <p className="rounded-[9px] border border-[var(--ws-border)] px-3 py-5 text-center text-[12.5px] text-muted-foreground">
            Aún no hay tarjetas en este cuaderno. Pulsa «Tarjetas» para generarlas desde tus apuntes.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {notebookCards.slice(0, 6).map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => onStudy({ tab: "decks", id: notebook.id })}
                className="rounded-[9px] border border-[var(--ws-border)] bg-background/50 p-3 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
              >
                <p className="line-clamp-2 text-[12.5px] font-medium text-foreground">
                  {card.front}
                </p>
                <p className="mt-1 line-clamp-1 text-[11.5px] text-muted-foreground">
                  {card.back}
                </p>
              </button>
            ))}
          </div>
        )}
      </div>

      <NotebookHistory notebookId={notebook.id} />
    </section>
  );
}
