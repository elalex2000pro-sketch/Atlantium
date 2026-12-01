import Link from "next/link";
import { BookOpen, FileText, PanelLeftClose, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { NotebookCitation, NotebookSource } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface ReviewSourceSummary {
  totalCards: number;
  learnedCards: number;
  dueCards: number;
  quizCount: number;
}

export function ReviewSources({
  notebookId,
  sources,
  selected,
  citation,
  onSelect,
  onCollapse,
  density = "detailed",
  summary,
  hasNotes = false,
}: {
  notebookId: string;
  sources: NotebookSource[];
  selected: string[];
  citation: NotebookCitation | null;
  onSelect: (ids: string[]) => void;
  onCollapse?: () => void;
  density?: "essential" | "detailed";
  summary?: ReviewSourceSummary;
  hasNotes?: boolean;
}) {
  const isDetailed = density === "detailed";
  const progressPercent =
    summary && summary.totalCards > 0
      ? Math.round((summary.learnedCards / summary.totalCards) * 100)
      : 0;

  return (
    <section
      className={cn("flex h-full flex-col", isDetailed ? "gap-4" : "gap-3")}
      aria-label="Fuentes"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white/95">
            Fuentes
          </h2>
          {sources.length > 0 && (
            <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600 dark:bg-white/[0.08] dark:text-white/60">
              {selected.length}/{sources.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Link
            href={`/notebooks?addSource=${notebookId}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white/70 px-2.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35 dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-white/80 dark:hover:bg-white/[0.1]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden />
            Añadir
            <span className="sr-only"> una fuente</span>
          </Link>
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              aria-label="Plegar panel de Fuentes"
              title="Plegar Fuentes"
              className="hidden h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-black/[0.05] hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/35 lg:inline-flex dark:text-white/45 dark:hover:bg-white/[0.08] dark:hover:text-white/85"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {sources.length === 0 ? (
        <div className="rounded-xl border border-dashed border-black/[0.1] bg-black/[0.015] p-3.5 text-[12.5px] leading-5 text-slate-500 dark:border-white/[0.1] dark:bg-white/[0.02] dark:text-white/55">
          {hasNotes ? (
            <p className="text-slate-700 dark:text-white/75">
              Apuntes guardados de este cuaderno.
            </p>
          ) : (
            <p>Añade un libro o documento para consultar este cuaderno.</p>
          )}
          <Link
            href={`/notebooks?addSource=${notebookId}`}
            className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-[#0066FF] hover:underline dark:text-[#6ea8ff]"
          >
            Añadir una fuente
          </Link>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-[11.5px] text-slate-600 hover:text-slate-900 dark:text-white/60 dark:hover:text-white"
              onClick={() =>
                onSelect(
                  selected.length === sources.length
                    ? []
                    : sources.map((source) => source.id),
                )
              }
            >
              {selected.length === sources.length
                ? "Deseleccionar todas"
                : "Seleccionar todas"}
            </Button>
          </div>
          <ul className="max-h-[34vh] space-y-1.5 overflow-y-auto pr-0.5">
            {sources.map((source) => {
              const Icon = source.kind === "book" ? BookOpen : FileText;
              const isSelected = selected.includes(source.id);
              const isCited = citation?.source_id === source.id;
              return (
                <li key={source.id}>
                  <label
                    className={cn(
                      "flex cursor-pointer items-start gap-2.5 rounded-xl border transition-colors",
                      isDetailed ? "px-3 py-2.5" : "px-2.5 py-2",
                      isCited
                        ? "border-[#0066FF]/40 bg-[#0066FF]/[0.08] dark:border-[#6ea8ff]/40 dark:bg-[#0066FF]/15"
                        : isSelected
                          ? "border-black/[0.07] bg-white/70 hover:border-black/[0.12] dark:border-white/[0.09] dark:bg-white/[0.05] dark:hover:border-white/[0.16]"
                          : "border-transparent bg-transparent hover:bg-black/[0.03] dark:hover:bg-white/[0.04]",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-1 h-3.5 w-3.5 shrink-0 accent-[#0066FF]"
                      checked={isSelected}
                      onChange={(event) =>
                        onSelect(
                          event.target.checked
                            ? [...selected, source.id]
                            : selected.filter((id) => id !== source.id),
                        )
                      }
                    />
                    <span
                      className={cn(
                        "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg",
                        source.kind === "book"
                          ? "bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#0066FF]/20 dark:text-[#8ab9ff]"
                          : "bg-slate-900/[0.06] text-slate-600 dark:bg-white/[0.08] dark:text-white/70",
                      )}
                    >
                      <Icon aria-hidden className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[12.5px] font-medium leading-4 text-slate-800 dark:text-white/90">
                        {source.title}
                      </span>
                      {isDetailed && (
                        <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-white/45">
                          {source.kind === "book" ? "Libro" : "Documento"}
                        </span>
                      )}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {citation && (
        <div
          aria-live="polite"
          className="rounded-xl border border-[#0066FF]/25 bg-[#0066FF]/[0.05] p-3 text-[12.5px] dark:border-[#6ea8ff]/30 dark:bg-[#0066FF]/10"
        >
          <p className="break-words font-semibold text-slate-900 dark:text-white/90">
            [{citation.number}] {citation.title}
          </p>
          {citation.page && (
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-white/50">
              Pág. {citation.page}
              {citation.page_end && citation.page_end !== citation.page
                ? `–${citation.page_end}`
                : ""}
            </p>
          )}
          <blockquote className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-[12px] leading-5 text-slate-700 dark:text-white/75">
            {citation.fragment}
          </blockquote>
        </div>
      )}

      {summary && (
        <div className="mt-auto border-t border-black/[0.07] pt-3.5 dark:border-white/[0.08]">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-[11.5px] font-semibold text-slate-700 dark:text-white/80">
              Progreso de estudio
            </p>
            <span className="text-[11.5px] font-semibold tabular-nums text-slate-900 dark:text-white/90">
              {progressPercent}%
            </span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-900/[0.08] dark:bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-[#0066FF]"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          {isDetailed && (
            <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded-lg bg-black/[0.03] px-1.5 py-1.5 dark:bg-white/[0.04]">
                <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white/90">
                  {summary.totalCards}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-white/45">Tarjetas</p>
              </div>
              <div className="rounded-lg bg-black/[0.03] px-1.5 py-1.5 dark:bg-white/[0.04]">
                <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white/90">
                  {summary.dueCards}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-white/45">Pendientes</p>
              </div>
              <div className="rounded-lg bg-black/[0.03] px-1.5 py-1.5 dark:bg-white/[0.04]">
                <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white/90">
                  {summary.quizCount}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-white/45">Exámenes</p>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
