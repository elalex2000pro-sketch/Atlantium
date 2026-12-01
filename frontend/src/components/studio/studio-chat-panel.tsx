"use client";

import { useRef } from "react";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { BookOpen, FileText, Loader2, X } from "lucide-react";

import { CookieOrb } from "@/components/cookie-button";
import { ChatComposer } from "@/components/studio/chat-composer";
import { MessageBubble, TypingBubble } from "@/components/studio/message-bubble";
import { PendingActionCard } from "@/components/studio/pending-action-card";
import type { OpenBookContext } from "@/lib/book-context";
import {
  ACADEMIC_MODES,
  type AcademicModeId,
  type StudioMode,
} from "@/lib/studio";
import type {
  AssistantMessage,
  AssistantStatus,
  ChatAttachment,
  DocumentFile,
  PendingAction,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type Props = {
  chatScrollRef: RefObject<HTMLDivElement>;
  embedded: boolean;
  loading: boolean;
  messages: AssistantMessage[];
  pending: PendingAction | null;
  setChatInput: Dispatch<SetStateAction<string>>;
  status: AssistantStatus | null;
  sendingChat: boolean;
  confirming: boolean;
  confirmPending: (approve: boolean) => Promise<void>;
  openBook: OpenBookContext | null;
  useBookContext: boolean;
  setUseBookContext: Dispatch<SetStateAction<boolean>>;
  askAboutBook: (prompt: string) => void;
  sourceFiles: DocumentFile[];
  chatDocumentId: string;
  setChatDocumentId: Dispatch<SetStateAction<string>>;
  chatInput: string;
  sendChat: (override?: string) => Promise<void>;
  listening: boolean;
  toggleMicrophone: (target: "chat" | "document") => void;
  chatAttachments: ChatAttachment[];
  attachFiles: (
    files: FileList | File[] | null | undefined,
    target: "chat" | "document",
  ) => Promise<void>;
  removeAttachment: (target: "chat" | "document", index: number) => void;
  attachingMode: "chat" | "document" | null;
  academicMode: AcademicModeId;
  onSelectAcademicMode: (mode: AcademicModeId) => void;
  onOpenTool: (mode: StudioMode) => void;
  reduceMotion: boolean;
  cookieOutfit: readonly string[];
  aiState: "idle" | "thinking" | "responding";
  sendBlocked: boolean;
  sendBlockedMessage: string | null;
};

export function StudioChatPanel({
  chatScrollRef,
  embedded,
  loading,
  messages,
  pending,
  status,
  sendingChat,
  confirming,
  confirmPending,
  openBook,
  useBookContext,
  setUseBookContext,
  askAboutBook,
  sourceFiles,
  chatDocumentId,
  setChatDocumentId,
  chatInput,
  setChatInput,
  sendChat,
  listening,
  toggleMicrophone,
  chatAttachments,
  attachFiles,
  removeAttachment,
  attachingMode,
  academicMode,
  onSelectAcademicMode,
  onOpenTool,
  reduceMotion,
  cookieOutfit,
  aiState,
  sendBlocked,
  sendBlockedMessage,
}: Props) {
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const selectedSource = sourceFiles.find((file) => file.id === chatDocumentId) ?? null;
  const isWelcome = !loading && messages.length === 0 && !pending;
  const centerWelcomeComposer = isWelcome && !embedded;

  const contextStrip = (
    <>
      {openBook && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-[color:var(--studio-edge)] bg-[color:var(--studio-control)] px-2.5 py-1.5 text-[11.5px]">
          <BookOpen
            className="h-3.5 w-3.5 shrink-0 text-[color:var(--studio-accent)]"
            strokeWidth={1.6}
          />
          <span className="max-w-[220px] truncate font-medium text-[color:var(--studio-ink)]">
            {openBook.title} · pág. {openBook.page} de {openBook.pages}
          </span>
          <button
            type="button"
            onClick={() => setUseBookContext((value) => !value)}
            aria-pressed={useBookContext}
            className={cn(
              "studio-btn h-6 px-2 text-[11px]",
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
                className="studio-btn studio-btn-ghost h-6 px-2 text-[11px]"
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
                className="studio-btn studio-btn-ghost h-6 px-2 text-[11px]"
              >
                Mapa mental
              </button>
            </>
          )}
        </div>
      )}

      {selectedSource && (
        <div className="mb-2 flex items-center">
          <div className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[color:var(--studio-edge-strong)] bg-[color:var(--studio-control)] px-2.5 py-1 text-[11.5px] text-[color:var(--studio-ink-secondary)]">
            <FileText
              className="h-3.5 w-3.5 shrink-0 text-[color:var(--studio-accent)]"
              strokeWidth={1.6}
            />
            <span className="max-w-[240px] truncate font-medium">
              Fuente activa: {selectedSource.filename}
            </span>
            <button
              type="button"
              onClick={() => setChatDocumentId("")}
              className="studio-icon-btn h-5 w-5"
              aria-label="Quitar documento"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}
    </>
  );

  const composerElement = (
    <ChatComposer
      textareaRef={composerRef}
      value={chatInput}
      onChange={setChatInput}
      onSend={() => void sendChat()}
      sending={sendingChat}
      listening={listening}
      onToggleMic={() => toggleMicrophone("chat")}
      placeholder="Pregunta lo que necesites…"
      attachments={chatAttachments}
      onAttachFiles={(files) => void attachFiles(files, "chat")}
      onRemoveAttachment={(index) => removeAttachment("chat", index)}
      attaching={attachingMode === "chat"}
      sendBlocked={sendBlocked}
      sendBlockedMessage={sendBlockedMessage}
      academicMode={academicMode}
      onSelectAcademicMode={onSelectAcademicMode}
      onOpenTool={embedded ? undefined : onOpenTool}
    />
  );

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div ref={chatScrollRef} className="studio-scroll">
        {loading ? (
          <div className="flex min-h-full items-center justify-center">
            <span className="inline-flex items-center gap-2 rounded-lg border border-[color:var(--studio-edge)] bg-[color:var(--studio-control)] px-3.5 py-2 text-[12px] text-[color:var(--studio-ink-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[color:var(--studio-accent)]" />
              Abriendo el chat…
            </span>
          </div>
        ) : isWelcome ? (
          <div className="studio-welcome" data-studio-welcome>
            <div className="flex flex-col items-center text-center">
              <CookieOrb
                reduceMotion={reduceMotion}
                outfit={cookieOutfit}
                expression={
                  aiState === "thinking"
                    ? "thinking"
                    : aiState === "responding"
                      ? "happy"
                      : "neutral"
                }
                idle={!reduceMotion}
                size="floating"
              />
              <h2 className="mt-4 text-[24px] font-semibold tracking-[-0.025em] text-[color:var(--studio-ink)] sm:text-[28px]">
                Hola, soy Cookie
              </h2>
              <p className="studio-detail-only mt-1 max-w-md text-[13.5px] leading-5 text-[color:var(--studio-ink-muted)]">
                Tu tutor de IA en Atlantium. Pregunta sobre tus clases, adjunta apuntes o elige un modo de estudio
              </p>
            </div>

            {centerWelcomeComposer && (
              <div
                className="w-full max-md:pr-[max(76px,var(--cookie-gutter,0px))]"
                data-studio-welcome-composer
              >
                {contextStrip}
                {composerElement}
              </div>
            )}

            <div
              role="radiogroup"
              aria-label="Modos académicos"
              className="studio-mode-grid"
              data-studio-academic-modes
            >
              {ACADEMIC_MODES.map((option) => {
                const Icon = option.icon;
                const active = academicMode === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={option.description}
                    onClick={() => {
                      onSelectAcademicMode(option.id);
                      composerRef.current?.focus({ preventScroll: true });
                    }}
                    className={cn(
                      "studio-mode-tile",
                      active && "studio-mode-tile-active",
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-[18px] w-[18px] shrink-0",
                        active
                          ? "text-[color:var(--studio-accent)]"
                          : "text-[color:var(--studio-ink-muted)]",
                      )}
                      strokeWidth={1.6}
                    />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>

            <p className="studio-detail-only text-center text-[11px] text-[color:var(--studio-ink-muted)]">
              {status?.configured
                ? `Conectado a ${status.provider} · ${status.model}`
                : "Sin motor externo: respuestas por reglas"}
              {status?.tools_enabled
                ? " · Las acciones sobre tareas o calendario requieren confirmación"
                : ""}
            </p>
          </div>
        ) : (
          <div className="mx-auto flex min-h-full w-full max-w-[740px] flex-col justify-end gap-4">
            {messages.map((message) => (
              <MessageBubble
                key={message.id}
                message={message}
                reduceMotion={reduceMotion}
                cookieOutfit={cookieOutfit}
              />
            ))}
            {sendingChat && (
              <TypingBubble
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
          </div>
        )}
      </div>

      {!centerWelcomeComposer && (
        <div
          className={cn(
            "studio-composer-dock",
            !embedded && "studio-composer-dock-gutter",
          )}
        >
          <div className="mx-auto w-full max-w-[740px]">
            {contextStrip}
            {composerElement}
          </div>
        </div>
      )}
    </div>
  );
}
