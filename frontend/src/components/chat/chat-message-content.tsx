"use client";

import { getAvatarToneClass, initials } from "@/lib/chat-format";
import { Check, CheckCheck, Loader2, Users } from "lucide-react";
import { parseStickerMessage } from "@/lib/gamification";
import type { ChatMessage } from "@/lib/types";
import { cn } from "@/lib/utils";

const URL_PATTERN = /(https?:\/\/[^\s<]+)/g;

/** Texto con enlaces clickeables (y vista previa si el enlace es una imagen). */
export function MessageText({ text }: { text: string }) {
  const sticker = parseStickerMessage(text);
  if (sticker) {
    return (
      <span className="flex min-w-[88px] flex-col items-center gap-1 py-1">
        <span className="text-[44px] leading-none">{sticker.emoji}</span>
        <span className="text-[11px] font-medium text-muted-foreground">
          {sticker.name}
        </span>
      </span>
    );
  }
  const parts = text.split(URL_PATTERN);
  return (
    <span className="whitespace-pre-wrap break-words">
      {parts.map((part, index) => {
        if (index % 2 === 1) {
          const image = /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(part);
          return (
            <span key={`${part}-${index}`} className="block">
              <a
                href={part}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium underline underline-offset-2 hover:opacity-80"
              >
                {part}
              </a>
              {image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={part}
                  alt="Vista previa del enlace"
                  className="mt-2 max-h-64 w-auto rounded-lg border border-black/10 object-contain"
                  loading="lazy"
                />
              ) : null}
            </span>
          );
        }
        return <span key={`text-${index}`}>{part}</span>;
      })}
    </span>
  );
}

/**
 * Indicadores de estado en la esquina de la burbuja: un tick neutro al enviar,
 * dos neutros al entregar y dos en acento legible al leer.
 */
export function MessageTicks({
  mine,
  status,
  pending,
}: {
  mine: boolean;
  status?: ChatMessage["status"];
  pending?: boolean;
}) {
  if (pending) {
    return (
      <span className="inline-flex items-center gap-1">
        <Loader2 className="h-2.5 w-2.5 animate-spin" />
        Enviando
      </span>
    );
  }
  if (!mine) return null;
  const value = status ?? "sent";
  if (value === "sent") {
    return (
      <Check
        className="h-3.5 w-3.5 text-foreground/65 dark:text-white/65"
        strokeWidth={2}
        aria-label="Enviado"
      />
    );
  }
  const read = value === "read";
  return (
    <CheckCheck
      className={cn(
        "h-3.5 w-3.5",
        read
          ? "text-primary brightness-110 dark:text-sky-300"
          : "text-foreground/65 dark:text-white/65",
      )}
      strokeWidth={2}
      aria-label={read ? "Leído" : "Entregado"}
    />
  );
}

export function Avatar({
  name,
  seed,
  group = false,
  online = false,
  size = "md",
}: {
  name: string;
  seed?: string;
  group?: boolean;
  online?: boolean;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const tone = getAvatarToneClass(seed || name);
  return (
    <span
      className={cn(
        "chat-avatar",
        tone,
        size === "xs" && "!h-6 !w-6 !text-[10px]",
        size === "sm" && "chat-avatar-sm",
        size === "lg" && "chat-avatar-lg",
      )}
      aria-hidden="true"
    >
      {group ? (
        <Users
          className={cn(
            size === "lg" ? "h-6 w-6" : size === "sm" ? "h-4 w-4" : size === "xs" ? "h-3 w-3" : "h-[18px] w-[18px]",
          )}
          strokeWidth={1.6}
        />
      ) : (
        initials(name)
      )}
      {online ? <span className="chat-online-dot" /> : null}
    </span>
  );
}
