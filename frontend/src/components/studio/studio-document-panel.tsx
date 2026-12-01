"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  Check,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Network,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";

import { ChatComposer } from "@/components/studio/chat-composer";
import { MessageBubble, TypingBubble } from "@/components/studio/message-bubble";
import { PendingActionCard } from "@/components/studio/pending-action-card";
import { KIND_LABEL, dateLabel, fileSize, type Kind } from "@/lib/studio";
import type {
  AiOutput,
  AssistantMessage,
  ChatAttachment,
  DocumentFile,
  PendingAction,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type Props = {
  docInputRef: RefObject<HTMLInputElement>;
  uploadingDoc: boolean;
  setDocDragging: Dispatch<SetStateAction<boolean>>;
  uploadDocument: (file: File | null | undefined) => Promise<void>;
  docDragging: boolean;
  sourceFiles: DocumentFile[];
  docId: string;
  selectDocument: (id: string) => void;
  loading: boolean;
  selectedDocument: DocumentFile | null;
  busyKind: string | null;
  generate: (kind: Kind) => Promise<void>;
  outputs: AiOutput[];
  removeOutput: (id: string) => Promise<void>;
  downloadPdf: (output: AiOutput) => void;
  downloadWord: (output: AiOutput) => void;
  setDocMessages: Dispatch<SetStateAction<AssistantMessage[]>>;
  setPending: Dispatch<SetStateAction<PendingAction | null>>;
  docMessages: AssistantMessage[];
  docScrollRef: RefObject<HTMLDivElement>;
  pending: PendingAction | null;
  setDocInput: Dispatch<SetStateAction<string>>;
  sendingDocument: boolean;
  confirming: boolean;
  confirmPending: (approve: boolean) => Promise<void>;
  docInput: string;
  sendDocument: () => Promise<void>;
  listening: boolean;
  toggleMicrophone: (target: "chat" | "document") => void;
  docAttachments: ChatAttachment[];
  attachFiles: (
    files: FileList | File[] | null | undefined,
    target: "chat" | "document",
  ) => Promise<void>;
  removeAttachment: (target: "chat" | "document", index: number) => void;
  attachingMode: "chat" | "document" | null;
  embedded?: boolean;
  reduceMotion?: boolean;
  cookieOutfit?: readonly string[];
  sendBlocked?: boolean;
  sendBlockedMessage?: string | null;
};

export function StudioDocumentPanel({
  docInputRef,
  uploadingDoc,
  setDocDragging,
  uploadDocument,
  docDragging,
  sourceFiles,
  docId,
  selectDocument,
  loading,
  selectedDocument,
  busyKind,
  generate,
  outputs,
  removeOutput,
  downloadPdf,
  downloadWord,
  setDocMessages,
  docMessages,
  docScrollRef,
  pending,
  sendingDocument,
  confirming,
  confirmPending,
  docInput,
  setDocInput,
  sendDocument,
  listening,
  toggleMicrophone,
  docAttachments,
  attachFiles,
  removeAttachment,
  attachingMode,
  embedded = false,
  reduceMotion = false,
  cookieOutfit,
  sendBlocked = false,
  sendBlockedMessage = null,
}: Props) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <aside
        aria-label="Documentos y materiales"
        className="flex w-full shrink-0 flex-col border-b border-[color:var(--studio-edge)] bg-[color:var(--studio-pane)] lg:w-[296px] lg:border-b-0 lg:border-r"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
            setDocDragging(true);
          }
        }}
        onDragLeave={() => setDocDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDocDragging(false);
          void uploadDocument(event.dataTransfer.files?.[0]);
        }}
      >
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
            {uploadingDoc ? "Subiendo…" : "Subir documento"}
          </button>
          <input
            ref={docInputRef}
            type="file"
            accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.gif,.webp"
            className="hidden"
            onChange={(event) => {
              void uploadDocument(event.target.files?.[0]);
              event.target.value = "";
            }}
          />
          <p className="studio-detail-only mt-1.5 text-center text-[11px] text-[color:var(--studio-ink-muted)]">
            PDF, Word, Excel, TXT o imagen
          </p>
        </div>

        <div className="studio-side-body space-y-4">
          <div className="space-y-1">
            <p className="px-2 text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
              Tus apuntes ({sourceFiles.length})
            </p>
            {sourceFiles.map((file) => {
              const active = file.id === docId;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => selectDocument(file.id)}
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
              <p className="rounded-lg border border-dashed border-[color:var(--studio-edge-strong)] px-3 py-4 text-center text-[12px] text-[color:var(--studio-ink-muted)]">
                Sube tus apuntes para empezar
              </p>
            )}
          </div>

          {selectedDocument && (
            <div className="space-y-2 border-t border-[color:var(--studio-edge)] pt-3">
              <p className="px-1 text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
                Generar con IA
              </p>
              <div className="grid grid-cols-3 gap-1">
                {(["summary", "infographic", "mindmap"] as Kind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    disabled={busyKind !== null}
                    onClick={() => void generate(kind)}
                    className="studio-btn h-8 px-1.5 text-[11px]"
                  >
                    {busyKind === `${selectedDocument.id}:${kind}` ? (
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

          <div className="space-y-2 border-t border-[color:var(--studio-edge)] pt-3">
            <p className="px-1 text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
              Resultados generados
            </p>
            <div className="space-y-1.5">
              {outputs.slice(0, 8).map((output) => (
                <div
                  key={output.id}
                  className="rounded-lg border border-[color:var(--studio-edge)] bg-[color:var(--studio-control)] p-2.5"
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
                        <Download className="h-3 w-3" strokeWidth={1.6} /> PDF
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => downloadWord(output)}
                      className="studio-btn h-7 px-2 text-[11px]"
                    >
                      <FileText className="h-3 w-3" strokeWidth={1.6} /> Word
                    </button>
                    <button
                      type="button"
                      onClick={() => window.open("https://www.canva.com/create/", "_blank", "noopener,noreferrer")}
                      className="studio-btn studio-btn-ghost h-7 px-2 text-[11px]"
                    >
                      <ExternalLink className="h-3 w-3" strokeWidth={1.6} /> Canva
                    </button>
                  </div>
                </div>
              ))}
              {outputs.length === 0 && (
                <p className="rounded-lg border border-dashed border-[color:var(--studio-edge-strong)] px-3 py-4 text-center text-[11.5px] text-[color:var(--studio-ink-muted)]">
                  Todavía no has generado ningún resumen, infografía ni mapa mental
                </p>
              )}
            </div>
          </div>
        </div>
      </aside>

      <section className="flex min-h-[420px] min-w-0 flex-1 flex-col bg-[color:var(--studio-canvas)] lg:min-h-0">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[color:var(--studio-edge)] bg-[color:var(--studio-control)] px-4 py-2.5">
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
              Documento activo
            </p>
            <p className="truncate text-[13px] font-semibold text-[color:var(--studio-ink)]">
              {selectedDocument?.filename ?? "Elige un documento"}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (pending || confirming || sendingDocument) return;
              setDocMessages([]);
            }}
            disabled={docMessages.length === 0 || pending !== null || confirming || sendingDocument}
            className="studio-btn h-8 px-2.5 text-[12px]"
          >
            Nueva
          </button>
        </div>

        <div ref={docScrollRef} className="studio-scroll">
          <div className="mx-auto flex min-h-full w-full max-w-[740px] flex-col justify-end gap-4">
            {docMessages.length === 0 && !pending ? (
              <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[color:var(--studio-edge)] bg-[color:var(--studio-control)] text-[color:var(--studio-ink-muted)]">
                  <FileText className="h-5 w-5" strokeWidth={1.6} />
                </span>
                <h3 className="mt-3 text-[18px] font-semibold text-[color:var(--studio-ink)]">
                  Consulta tus apuntes
                </h3>
                <p className="studio-detail-only mt-1 max-w-sm text-[13px] leading-5 text-[color:var(--studio-ink-muted)]">
                  Sube un PDF, Word, Excel, texto o imagen para preguntar sobre su contenido o generar un resumen
                </p>
              </div>
            ) : (
              <>
                {docMessages.map((message) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    reduceMotion={reduceMotion}
                    cookieOutfit={cookieOutfit}
                  />
                ))}
                {sendingDocument && (
                  <TypingBubble
                    label="Leyendo el documento…"
                    reduceMotion={reduceMotion}
                    cookieOutfit={cookieOutfit}
                  />
                )}
                {pending && (
                  <PendingActionCard
                    pending={pending}
                    confirming={confirming}
                    onConfirm={(approve) => void confirmPending(approve)}
                  />
                )}
              </>
            )}
          </div>
        </div>

        <div
          className={cn(
            "studio-composer-dock",
            !embedded && "studio-composer-dock-gutter",
          )}
        >
          <div className="mx-auto w-full max-w-[740px]">
            <ChatComposer
              value={docInput}
              onChange={setDocInput}
              onSend={() => void sendDocument()}
              sending={sendingDocument}
              listening={listening}
              onToggleMic={() => toggleMicrophone("document")}
              placeholder={
                selectedDocument
                  ? `Pregunta sobre «${selectedDocument.filename}»…`
                  : "Elige o sube un documento para empezar"
              }
              disabled={!selectedDocument}
              contextLabel={selectedDocument?.filename ?? null}
              onClearContext={() => selectDocument("")}
              attachments={docAttachments}
              onAttachFiles={(files) => void attachFiles(files, "document")}
              onRemoveAttachment={(index) => removeAttachment("document", index)}
              attaching={attachingMode === "document"}
              sendBlocked={sendBlocked}
              sendBlockedMessage={sendBlockedMessage}
              hint="El documento se usa como contexto. Comprueba los datos importantes."
            />
          </div>
        </div>
      </section>
    </div>
  );
}
