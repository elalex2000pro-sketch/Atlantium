"use client";

import { useMemo, useState } from "react";
import {
  FileText,
  Forward,
  Loader2,
  Search,
  Send,
  User,
  Users,
  X,
} from "lucide-react";

import { chatApi } from "@/lib/api";
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface ForwardTarget {
  id: string;
  title: string;
  subtitle: string;
  kind: string;
}

export function ChatForwardModal({
  message,
  preview,
  targets,
  onClose,
  onForwarded,
}: {
  message: ChatMessage;
  preview: string;
  targets: ForwardTarget[];
  onClose: () => void;
  onForwarded: (title: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return targets;
    return targets.filter(
      (target) =>
        target.title.toLowerCase().includes(term) ||
        target.subtitle.toLowerCase().includes(term),
    );
  }, [query, targets]);

  async function forwardTo(target: ForwardTarget) {
    if (busyId) return;
    setBusyId(target.id);
    setError(null);
    try {
      let file: File | null = null;
      if (message.attachment) {
        const blob = await chatApi.downloadAttachment(message.id);
        file = new File([blob], message.attachment.name, {
          type:
            message.attachment.content_type ||
            blob.type ||
            "application/octet-stream",
        });
      }
      await chatApi.sendMessage(target.id, message.content, file);
      onForwarded(target.title);
      onClose();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "No se pudo reenviar el mensaje",
      );
      setBusyId(null);
    }
  }

  return (
    <div
      className="chat-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Reenviar mensaje"
      onClick={onClose}
    >
      <div
        className="chat-dialog max-w-md overflow-hidden p-0"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Forward className="h-4 w-4" strokeWidth={1.6} />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-medium text-foreground">
                Reenviar mensaje
              </h2>
              <p className="truncate text-xs text-muted-foreground">
                Elige el chat de destino
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="chat-icon-button"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>

        <div className="px-5 pt-4">
          <div className="flex items-start gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2.5 text-xs leading-5 text-muted-foreground">
            <FileText
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary"
              strokeWidth={1.6}
            />
            <span className="min-w-0">
              <span className="line-clamp-2 break-words text-foreground">
                {preview}
              </span>
              {message.attachment ? (
                <span className="mt-1 block text-[11px] text-muted-foreground">
                  Se volverá a subir «{message.attachment.name}» al chat elegido.
                </span>
              ) : null}
            </span>
          </div>

          <div className="mt-3 flex items-center gap-2 rounded-lg border border-border/80 bg-background/60 px-3">
            <Search
              className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
              strokeWidth={1.6}
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar grupo o persona"
              aria-label="Buscar chat de destino"
              className="min-w-0 flex-1 bg-transparent py-2 text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
        </div>

        <div className="mt-2 max-h-64 divide-y divide-border/50 overflow-y-auto px-3 pb-2">
          {filtered.length === 0 ? (
            <p className="px-4 py-8 text-center text-xs leading-5 text-muted-foreground">
              {targets.length === 0
                ? "Todavía no tienes otros chats. Crea un grupo o escribe a alguien por su @usuario."
                : "Ningún chat coincide con la búsqueda"}
            </p>
          ) : (
            filtered.map((target) => {
              const busy = busyId === target.id;
              const group = target.kind === "group";
              return (
                <button
                  key={target.id}
                  type="button"
                  onClick={() => void forwardTo(target)}
                  disabled={Boolean(busyId)}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors",
                    busy ? "bg-primary/10" : "hover:bg-muted/70",
                    busyId && !busy ? "opacity-50" : "",
                  )}
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    {group ? (
                      <Users className="h-4 w-4" strokeWidth={1.6} />
                    ) : (
                      <User className="h-4 w-4" strokeWidth={1.6} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">
                      {target.title}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {target.subtitle}
                    </span>
                  </span>
                  {busy ? (
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                  ) : (
                    <Send
                      className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                      strokeWidth={1.6}
                    />
                  )}
                </button>
              );
            })
          )}
        </div>

        {error ? (
          <p className="mx-5 mb-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}

        <div className="border-t border-border/70 px-5 py-3 text-[11px] leading-4 text-muted-foreground">
          El mensaje se copia al chat elegido. Los archivos se envían como un
          adjunto nuevo y no se borran del chat original.
        </div>
      </div>
    </div>
  );
}
