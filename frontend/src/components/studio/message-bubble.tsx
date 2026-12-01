"use client";

import { memo, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, FileText, X } from "lucide-react";

import { CookieOrb } from "@/components/cookie-button";
import { GEMINI_MODEL_UNAVAILABLE } from "@/lib/ai-models";
import { attachmentCaption } from "@/lib/studio";
import type { AssistantMessage, ChatAttachment } from "@/lib/types";
import { cn } from "@/lib/utils";

function timeLabel(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
}

function sourceLabel(source: string | null): string | null {
  if (source === "ai") return "Cookie";
  if (source === "heuristic" || source === "local") return "Modo local";
  if (source === "studio") return "Generador";
  if (source === "imported") return "Importado";
  return null;
}

function CookieMiniAvatar({
  reduceMotion = false,
  outfit,
  expression = "neutral",
}: {
  reduceMotion?: boolean;
  outfit?: readonly string[];
  expression?: "neutral" | "happy" | "thinking" | "surprised";
}) {
  return (
    <span
      className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center overflow-visible"
      aria-hidden="true"
    >
      <span className="scale-[0.64] transform-gpu">
        <CookieOrb
          reduceMotion={reduceMotion}
          outfit={outfit}
          expression={expression}
          idle={false}
          size="header"
        />
      </span>
    </span>
  );
}

function MessageBubbleComponent({
  message,
  reduceMotion = false,
  cookieOutfit,
}: {
  message: AssistantMessage;
  reduceMotion?: boolean;
  cookieOutfit?: readonly string[];
}) {
  const isUser = message.role === "user";
  const label = sourceLabel(message.source);
  const attachments = message.attachments ?? [];
  const [preview, setPreview] = useState<ChatAttachment | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!preview) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreview(null);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [preview]);

  async function handleCopy() {
    if (!message.content) return;
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Portapapeles no disponible.
    }
  }

  return (
    <>
      <div
        id={`studio-msg-${message.id}`}
        className={cn(
          "studio-bubble-row",
          isUser && "studio-bubble-row-user",
        )}
      >
        {!isUser && (
          <CookieMiniAvatar
            reduceMotion={reduceMotion}
            outfit={cookieOutfit}
            expression={message.source === "error" ? "surprised" : "neutral"}
          />
        )}

        <div className={cn("min-w-0 max-w-full", !isUser && "flex-1")}>
          {!isUser && (
            <div className="mb-1 flex items-center gap-2 text-[11.5px] text-muted-foreground">
              <span className="font-medium text-foreground">
                {label === "Modo local" ? "Cookie · Modo local" : "Cookie"}
              </span>
              <span className="tabular-nums">{timeLabel(message.created_at)}</span>
            </div>
          )}

          <div
            className={cn(
              "studio-bubble",
              isUser && "studio-bubble-user",
            )}
          >
            {attachments.length > 0 && (
              <div
                className={cn(
                  "mb-2 grid gap-1.5",
                  attachments.length > 1 ? "grid-cols-2" : "grid-cols-1",
                )}
              >
                {attachments.map((attachment, index) => {
                  const caption = attachmentCaption(attachment);
                  return (
                    <button
                      key={`${attachment.name}-${attachment.page ?? "img"}-${index}`}
                      type="button"
                      onClick={() => setPreview(attachment)}
                      className="overflow-hidden rounded-lg border border-border/70 bg-background/60 text-left transition-colors hover:border-border"
                      aria-label={`Ampliar ${caption}`}
                    >
                      {attachment.preview ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={attachment.preview}
                          alt={caption}
                          className="h-32 w-full bg-muted/40 object-contain"
                        />
                      ) : (
                        <span className="flex h-16 items-center justify-center gap-1.5 px-2 text-[11px] text-muted-foreground">
                          <FileText className="h-3.5 w-3.5" strokeWidth={1.6} /> {caption}
                        </span>
                      )}
                      <span className="block truncate px-2 py-1 text-[10.5px] text-muted-foreground">
                        {caption}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {message.content && (
              <p className="whitespace-pre-wrap break-words">{message.content}</p>
            )}

            {!isUser && message.source === "error" && message.content === GEMINI_MODEL_UNAVAILABLE && (
              <p className="mt-1.5">
                <Link
                  href="/settings?tab=integrations"
                  className="font-medium text-primary underline underline-offset-2"
                >
                  Elegir otro modelo en Ajustes
                </Link>
              </p>
            )}

            {isUser && (
              <div className="mt-1 flex items-center justify-end gap-1 text-[10.5px] tabular-nums text-muted-foreground">
                <span>{timeLabel(message.created_at)}</span>
                <Check className="h-3 w-3" strokeWidth={1.75} aria-hidden="true" />
              </div>
            )}
          </div>

          {!isUser && message.content && (
            <div className="mt-1.5 flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-[11.5px] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
                aria-label="Copiar respuesta"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={1.75} />
                ) : (
                  <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
                )}
                {copied ? "Copiado" : "Copiar"}
              </button>
            </div>
          )}
        </div>
      </div>

      {preview && (
        <div
          className="studio-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Vista previa de ${attachmentCaption(preview)}`}
          onClick={() => setPreview(null)}
        >
          <div
            className="studio-dialog relative"
            onClick={(event) => event.stopPropagation()}
          >
            {preview.preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={preview.preview}
                alt={attachmentCaption(preview)}
                className="max-h-[78vh] w-auto max-w-full object-contain"
              />
            ) : (
              <div className="p-6 text-[13px] text-muted-foreground">{preview.name}</div>
            )}
            <div className="flex items-center justify-between gap-3 border-t border-border px-3 py-2 text-[11.5px] text-muted-foreground">
              <span className="truncate">
                {preview.name}
                {preview.page ? ` · ${attachmentCaption(preview).toLowerCase()}` : ""}
              </span>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="studio-icon-btn h-7 w-7"
                aria-label="Cerrar vista previa"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export const MessageBubble = memo(MessageBubbleComponent);

export function TypingBubble({
  label = "Pensando…",
  reduceMotion = false,
  cookieOutfit,
}: {
  label?: string;
  reduceMotion?: boolean;
  cookieOutfit?: readonly string[];
}) {
  return (
    <div className="studio-bubble-row items-center">
      <CookieMiniAvatar
        reduceMotion={reduceMotion}
        outfit={cookieOutfit}
        expression="thinking"
      />
      <div className="studio-bubble flex items-center gap-2 py-2.5">
        <span className="flex items-center gap-1" aria-hidden="true">
          {[0, 1, 2].map((dot) => (
            <span
              key={dot}
              className="h-1.5 w-1.5 rounded-full bg-primary/65"
              style={{ opacity: 0.45 + dot * 0.25 }}
            />
          ))}
        </span>
        <span className="text-[12px] text-muted-foreground">{label}</span>
      </div>
    </div>
  );
}
