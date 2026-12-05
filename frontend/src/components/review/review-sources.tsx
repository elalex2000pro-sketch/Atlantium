import Link from "next/link";
import { BookOpen, FileText, PanelLeftClose, Plus } from "lucide-react";
import type { NotebookSource } from "@/lib/types";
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
  onCollapse,
  density = "detailed",
  summary,
  hasNotes = false,
}: {
  notebookId: string;
  sources: NotebookSource[];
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
      className={cn("flex min-w-0 flex-col", isDetailed ? "gap-4" : "gap-3")}
      aria-label="Fuentes"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white/95">
            Fuentes
          </h2>
          {sources.length > 0 && (
            <span className="text-xs tabular-nums text-muted-foreground">
              {sources.length}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Link
            href={`/notebooks?addSource=${notebookId}`}
            className="inline-flex h-8 items-center gap-1.5 ws-row px-2 text-[12px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
        <p className="text-[13px] leading-5 text-muted-foreground">
          {hasNotes ? "Este cuaderno solo contiene notas." : "Añade un libro o documento como fuente."}
        </p>
      ) : (
        <ul className="max-h-[34vh] divide-y divide-border overflow-y-auto">
          {sources.map((source) => {
            const Icon = source.kind === "book" ? BookOpen : FileText;
            return (
              <li
                key={source.id}
                className={cn(
                  "flex items-start gap-2.5",
                  isDetailed ? "py-2.5" : "py-2",
                )}
              >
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
              </li>
            );
          })}
        </ul>
      )}

      {summary && (
        <div className="border-t border-border pt-3">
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
            <div className="mt-2.5 grid grid-cols-3 gap-1">
              <div className="min-w-0">
                <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white/90">
                  {summary.totalCards}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-white/45">Tarjetas</p>
              </div>
              <div className="min-w-0">
                <p className="text-[13px] font-semibold tabular-nums text-slate-900 dark:text-white/90">
                  {summary.dueCards}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-white/45">Pendientes</p>
              </div>
              <div className="min-w-0">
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
