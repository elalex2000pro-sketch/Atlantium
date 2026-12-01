"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import {
  AudioLines,
  ChevronsLeft,
  Download,
  FileText,
  Loader2,
  MessageSquare,
  Search,
  Trash2,
  Upload,
} from "lucide-react";

import type { AssistantMessage } from "@/lib/types";
import type { StudioMode } from "@/lib/studio";
import { cn } from "@/lib/utils";

type HistoryGroup = {
  label: string;
  items: AssistantMessage[];
};

function groupHistoryMessages(messages: AssistantMessage[], query: string): HistoryGroup[] {
  const normalized = query.trim().toLowerCase();
  const userPrompts = messages.filter((item) => item.role === "user" && item.content.trim());
  const source =
    userPrompts.length > 0
      ? userPrompts
      : messages.filter((item) => item.source !== "error" && item.content.trim());
  const filtered = normalized
    ? source.filter((item) => item.content.toLowerCase().includes(normalized))
    : source;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfWeek = startOfToday - 6 * 24 * 60 * 60 * 1000;

  const today: AssistantMessage[] = [];
  const week: AssistantMessage[] = [];
  const earlier: AssistantMessage[] = [];

  for (let i = filtered.length - 1; i >= 0; i -= 1) {
    const item = filtered[i];
    const ts = new Date(item.created_at).getTime();
    if (!Number.isFinite(ts) || ts >= startOfToday) {
      today.push(item);
    } else if (ts >= startOfWeek) {
      week.push(item);
    } else {
      earlier.push(item);
    }
  }

  return [
    { label: "Hoy", items: today },
    { label: "Esta semana", items: week },
    { label: "Anteriores", items: earlier },
  ].filter((group) => group.items.length > 0);
}

interface StudioHistoryPanelProps {
  messages: AssistantMessage[];
  mode: StudioMode;
  onChangeMode: (mode: StudioMode) => void;
  onSelectMessage: (id: string) => void;
  onRequestClearChat: () => void;
  clearing: boolean;
  clearDisabled: boolean;
  hasConversation: boolean;
  importInputRef: RefObject<HTMLInputElement>;
  importing: boolean;
  onExportChat: () => Promise<void>;
  exporting: boolean;
  onClose: () => void;
  isOverlay: boolean;
}

export function StudioHistoryPanel({
  messages,
  mode,
  onChangeMode,
  onSelectMessage,
  onRequestClearChat,
  clearing,
  clearDisabled,
  hasConversation,
  importInputRef,
  importing,
  onExportChat,
  exporting,
  onClose,
  isOverlay,
}: StudioHistoryPanelProps) {
  const [search, setSearch] = useState("");
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const groups = useMemo(() => groupHistoryMessages(messages, search), [messages, search]);

  useEffect(() => {
    if (!isOverlay) return;
    closeRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        const toggle = document.querySelector<HTMLButtonElement>("[data-studio-history-toggle]");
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
      aria-label="Historial de conversaciones"
      data-studio-history-panel
      className="studio-side-panel studio-side-panel-left"
    >
      <div className="studio-side-header">
        <h2 className="text-[14px] font-semibold text-[color:var(--studio-ink)]">
          Historial
        </h2>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className="studio-icon-btn"
          aria-label="Ocultar historial"
          title="Ocultar historial"
        >
          <ChevronsLeft className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </div>

      <div className="space-y-2.5 border-b border-[color:var(--studio-edge)] p-3">
        <button
          type="button"
          onClick={() => {
            onRequestClearChat();
            if (isOverlay) onClose();
          }}
          disabled={clearing || !hasConversation || clearDisabled}
          title={
            clearDisabled
              ? "Hay una operación o confirmación de IA pendiente"
              : "Eliminar el historial de esta conversación"
          }
          className="studio-btn h-9 w-full"
        >
          {clearing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Trash2 className="h-4 w-4" strokeWidth={1.6} />
          )}
          Limpiar conversación
        </button>

        <div className="studio-search">
          <Search className="h-4 w-4 shrink-0" strokeWidth={1.6} aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar en el historial"
            aria-label="Buscar en el historial"
          />
        </div>
      </div>

      <div className="studio-side-body space-y-4">
        {groups.length > 0 ? (
          groups.map((group) => (
            <div key={group.label}>
              <p className="mb-1.5 px-2 text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
                {group.label}
              </p>
              <div className="space-y-0.5">
                {group.items.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (mode !== "chat") onChangeMode("chat");
                      onSelectMessage(item.id);
                      if (isOverlay) onClose();
                    }}
                    className="studio-list-item"
                    title={item.content}
                  >
                    <MessageSquare
                      className="h-4 w-4 shrink-0 text-[color:var(--studio-ink-muted)]"
                      strokeWidth={1.5}
                    />
                    <span className="min-w-0 flex-1 truncate">{item.content}</span>
                  </button>
                ))}
              </div>
            </div>
          ))
        ) : (
          <p className="px-2 py-4 text-center text-[12px] text-[color:var(--studio-ink-muted)]">
            {search.trim()
              ? "Sin resultados en esta conversación"
              : "Las consultas de esta conversación aparecerán aquí"}
          </p>
        )}
      </div>

      <div className="studio-side-footer space-y-2">
        <p className="px-1 text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
          Herramientas integradas
        </p>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              onChangeMode(mode === "audio" ? "chat" : "audio");
              if (isOverlay) onClose();
            }}
            aria-pressed={mode === "audio"}
            className={cn(
              "studio-btn h-8 px-2 text-[12px]",
              mode === "audio" && "studio-list-item-active text-[color:var(--studio-accent)]",
            )}
          >
            <AudioLines className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
            Audio
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeMode(mode === "document" ? "chat" : "document");
              if (isOverlay) onClose();
            }}
            aria-pressed={mode === "document"}
            className={cn(
              "studio-btn h-8 px-2 text-[12px]",
              mode === "document" && "studio-list-item-active text-[color:var(--studio-accent)]",
            )}
          >
            <FileText className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
            Documentos
          </button>
        </div>

        <div className="flex items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            disabled={importing}
            className="studio-btn studio-btn-ghost h-8 flex-1 px-2 text-[12px]"
            title="Importar una conversación exportada"
          >
            {importing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" strokeWidth={1.6} />
            )}
            Importar
          </button>
          <button
            type="button"
            onClick={() => void onExportChat()}
            disabled={messages.length === 0 || exporting}
            className="studio-btn studio-btn-ghost h-8 flex-1 px-2 text-[12px]"
            title="Descargar la conversación"
          >
            {exporting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
            )}
            Exportar
          </button>
        </div>
      </div>
    </aside>
  );
}
