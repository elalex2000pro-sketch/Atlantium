"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Search, X } from "lucide-react";

import { chatApi } from "@/lib/api";
import { normalizeChatSearch, readError, searchMessageExcerpt } from "@/lib/chat-format";
import type { ChatSearchConversation, ChatSearchMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ChatSearchInput({
  label, value, onChange, autoFocus,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  function clear() {
    onChange("");
    inputRef.current?.focus();
  }

  return (
    <label className="chat-search">
      <Search aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.6} />
      <input
        ref={inputRef}
        type="search"
        autoFocus={autoFocus}
        maxLength={160}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && value) {
            event.preventDefault();
            clear();
          }
        }}
        placeholder={label}
        aria-label={label}
        className="[&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          aria-label="Limpiar búsqueda"
          className="rounded p-0.5 text-muted-foreground hover:text-foreground"
          onClick={clear}
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.75} />
        </button>
      ) : null}
    </label>
  );
}

type SearchResult = ChatSearchConversation | ChatSearchMessage;

const resultId = (hit: SearchResult) => "message" in hit ? hit.message.id : hit.id;

export function ChatSearchResults({
  query, conversationId, version, onOpen,
}: {
  query: string;
  conversationId?: string;
  version: number;
  onOpen: (conversationId: string, messageId?: string) => void;
}) {
  const [kind, setKind] = useState<"conversations" | "messages">("conversations");
  const [after, setAfter] = useState<{ key: string; cursor: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [page, setPage] = useState<{
    key: string;
    cursor: string | null;
    items: SearchResult[];
    next: string | null;
    error?: string;
  } | null>(null);
  const mode = conversationId ? "messages" : kind;
  const term = normalizeChatSearch(query);
  const key = JSON.stringify([term, mode, conversationId, version]);
  const cursor = after?.key === key ? after.cursor : null;

  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const result = mode === "messages"
          ? await chatApi.searchMessages(term, conversationId, cursor, controller.signal)
          : await chatApi.searchConversations(term, cursor, controller.signal);
        if (controller.signal.aborted) return;
        setPage((previous) => {
          const prior = cursor && previous?.key === key ? previous.items : [];
          const seen = new Set(prior.map(resultId));
          return {
            key,
            cursor,
            items: [...prior, ...result.results.filter((item) => !seen.has(resultId(item)))],
            next: result.next_cursor,
          };
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        setPage((previous) => ({
          key,
          cursor,
          items: cursor && previous?.key === key ? previous.items : [],
          next: null,
          error: readError(error),
        }));
      }
    }, cursor ? 0 : 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term, mode, conversationId, cursor, key, attempt]);

  if (!term) return null;
  const current = page?.key === key ? page : null;
  const loading = !current || current.cursor !== cursor;

  return (
    <div
      className={cn("chat-conversation-list", conversationId && "max-h-64 shrink-0 border-b border-[var(--chat-edge)]")}
      aria-label="Resultados de búsqueda"
      aria-busy={loading}
    >
      {!conversationId ? (
        <div className="flex items-center gap-2 px-3 py-1" role="group" aria-label="Tipo de búsqueda">
          {(["conversations", "messages"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={cn("chat-history-button", value === kind && "border-primary/50 text-primary")}
              aria-pressed={value === kind}
              onClick={() => {
                if (kind === value) return;
                setAfter(null);
                setPage(null);
                setKind(value);
              }}
            >
              {value === "conversations" ? "Conversaciones" : "Mensajes"}
            </button>
          ))}
        </div>
      ) : null}
      {current?.items.map((hit) => {
        if (!("message" in hit)) {
          return (
            <button type="button" className="chat-conversation text-left" key={hit.id} onClick={() => onOpen(hit.id)}>
              <span className="truncate text-sm font-medium">{hit.title}</span>
            </button>
          );
        }
        const { message, conversation } = hit;
        return (
          <button
            type="button"
            key={message.id}
            className="chat-conversation flex-col !items-stretch !gap-0 text-left"
            onClick={() => onOpen(conversation.id, message.id)}
          >
            <span className="block truncate text-xs font-medium text-foreground">
              {conversationId ? message.sender_name : `${conversation.title} · ${message.sender_name}`}
            </span>
            <time className="block text-[11px] text-muted-foreground" dateTime={message.created_at}>
              {new Date(message.created_at).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })}
            </time>
            {message.content ? (
              <span className="mt-1 line-clamp-2 break-words text-xs">{searchMessageExcerpt(message, term)}</span>
            ) : null}
            {message.attachment ? (
              <span className="mt-1 block truncate text-xs">{message.attachment.name}</span>
            ) : null}
          </button>
        );
      })}
      <div className="px-3 py-2 text-xs text-muted-foreground" role="status">
        {loading ? (
          <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Buscando…</span>
        ) : current.error ? (
          <>
            <p>{current.error}</p>
            <button type="button" className="chat-history-button mt-1" onClick={() => {
              setAfter(null);
              setPage(null);
              setAttempt((value) => value + 1);
            }}>
              Volver a buscar
            </button>
          </>
        ) : current.items.length === 0 ? (
          "No hay resultados"
        ) : (
          <>
            <span className="sr-only">{current.items.length} resultados</span>
            {current.next ? (
              <button type="button" className="chat-history-button" onClick={() => {
                if (current.next) setAfter({ key, cursor: current.next });
              }}>
                Cargar más resultados
              </button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
