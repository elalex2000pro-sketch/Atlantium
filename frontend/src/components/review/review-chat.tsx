import { Fragment, useEffect, useRef, useState } from "react";
import {
  BookmarkCheck,
  BookmarkPlus,
  FileText,
  GraduationCap,
  Layers,
  Loader2,
  MessageSquareText,
  Send,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  NotebookChatMessage,
  NotebookCitation,
  NotebookToolAction,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const suggestions = [
  "¿Cuáles son las ideas principales de estas fuentes?",
  "¿Qué conceptos debería repasar primero?",
];

function ActionCard({
  action,
  onView,
  busy,
}: {
  action: NotebookToolAction;
  onView: () => void;
  busy: boolean;
}) {
  const count = action.count ?? 0;
  const label =
    action.tool === "create_flashcards"
      ? `${count} ${count === 1 ? "tarjeta" : "tarjetas"}`
      : action.tool === "create_quiz"
        ? "un cuestionario"
        : "un resumen";
  const Icon =
    action.tool === "create_flashcards"
      ? Layers
      : action.tool === "create_quiz"
        ? GraduationCap
        : FileText;
  return (
    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#0066FF]/20 bg-[#0066FF]/[0.06] px-3 py-2 text-[12.5px] dark:border-[#6ea8ff]/25 dark:bg-[#0066FF]/12">
      <span className="flex items-center gap-2 font-medium text-slate-800 dark:text-white/90">
        <Icon className="h-3.5 w-3.5 shrink-0 text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
        <span>
          {action.reused ? "Disponible" : "Creó"} {label}
        </span>
      </span>
      <Button size="sm" variant="ghost" className="h-7 px-2.5 text-[12px]" onClick={onView} disabled={busy}>
        Ver<span className="sr-only"> {label}</span>
      </Button>
    </div>
  );
}

export function ReviewChat({
  messages,
  disabled,
  stage,
  onSend,
  onCitation,
  onAction,
  onSave,
  saving,
  saved,
  density = "detailed",
}: {
  messages: NotebookChatMessage[];
  disabled: boolean;
  stage: string;
  onSend: (question: string) => void;
  onCitation: (citation: NotebookCitation) => void;
  onAction: (action: NotebookToolAction) => void;
  onSave: (id: string) => void;
  saving: string | null;
  saved: string[];
  density?: "essential" | "detailed";
}) {
  const [draft, setDraft] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const isDetailed = density === "detailed";

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, stage]);

  return (
    <section
      className={cn("flex min-h-[28rem] flex-col", isDetailed ? "gap-4" : "gap-3")}
      aria-label="Chat"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white/95">
            Chat
          </h2>
          {isDetailed && messages.length > 0 && (
            <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600 dark:bg-white/[0.08] dark:text-white/60">
              {messages.length}
            </span>
          )}
        </div>
      </div>

      <div
        ref={log}
        role="log"
        aria-label="Conversación del cuaderno"
        className="max-h-[56vh] min-h-36 flex-1 space-y-3 overflow-y-auto pr-1"
      >
        {messages.length === 0 && !stage && (
          <div className="mx-auto flex max-w-md flex-col items-center justify-center py-8 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#0066FF]/18 dark:text-[#8ab9ff]">
              <MessageSquareText className="h-5 w-5" aria-hidden />
            </span>
            <p className="mt-3 text-[15px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white/90">
              Tu espacio de consulta
            </p>
            <p className="mt-1 text-[12.5px] leading-5 text-slate-500 dark:text-white/55">
              Pregunta por las fuentes seleccionadas o pide material para estudiar.
            </p>
            <div className="mt-4 flex w-full flex-col gap-2">
              {suggestions.map((question) => (
                <Button
                  key={question}
                  size="sm"
                  variant="outline"
                  className="h-auto justify-start whitespace-normal rounded-xl border-black/[0.08] bg-white/70 px-3.5 py-2.5 text-left text-[12.5px] font-normal text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.08]"
                  disabled={disabled}
                  onClick={() => onSend(question)}
                >
                  {question}
                </Button>
              ))}
            </div>
          </div>
        )}
        {messages.map((message) => {
          const isUser = message.role === "user";
          const isSaved = saved.includes(message.id);
          return (
            <article
              key={message.id}
              className={cn(
                "rounded-2xl border text-[13px] leading-5",
                isDetailed ? "p-3.5" : "p-3",
                isUser
                  ? "ml-6 border-[#0066FF]/20 bg-[#0066FF]/[0.08] text-slate-900 dark:border-[#6ea8ff]/25 dark:bg-[#0066FF]/15 dark:text-white/95"
                  : "border-black/[0.07] bg-white/75 text-slate-800 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-white/90",
              )}
            >
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-white/50">
                {isUser ? "Tú" : "IA del cuaderno"}
              </p>
              <p className="whitespace-pre-wrap break-words">
                {message.content.split(/(\[\d+\])/).map((part, index) => {
                  const citation = message.citations.find(
                    (item) => part === `[${item.number}]`,
                  );
                  return citation ? (
                    <button
                      key={index}
                      type="button"
                      className="mx-0.5 rounded-full bg-[#0066FF]/12 px-1.5 py-0.5 text-[11.5px] font-medium text-[#0066FF] transition-colors hover:bg-[#0066FF]/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0066FF]/40 dark:bg-[#6ea8ff]/18 dark:text-[#8ab9ff] dark:hover:bg-[#6ea8ff]/28"
                      onClick={() => onCitation(citation)}
                      aria-label={`Cita ${citation.number}: ${citation.title}`}
                    >
                      {part}
                    </button>
                  ) : (
                    <Fragment key={index}>{part}</Fragment>
                  );
                })}
              </p>
              {message.citations
                .filter(
                  (citation) => !message.content.includes(`[${citation.number}]`),
                )
                .map((citation) => (
                  <button
                    key={citation.number}
                    type="button"
                    className="mr-1 mt-2 rounded-full bg-[#0066FF]/12 px-2 py-0.5 text-[11.5px] font-medium text-[#0066FF] transition-colors hover:bg-[#0066FF]/20 dark:bg-[#6ea8ff]/18 dark:text-[#8ab9ff]"
                    onClick={() => onCitation(citation)}
                    aria-label={`Cita ${citation.number}: ${citation.title}`}
                  >
                    [{citation.number}]
                  </button>
                ))}
              {message.actions
                .filter((action) => action.ok)
                .map((action) => (
                  <ActionCard
                    key={action.id}
                    action={action}
                    busy={Boolean(stage)}
                    onView={() => onAction(action)}
                  />
                ))}
              {message.role === "assistant" && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="mt-2 h-7 gap-1.5 px-2 text-[11.5px] text-slate-600 hover:text-slate-900 dark:text-white/60 dark:hover:text-white"
                  disabled={Boolean(stage) || saving !== null || isSaved}
                  onClick={() => onSave(message.id)}
                >
                  {isSaved ? (
                    <BookmarkCheck className="h-3.5 w-3.5 text-[#1a9e3a] dark:text-[#7ee69a]" aria-hidden />
                  ) : (
                    <BookmarkPlus className="h-3.5 w-3.5" aria-hidden />
                  )}
                  {isSaved
                    ? "Nota guardada"
                    : saving === message.id
                      ? "Guardando…"
                      : "Guardar como nota"}
                </Button>
              )}
            </article>
          );
        })}
        {stage && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-xl border border-black/[0.06] bg-white/70 px-3 py-2.5 text-[12.5px] text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-white/65"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#0066FF] dark:text-[#8ab9ff]" aria-hidden />
            {stage}
          </p>
        )}
      </div>

      <form
        className="flex items-end gap-2 rounded-2xl border border-black/[0.08] bg-white/80 p-2 dark:border-white/[0.1] dark:bg-white/[0.04]"
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled || !draft.trim()) return;
          onSend(draft.trim());
          setDraft("");
        }}
      >
        <textarea
          aria-label="Pregunta al cuaderno"
          placeholder="Pregunta al cuaderno…"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={12000}
          rows={2}
          className="min-w-0 flex-1 resize-none bg-transparent px-2 py-1.5 text-[13px] leading-5 text-slate-900 outline-none placeholder:text-slate-400 dark:text-white/90 dark:placeholder:text-white/35"
        />
        <Button
          type="submit"
          size="icon"
          aria-label="Enviar pregunta"
          className="h-9 w-9 shrink-0 rounded-xl"
          disabled={disabled || !draft.trim()}
        >
          <Send className="h-4 w-4" aria-hidden />
        </Button>
      </form>
    </section>
  );
}
