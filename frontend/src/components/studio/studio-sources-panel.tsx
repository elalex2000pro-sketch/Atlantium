"use client";

import { useEffect, useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  BookOpen,
  Check,
  ChevronsRight,
  Download,
  FileText,
  Loader2,
  Network,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";

import type { OpenBookContext } from "@/lib/book-context";
import { KIND_LABEL, dateLabel, fileSize, type Kind } from "@/lib/studio";
import type { AiOutput, DocumentFile } from "@/lib/types";
import { cn } from "@/lib/utils";

interface StudioSourcesPanelProps {
  docInputRef: RefObject<HTMLInputElement>;
  uploadingDoc: boolean;
  docDragging: boolean;
  setDocDragging: Dispatch<SetStateAction<boolean>>;
  uploadDocument: (file: File | null | undefined) => Promise<void>;
  sourceFiles: DocumentFile[];
  activeDocumentId: string;
  onSelectSource: (id: string) => void;
  loading: boolean;
  openBook: OpenBookContext | null;
  useBookContext: boolean;
  setUseBookContext: Dispatch<SetStateAction<boolean>>;
  askAboutBook: (prompt: string) => void;
  sendingChat: boolean;
  sendBlocked: boolean;
  busyKind: string | null;
  generate: (kind: Kind, targetDocId?: string) => Promise<void>;
  outputs: AiOutput[];
  removeOutput: (id: string) => Promise<void>;
  downloadPdf: (output: AiOutput) => void;
  downloadWord: (output: AiOutput) => void;
  onClose: () => void;
  isOverlay: boolean;
}

export function StudioSourcesPanel({
  docInputRef,
  uploadingDoc,
  docDragging,
  setDocDragging,
  uploadDocument,
  sourceFiles,
  activeDocumentId,
  onSelectSource,
  loading,
  openBook,
  useBookContext,
  setUseBookContext,
  askAboutBook,
  sendingChat,
  sendBlocked,
  busyKind,
  generate,
  outputs,
  removeOutput,
  downloadPdf,
  downloadWord,
  onClose,
  isOverlay,
}: StudioSourcesPanelProps) {
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const activeDocument = sourceFiles.find((file) => file.id === activeDocumentId) ?? null;

  useEffect(() => {
    if (!isOverlay) return;
    closeRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        const toggle = document.querySelector<HTMLButtonElement>("[data-studio-sources-toggle]");
        toggle?.focus({ preventScroll: true });
        return;
      }
      if (event.key === "Tab") {
        const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), [href], [tabindex="0"]',
        );
        if (!focusable?.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOverlay]);

  return (
    <aside
      ref={panelRef}
      aria-label="Fuentes y documentos"
      data-studio-sources-panel
      className="studio-side-panel studio-side-panel-right"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDocDragging(true);
        }
      }}
      onDragLeave={(event) => {
        const related = event.relatedTarget;
        if (related instanceof Node && event.currentTarget.contains(related)) return;
        setDocDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDocDragging(false);
        void uploadDocument(event.dataTransfer.files?.[0]);
      }}
    >
      <div className="studio-side-header">
        <div className="flex items-center gap-2">
          <h2 className="text-[14px] font-semibold text-[color:var(--studio-ink)]">
            Fuentes
          </h2>
          {sourceFiles.length > 0 && (
            <span className="text-[11px] tabular-nums text-[color:var(--studio-ink-muted)]">
              {sourceFiles.length}
            </span>
          )}
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className="studio-icon-btn"
          aria-label="Ocultar fuentes"
          title="Ocultar fuentes"
        >
          <ChevronsRight className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </div>

      <div className="border-b border-[color:var(--studio-edge)] p-3">
        <button
          type="button"
          onClick={() => docInputRef.current?.click()}
          disabled={uploadingDoc}
          className={cn(
            "studio-btn h-9 w-full",
            docDragging && "border-[color:var(--studio-accent)] bg-[color:var(--studio-surface-selected)]",
          )}
        >
          {uploadingDoc ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Plus className="h-4 w-4" strokeWidth={1.75} />
          )}
          {uploadingDoc ? "Subiendo…" : "Añadir fuente"}
        </button>
        <input
          ref={docInputRef}
          type="file"
          accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.gif,.webp"
          className="hidden"
          aria-label="Subir fuente documental"
          onChange={(event) => {
            void uploadDocument(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <p className="studio-detail-only mt-1.5 text-center text-[11px] text-[color:var(--studio-ink-muted)]">
          PDF, Word, Excel, texto o imagen
        </p>
      </div>

      <div className="studio-side-body space-y-4">
        {openBook && (
          <div className="space-y-2 rounded-[10px] border border-[color:var(--studio-edge)] bg-[color:var(--studio-control)] p-2.5">
            <div className="flex items-start gap-2">
              <BookOpen
                className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--studio-accent)]"
                strokeWidth={1.6}
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12.5px] font-medium text-[color:var(--studio-ink)]">
                  {openBook.title}
                </p>
                <p className="text-[11px] tabular-nums text-[color:var(--studio-ink-muted)]">
                  PDF abierto · pág. {openBook.page} de {openBook.pages}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setUseBookContext((value) => !value)}
                aria-pressed={useBookContext}
                className={cn(
                  "studio-btn h-7 px-2 text-[11px]",
                  useBookContext && "studio-btn-primary",
                )}
              >
                {useBookContext ? "Contexto ON" : "Contexto OFF"}
              </button>
              {useBookContext && (
                <>
                  <button
                    type="button"
                    disabled={sendingChat || sendBlocked}
                    onClick={() =>
                      askAboutBook("Hazme un resumen claro de esta página o capítulo del PDF.")
                    }
                    className="studio-btn studio-btn-ghost h-7 px-2 text-[11px]"
                  >
                    Resumen
                  </button>
                  <button
                    type="button"
                    disabled={sendingChat || sendBlocked}
                    onClick={() =>
                      askAboutBook(
                        "Crea un mapa mental de este texto del PDF, con la idea central y las ramas de ideas principales.",
                      )
                    }
                    className="studio-btn studio-btn-ghost h-7 px-2 text-[11px]"
                  >
                    Mapa mental
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <div className="space-y-1">
          {sourceFiles.map((file) => {
            const active = file.id === activeDocumentId;
            return (
              <button
                key={file.id}
                type="button"
                onClick={() => onSelectSource(active ? "" : file.id)}
                aria-pressed={active}
                className={cn("studio-list-item", active && "studio-list-item-active")}
              >
                <FileText
                  className={cn(
                    "h-4 w-4 shrink-0",
                    active
                      ? "text-[color:var(--studio-accent)]"
                      : "text-[color:var(--studio-ink-muted)]",
                  )}
                  strokeWidth={1.6}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium">
                    {file.filename}
                  </span>
                  <span className="studio-detail-only block text-[11px] tabular-nums text-[color:var(--studio-ink-muted)]">
                    {fileSize(file.size_bytes)} · {dateLabel(file.created_at)}
                  </span>
                </span>
                {active && (
                  <Check
                    className="h-3.5 w-3.5 shrink-0 text-[color:var(--studio-accent)]"
                    strokeWidth={2}
                  />
                )}
              </button>
            );
          })}
          {!loading && sourceFiles.length === 0 && (
            <p className="rounded-[10px] border border-dashed border-[color:var(--studio-edge-strong)] px-3 py-5 text-center text-[12px] text-[color:var(--studio-ink-muted)]">
              Añade tus apuntes o PDFs para usarlos como contexto
            </p>
          )}
        </div>

        {activeDocument && (
          <div className="space-y-2 border-t border-[color:var(--studio-edge)] pt-3">
            <p className="px-1 text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
              Generar desde fuente activa
            </p>
            <div className="grid grid-cols-3 gap-1">
              {(["summary", "infographic", "mindmap"] as Kind[]).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  disabled={busyKind !== null}
                  onClick={() => void generate(kind, activeDocument.id)}
                  className="studio-btn h-8 px-1.5 text-[11px]"
                >
                  {busyKind === `${activeDocument.id}:${kind}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : kind === "summary" ? (
                    <Sparkles className="h-3.5 w-3.5" strokeWidth={1.6} />
                  ) : kind === "infographic" ? (
                    <Wand2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                  ) : (
                    <Network className="h-3.5 w-3.5" strokeWidth={1.6} />
                  )}
                  <span className="truncate">{KIND_LABEL[kind]}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {outputs.length > 0 && (
          <div className="space-y-2 border-t border-[color:var(--studio-edge)] pt-3">
            <p className="px-1 text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
              Materiales generados ({outputs.length})
            </p>
            <div className="space-y-1.5">
              {outputs.slice(0, 8).map((output) => (
                <div
                  key={output.id}
                  className="rounded-[10px] border border-[color:var(--studio-edge)] bg-[color:var(--studio-control)] p-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10.5px] font-medium text-[color:var(--studio-ink-muted)]">
                        {KIND_LABEL[output.kind] ?? output.kind}
                      </p>
                      <p className="truncate text-[12px] font-medium text-[color:var(--studio-ink)]">
                        {output.title}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void removeOutput(output.id)}
                      className="studio-icon-btn h-7 w-7"
                      aria-label="Eliminar resultado"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {output.output_document_id && (
                      <button
                        type="button"
                        onClick={() => downloadPdf(output)}
                        className="studio-btn h-7 px-2 text-[11px]"
                      >
                        <Download className="h-3 w-3" strokeWidth={1.6} />
                        PDF
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => downloadWord(output)}
                      className="studio-btn h-7 px-2 text-[11px]"
                    >
                      <FileText className="h-3 w-3" strokeWidth={1.6} />
                      Word
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
