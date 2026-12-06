"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { chatApi } from "@/lib/api";
import { conversationTitle, readError } from "@/lib/chat-format";
import type { ChatConversation } from "@/lib/types";

export function HideConversationDialog({
  title, onConfirm, onClose,
}: {
  title: string;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="hide-chat-title"
      aria-describedby="hide-chat-description"
      className="m-auto w-[calc(100%-2rem)] max-w-[26rem] rounded-2xl border border-[var(--chat-edge-strong)] bg-background p-5 text-foreground shadow-xl backdrop:bg-black/50"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <h2 id="hide-chat-title" className="font-semibold">¿Quitar {title} de tu lista?</h2>
      <p id="hide-chat-description" className="mt-2 text-sm text-muted-foreground">
        Solo se oculta en tu cuenta. El historial, los archivos y los participantes se conservan.
        Volverá a aparecer cuando llegue un mensaje nuevo o la recuperes desde Conversaciones ocultas.
      </p>
      {error ? <p className="mt-2 text-xs text-destructive" role="alert">{error}</p> : null}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" autoFocus disabled={busy} onClick={onClose}>Cancelar</Button>
        <Button type="button" disabled={busy} onClick={async () => {
          setBusy(true);
          setError("");
          try {
            await onConfirm();
          } catch (caught) {
            setError(readError(caught));
            setBusy(false);
          }
        }}>Quitar de mi lista</Button>
      </div>
    </dialog>
  );
}

export function HiddenConversations({
  meId, version, onRestore,
}: {
  meId: string;
  version: number;
  onRestore: (id: string) => void;
}) {
  const [items, setItems] = useState<ChatConversation[] | null>(null);
  const [error, setError] = useState("");
  const [restoring, setRestoring] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void chatApi.hiddenConversations(controller.signal).then((rows) => {
      if (!controller.signal.aborted) setItems(rows);
    }).catch((caught) => {
      if (!controller.signal.aborted) setError(readError(caught));
    });
    return () => controller.abort();
  }, [version, meId]);

  return (
    <div className="chat-conversation-list" aria-label="Conversaciones ocultas">
      <h2 className="px-3 py-2 text-sm font-medium">Conversaciones ocultas</h2>
      {error ? <p role="alert" className="px-3 py-2 text-xs text-destructive">{error}</p> : null}
      {!items && !error ? <p role="status" className="px-3 py-2 text-xs">Cargando…</p> : null}
      {items?.length === 0 ? <p className="px-3 py-2 text-xs text-muted-foreground">No tienes conversaciones ocultas</p> : null}
      {items?.map((item) => {
        const title = conversationTitle(item, meId);
        return (
          <div className="chat-conversation items-center justify-between" key={item.id}>
            <span className="truncate text-sm">{title}</span>
            <button type="button" className="chat-history-button shrink-0" disabled={Boolean(restoring)}
              aria-label={`Recuperar ${title}`}
              onClick={async () => {
                setRestoring(item.id);
                setError("");
                try {
                  await chatApi.setHidden(item.id, false);
                  setItems((current) => current?.filter((chat) => chat.id !== item.id) ?? null);
                  onRestore(item.id);
                } catch (caught) {
                  setError(readError(caught));
                } finally {
                  setRestoring(null);
                }
              }}
            >Recuperar</button>
          </div>
        );
      })}
    </div>
  );
}
