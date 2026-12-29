"use client";

import { useEffect, useState } from "react";
import { FileText, FolderOpen, Loader2, Paperclip, Save } from "lucide-react";

import { chatApi } from "@/lib/api";
import { formatSize, isImage } from "@/lib/chat-format";
import { openFileWithSystem, saveFileAs } from "@/lib/native-files";
import type { ChatMessage } from "@/lib/types";

/** Adjunto: imagen en linea o archivo, con Abrir y Guardar nativos. */
export function AttachmentCard({ message }: { message: ChatMessage }) {
  const attachment = message.attachment;
  const [preview, setPreview] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const image = attachment
    ? isImage(attachment.content_type, attachment.name)
    : false;

  useEffect(() => {
    if (!attachment || !image || message.pending) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    chatApi
      .downloadAttachment(message.id)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment, image, message.id, message.pending]);

  if (!attachment) return null;

  if (message.pending) {
    return (
      <div className="mt-2 flex w-full max-w-xs items-center gap-3 rounded-lg border border-black/10 bg-background/60 px-3 py-2">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Paperclip className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-slate-900 dark:text-white/90">
            {attachment.name}
          </span>
          <span className="text-xs text-muted-foreground">
            {formatSize(attachment.size_bytes)} · enviando
          </span>
        </span>
        <Loader2 className="h-4 w-4 animate-spin" />
      </div>
    );
  }

  async function handleFileAction(action: "open" | "save") {
    if (opening || saving || message.pending) return;
    const setBusy = action === "open" ? setOpening : setSaving;
    setBusy(true);
    setActionError(null);
    try {
      const blob = await chatApi.downloadAttachment(message.id);
      if (action === "open") {
        await openFileWithSystem(blob, attachment?.name ?? "adjunto");
      } else {
        await saveFileAs(blob, attachment?.name ?? "adjunto");
      }
    } catch (caught) {
      setActionError(
        caught instanceof Error
          ? caught.message
          : "No se pudo completar la acción.",
      );
    } finally {
      setBusy(false);
    }
  }

  const actionButtons = (
    <span className="flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => void handleFileAction("open")}
        disabled={opening || saving}
        className="chat-attachment-btn"
      >
        {opening ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <FolderOpen className="h-3 w-3" strokeWidth={1.6} />
        )}
        Abrir
      </button>
      <button
        type="button"
        onClick={() => void handleFileAction("save")}
        disabled={opening || saving}
        className="chat-attachment-btn"
      >
        {saving ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <Save className="h-3 w-3" strokeWidth={1.6} />
        )}
        Guardar
      </button>
    </span>
  );

  const actionErrorText = actionError ? (
    <p className="bg-destructive/10 px-2.5 py-1 text-[11px] font-medium text-destructive">
      {actionError}
    </p>
  ) : null;

  if (image) {
    return (
      <div className="chat-attachment">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={preview}
            alt={attachment.name}
            className="max-h-72 w-auto object-contain"
          />
        ) : (
          <div className="flex h-32 w-48 items-center justify-center text-xs text-muted-foreground">
            {failed ? "No se pudo cargar la imagen" : "Cargando imagen…"}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--chat-edge)] px-2.5 py-2">
          <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-foreground">
            {attachment.name}
          </span>
          {actionButtons}
        </div>
        {actionErrorText}
      </div>
    );
  }

  return (
    <div className="chat-attachment">
      <div className="flex items-center gap-3 px-3 py-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
          <FileText className="h-4 w-4" strokeWidth={1.6} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium text-foreground">
            {attachment.name}
          </span>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {formatSize(attachment.size_bytes)}
          </span>
        </span>
      </div>
      <div className="flex items-center justify-end border-t border-[var(--chat-edge)] px-2.5 py-1.5">
        {actionButtons}
      </div>
      {actionErrorText}
    </div>
  );
}
