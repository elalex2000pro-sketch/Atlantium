"use client";

import { useRef, useState } from "react";
import { Check, ImagePlus, Loader2, Palette, RotateCcw, X } from "lucide-react";

import {
  CHAT_BACKGROUND_PRESETS,
  DEFAULT_CHAT_BACKGROUND,
  imageBackgroundFromFile,
  type ChatBackground,
} from "@/lib/chat-background";
import { cn } from "@/lib/utils";

export function ChatBackgroundPicker({
  conversationTitle,
  current,
  onSelect,
  onClose,
}: {
  conversationTitle: string;
  current: ChatBackground;
  onSelect: (background: ChatBackground) => Promise<void> | void;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(background: ChatBackground) {
    if (busy) return;
    setBusy(background.id);
    setError(null);
    try {
      await onSelect(background);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "No se pudo guardar el fondo",
      );
    } finally {
      setBusy(null);
    }
  }

  async function chooseImage(file: File | null | undefined) {
    if (!file || busy) return;
    setBusy("upload");
    setError(null);
    try {
      const background = await imageBackgroundFromFile(file);
      await onSelect(background);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "No se pudo preparar la imagen",
      );
    } finally {
      setBusy(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div
      className="chat-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Cambiar fondo del chat"
      onClick={onClose}
    >
      <div
        className="chat-dialog max-w-lg overflow-hidden p-0"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Palette className="h-4 w-4" strokeWidth={1.6} />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-medium text-foreground">
                Fondo del chat
              </h2>
              <p className="truncate text-xs text-muted-foreground">
                {conversationTitle}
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

        <div className="max-h-[70vh] overflow-y-auto px-5 py-4">
          <p className="text-xs font-medium text-muted-foreground">
            Colores y patrones
          </p>
          <div className="mt-2 grid grid-cols-3 gap-2">
            {CHAT_BACKGROUND_PRESETS.map((preset) => {
              const selected = current.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => void choose(preset)}
                  disabled={Boolean(busy)}
                  aria-pressed={selected}
                  className={cn(
                    "group relative overflow-hidden rounded-lg border p-1.5 text-left transition-colors",
                    selected
                      ? "border-primary bg-primary/5"
                      : "border-border/80 hover:border-foreground/25",
                  )}
                >
                  <span
                    className="block h-12 w-full rounded-md border border-black/5 bg-muted dark:border-white/10"
                    style={{
                      backgroundImage: preset.image ?? undefined,
                      backgroundSize: preset.size,
                      backgroundPosition: preset.position,
                      backgroundRepeat: preset.repeat,
                    }}
                  />
                  <span className="mt-1.5 flex items-center justify-between gap-1 px-0.5">
                    <span className="truncate text-[11px] font-medium text-foreground">
                      {preset.label}
                    </span>
                    {busy === preset.id ? (
                      <Loader2 className="h-3 w-3 animate-spin text-primary" />
                    ) : selected ? (
                      <Check className="h-3 w-3 text-primary" strokeWidth={2} />
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="mt-5 text-xs font-medium text-muted-foreground">
            Tu imagen
          </p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={Boolean(busy)}
            className="mt-2 flex w-full items-center gap-3 rounded-lg border border-dashed border-border px-3.5 py-3 text-left transition-colors hover:border-primary/50 hover:bg-primary/[0.04] disabled:opacity-50"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              {busy === "upload" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ImagePlus className="h-4 w-4" strokeWidth={1.6} />
              )}
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-medium text-foreground">
                Subir una foto desde el PC
              </span>
              <span className="block text-[11px] text-muted-foreground">
                JPG, PNG o WebP · se optimiza y se guarda en este dispositivo
              </span>
            </span>
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => void chooseImage(event.target.files?.[0])}
          />

          <p className="mt-4 text-[11px] leading-4 text-muted-foreground">
            Las burbujas mantienen contraste y legibilidad sobre cualquier fondo elegido.
          </p>

          {error ? (
            <p className="mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-border/70 px-5 py-3">
          <button
            type="button"
            onClick={() => void choose(DEFAULT_CHAT_BACKGROUND)}
            disabled={Boolean(busy)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} /> Quitar fondo
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-lg bg-primary px-4 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}
