import {
  ChevronRight,
  Gamepad2,
  GraduationCap,
  Layers,
  PanelRightClose,
  StickyNote,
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
  quizzes,
  generationDisabled,
  onGenerateMaterial,
  onQuizCreated,
  onFlashcardsCreated,
  onStudy,
  onCollapse,
  density = "detailed",
}: {
  notebook: Notebook;
  cards: Flashcard[];
  cardCount: number;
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
  const studyRow = "ws-row h-auto min-h-10 w-full justify-start gap-2.5 whitespace-normal px-2.5 py-2 text-left text-[13px] font-medium leading-snug text-foreground";
  const actions = [
    { label: "Tarjetas", Icon: Layers, disabled: generationDisabled, run: () => onGenerateMaterial("cards") },
    { label: "Cuestionario", Icon: GraduationCap, disabled: generationDisabled, run: () => onGenerateMaterial("quiz") },
  ];

  return (
    <section
      className={cn("flex min-w-0 flex-col", isDetailed ? "gap-4" : "gap-3")}
      aria-label="Material"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white/95">
          Material
        </h2>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Plegar panel de material"
            title="Plegar material"
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-black/[0.05] hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35 lg:inline-flex dark:text-white/45 dark:hover:bg-white/[0.08] dark:hover:text-white/85"
          >
            <PanelRightClose className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] xl:gap-5">
        <div className="min-w-0">
          <div className="divide-y divide-border border-y border-border">
            {cardCount === 0 && quizzes.length === 0 && (
              <p className="px-2.5 py-4 text-[13px] leading-5 text-muted-foreground">
                Crea tarjetas o un cuestionario a partir de tus notas.
              </p>
            )}
            {cardCount > 0 && (
              <Button
                size="sm"
                variant="ghost"
                className={studyRow}
                onClick={() => onStudy({ tab: "decks", id: notebook.id })}
              >
                <Layers className="h-3.5 w-3.5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
                <span className="flex-1">
                  Estudiar {cardCount} {cardCount === 1 ? "tarjeta" : "tarjetas"}
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </Button>
            )}
            {cardCount >= 2 && (
              <Button
                size="sm"
                variant="ghost"
                className={studyRow}
                onClick={() => onStudy({ tab: "games", id: notebook.id })}
              >
                <Gamepad2 className="h-3.5 w-3.5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
                <span className="flex-1">Minijuegos</span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </Button>
            )}
            {quizzes.map((quiz) => (
              <Button
                key={quiz.id}
                size="sm"
                variant="ghost"
                className={studyRow}
                onClick={() => onStudy({ tab: "exams", id: quiz.id })}
              >
                <GraduationCap className="h-3.5 w-3.5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
                <span className="min-w-0 flex-1 break-words">{quiz.title}</span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </Button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-1.5" role="group" aria-label="Generar material desde las notas">
            <span className="mr-1 text-[12px] font-medium text-muted-foreground">Generar</span>
            {actions.map(({ label, Icon, disabled, run }) => (
              <Button key={label} variant="secondary" size="sm" disabled={disabled} onClick={run}>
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
              buttonLabel="Por reglas"
              buttonVariant="outline"
              onQuizCreated={onQuizCreated}
              onFlashcardsCreated={onFlashcardsCreated}
            />
          </div>
        </div>

        <div className="min-w-0 space-y-2 border-t border-border pt-3 xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0">
          <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-700 dark:text-white/80">
            <StickyNote className="h-3.5 w-3.5 text-slate-400 dark:text-white/45" aria-hidden />
            Notas guardadas
          </h3>
          {notebook.content.trim() ? (
            <div className="max-h-40 overflow-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed text-muted-foreground sm:max-h-48">
              {notebook.content}
            </div>
          ) : (
            <p className="text-[12px] leading-5 text-slate-500 dark:text-white/50">
              Este cuaderno todavía no tiene notas.
            </p>
          )}
          <NotebookHistory notebookId={notebook.id} />
        </div>
      </div>
    </section>
  );
}
