import Link from "next/link";
import { BookOpen, FileText, Pencil, Plus, StickyNote } from "lucide-react";
import type { NotebookSource } from "@/lib/types";
import { cn, stripMarkdownPreview } from "@/lib/utils";

export interface ReviewSourceSummary {
  totalCards: number;
  learnedCards: number;
  dueCards: number;
  quizCount: number;
}

export function ReviewSources({
  notebookId,
  sources,
  density = "detailed",
  hasNotes = false,
  noteContent = "",
}: {
  notebookId: string;
  sources: NotebookSource[];
  onCollapse?: () => void;
  density?: "essential" | "detailed";
  summary?: ReviewSourceSummary;
  hasNotes?: boolean;
  noteContent?: string;
}) {
  const isDetailed = density === "detailed";
  const notePreview = stripMarkdownPreview(noteContent, 260);

  return (
    <section
      className={cn("flex min-w-0 flex-col", isDetailed ? "gap-4" : "gap-3")}
      aria-label="Fuentes"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="text-[14.5px] font-semibold tracking-[-0.015em] text-foreground">
            Fuentes
          </h2>
          {sources.length > 0 && (
            <span className="rounded-full bg-black/[0.045] px-1.5 py-0.2 text-[11px] tabular-nums text-muted-foreground dark:bg-white/[0.08]">
              {sources.length}
            </span>
          )}
        </div>
        <Link
          href={`/notebooks?addSource=${notebookId}`}
          className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.045] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/[0.08]"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />
          Añadir
          <span className="sr-only"> una fuente</span>
        </Link>
      </div>

      <div className="space-y-2 rounded-[9px] border border-[var(--ws-border)] bg-black/[0.015] p-3 dark:bg-white/[0.025]">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[12px] font-semibold text-foreground">
            <StickyNote className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            Apuntes del cuaderno
          </span>
          <Link
            href="/documents"
            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
          >
            <Pencil className="h-3 w-3" aria-hidden />
            Editar cuaderno
          </Link>
        </div>
        {hasNotes && notePreview ? (
          <p className="line-clamp-6 text-[12.5px] leading-relaxed text-muted-foreground">
            {notePreview}
          </p>
        ) : (
          <p className="text-[12px] text-muted-foreground">
            Este cuaderno todavía no tiene notas escritas.
          </p>
        )}
      </div>

      {sources.length === 0 ? (
        <p className="text-[12px] leading-5 text-muted-foreground">
          Puedes enlazar PDFs o documentos desde Añadir.
        </p>
      ) : (
        <ul className="max-h-[34vh] divide-y divide-[var(--ws-border)] overflow-y-auto">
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
                    "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md",
                    source.kind === "book"
                      ? "bg-primary/10 text-primary"
                      : "bg-black/[0.05] text-muted-foreground dark:bg-white/[0.08]",
                  )}
                >
                  <Icon aria-hidden className="h-3.5 w-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-[12.5px] font-medium leading-4 text-foreground">
                    {source.title}
                  </span>
                  {isDetailed && (
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {source.kind === "book" ? "Libro" : "Documento"}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
