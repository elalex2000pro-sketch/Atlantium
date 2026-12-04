import {
  FileText,
  Gamepad2,
  GraduationCap,
  Layers,
  PanelRightClose,
  StickyNote,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Notebook, Quiz } from "@/lib/types";
import { cn } from "@/lib/utils";

const summaryPrompt =
  "Crea y guarda un resumen de las ideas principales de las fuentes seleccionadas.";

export type StudyTarget = {
  tab: "decks" | "exams" | "games";
  id?: string;
  cardIds?: string[];
};

export function ReviewStudio({
  notebook,
  cardCount,
  quizzes,
  disabled,
  generationDisabled,
  onGenerate,
  onGenerateMaterial,
  onStudy,
  onCollapse,
  density = "detailed",
}: {
  notebook: Notebook;
  cardCount: number;
  quizzes: Quiz[];
  disabled: boolean;
  generationDisabled: boolean;
  onGenerate: (question: string) => void;
  onGenerateMaterial: (kind: "cards" | "quiz") => void;
  onStudy: (target: StudyTarget) => void;
  onCollapse?: () => void;
  density?: "essential" | "detailed";
}) {
  const isDetailed = density === "detailed";
  const actions = [
    { label: "Resumen", Icon: FileText, disabled, run: () => onGenerate(summaryPrompt) },
    { label: "Tarjetas", Icon: Layers, disabled: generationDisabled, run: () => onGenerateMaterial("cards") },
    { label: "Cuestionario", Icon: GraduationCap, disabled: generationDisabled, run: () => onGenerateMaterial("quiz") },
  ];

  return (
    <section
      className={cn("flex h-full flex-col", isDetailed ? "gap-4" : "gap-3")}
      aria-label="Studio"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white/95">
          Studio
        </h2>
        {onCollapse && (
          <button
            type="button"
            onClick={onCollapse}
            aria-label="Plegar panel de Studio"
            title="Plegar Studio"
            className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-black/[0.05] hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35 lg:inline-flex dark:text-white/45 dark:hover:bg-white/[0.08] dark:hover:text-white/85"
          >
            <PanelRightClose className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="grid gap-1.5">
        {actions.map(({ label, Icon, disabled, run }) => (
          <Button
            key={label}
            variant="secondary"
            disabled={disabled}
            onClick={run}
            className={cn(
              "justify-start gap-2.5 rounded-xl border border-black/[0.07] bg-white/75 font-medium text-slate-800 hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-white/90 dark:hover:bg-white/[0.1]",
              isDetailed ? "h-10 px-3 text-[13px]" : "h-9 px-2.5 text-[12.5px]",
            )}
          >
            <Icon className="h-4 w-4 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
            <span>{label}</span>
          </Button>
        ))}
        <p className="text-[12px] leading-5 text-slate-500 dark:text-white/50">
          Las tarjetas y los cuestionarios se crean a partir de los apuntes guardados.
        </p>
      </div>

      <div className="space-y-2 border-t border-black/[0.07] pt-3.5 dark:border-white/[0.08]">
        <h3 className="text-[12px] font-semibold text-slate-700 dark:text-white/80">
          Material de estudio
        </h3>
        {cardCount === 0 && quizzes.length === 0 && (
          <p className="text-[12px] leading-5 text-slate-500 dark:text-white/50">
            El material que crees aparecerá aquí.
          </p>
        )}
        {cardCount > 0 && (
          <Button
            size="sm"
            variant="outline"
            className="h-auto w-full justify-start gap-2 rounded-xl border-black/[0.08] bg-white/70 px-3 py-2 text-left text-[12.5px] font-medium text-slate-800 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.08]"
            onClick={() => onStudy({ tab: "decks", id: notebook.id })}
          >
            <Layers className="h-3.5 w-3.5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
            <span>
              Estudiar {cardCount} {cardCount === 1 ? "tarjeta" : "tarjetas"}
            </span>
          </Button>
        )}
        {cardCount >= 2 && (
          <Button
            size="sm"
            variant="outline"
            className="h-auto w-full justify-start gap-2 rounded-xl border-black/[0.08] bg-white/70 px-3 py-2 text-left text-[12.5px] font-medium text-slate-800 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.08]"
            onClick={() => onStudy({ tab: "games" })}
          >
            <Gamepad2 className="h-3.5 w-3.5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
            <span>Minijuegos</span>
          </Button>
        )}
        {quizzes.map((quiz) => (
          <Button
            key={quiz.id}
            size="sm"
            variant="outline"
            className="h-auto w-full justify-start gap-2 whitespace-normal rounded-xl border-black/[0.08] bg-white/70 px-3 py-2 text-left text-[12.5px] font-medium text-slate-800 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/85 dark:hover:bg-white/[0.08]"
            onClick={() => onStudy({ tab: "exams", id: quiz.id })}
          >
            <GraduationCap className="h-3.5 w-3.5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
            <span className="min-w-0 flex-1 break-words">{quiz.title}</span>
          </Button>
        ))}
      </div>

      <div id="review-notes" className="space-y-2 border-t border-black/[0.07] pt-3.5 dark:border-white/[0.08]">
        <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-700 dark:text-white/80">
          <StickyNote className="h-3.5 w-3.5 text-slate-400 dark:text-white/45" aria-hidden />
          Notas guardadas
        </h3>
        {notebook.content.trim() ? (
          <div className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-black/[0.06] bg-white/65 p-3 text-[12.5px] leading-5 text-slate-700 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-white/75">
            {notebook.content}
          </div>
        ) : (
          <p className="text-[12px] leading-5 text-slate-500 dark:text-white/50">
            Guarda una respuesta del chat o genera un resumen.
          </p>
        )}
      </div>
    </section>
  );
}
