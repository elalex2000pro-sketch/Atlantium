"use client";

import { useRef, useState } from "react";
import { History, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { NotebookChatMessage } from "@/lib/types";

export function NotebookHistory({ notebookId }: { notebookId: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [messages, setMessages] = useState<NotebookChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");

  async function open() {
    dialog.current?.showModal();
    if (loading) return;
    setLoading(true);
    setNotice("");
    setMessages([]);
    try {
      setMessages(await api.notebookMessages(notebookId));
    } catch (error) {
      setNotice(
        error instanceof Error
          ? error.message
          : "No se pudo cargar el historial.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => void open()}
      >
        <History className="h-4 w-4" /> Historial del cuaderno
      </Button>
      <dialog
        ref={dialog}
        aria-label="Historial del cuaderno"
        onClick={(event) => event.stopPropagation()}
        className="app-glass fixed inset-0 m-auto w-[min(94vw,44rem)] max-h-[88dvh] overflow-y-auto rounded-3xl border border-border bg-card/95 p-4 text-foreground shadow-xl backdrop:bg-black/40 sm:p-6"
      >
        <header className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">Historial del cuaderno</h2>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Cerrar historial"
            onClick={() => dialog.current?.close()}
          >
            <X className="h-4 w-4" />
          </Button>
        </header>
        {loading && <p role="status" className="text-sm text-muted-foreground">Cargando historial…</p>}
        {notice && <p role="alert" className="text-sm text-destructive">{notice}</p>}
        {!loading && !notice && messages.length === 0 && (
          <p className="text-sm text-muted-foreground">Todavía no hay mensajes guardados.</p>
        )}
        <div className="max-h-[42dvh] space-y-3 overflow-y-auto">
          {messages.map((message) => (
            <article
              key={message.id}
              className="rounded-xl border border-border bg-background/40 p-3 text-sm"
            >
              <p className="mb-1 font-medium">
                {message.role === "user" ? "Tú" : "Respuesta guardada"}
              </p>
              <p className="whitespace-pre-wrap break-words">
                {message.content}
              </p>
              {message.citations.map((citation) => (
                <details
                  key={citation.number}
                  className="mt-2 rounded-lg border border-border p-2"
                >
                  <summary className="cursor-pointer font-medium">
                    [{citation.number}] {citation.title}
                    {citation.page
                      ? ` · pág. ${citation.page}${citation.page_end && citation.page_end !== citation.page ? `–${citation.page_end}` : ""}`
                      : ""}
                  </summary>
                  <blockquote className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">
                    {citation.fragment}
                  </blockquote>
                </details>
              ))}
            </article>
          ))}
        </div>
      </dialog>
    </>
  );
}
