"use client";

import { useEffect, useRef, useState } from "react";
import {
  Archive,
  Bell,
  BellOff,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Palette,
  Save,
  Users,
  X,
} from "lucide-react";

import { Avatar } from "@/components/chat/chat-message-content";
import { VerifiedTick } from "@/components/verified-tick";
import { chatApi } from "@/lib/api";
import type { ChatBackground } from "@/lib/chat-background";
import {
  conversationSubtitle,
  conversationTitle,
  formatSize,
  isImage,
  presenceLabel,
} from "@/lib/chat-format";
import { openFileWithSystem, saveFileAs } from "@/lib/native-files";
import type { ChatConversation, ChatMessage, ChatUser } from "@/lib/types";
import { cn } from "@/lib/utils";

interface ChatInfoPanelProps {
  active: ChatConversation;
  meId: string;
  peer: ChatUser | undefined;
  activeMuted: boolean;
  onToggleMute: () => void;
  background: ChatBackground;
  onOpenBackground: () => void;
  messages: ChatMessage[];
  onClose: () => void;
  onHide: () => void;
  inviteControl?: React.ReactNode;
}

export function ChatInfoPanel({
  active,
  meId,
  peer,
  activeMuted,
  onToggleMute,
  background,
  onOpenBackground,
  messages,
  onClose,
  onHide,
  inviteControl,
}: ChatInfoPanelProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector(".chat-modal-overlay, dialog[open]")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        const toggle = document.querySelector<HTMLButtonElement>(
          "[data-chat-info-toggle]",
        );
        toggle?.focus({ preventScroll: true });
        return;
      }
      if (
        event.key === "Tab" &&
        window.matchMedia("(max-width: 1023px)").matches
      ) {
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
  }, []);
  const title = conversationTitle(active, meId);
  const subtitle = conversationSubtitle(active, meId);
  const sharedFiles = messages.filter(
    (message) => Boolean(message.attachment) && !message.pending,
  );

  async function handleAttachmentAction(
    message: ChatMessage,
    action: "open" | "save",
  ) {
    if (!message.attachment || busyKey) return;
    const key = `${message.id}:${action}`;
    setBusyKey(key);
    setFileError(null);
    try {
      const blob = await chatApi.downloadAttachment(message.id);
      if (action === "open") {
        await openFileWithSystem(blob, message.attachment.name);
      } else {
        await saveFileAs(blob, message.attachment.name);
      }
    } catch (caught) {
      setFileError(
        caught instanceof Error
          ? caught.message
          : "No se pudo completar la acción",
      );
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <aside
      ref={panelRef}
      className="chat-info-panel"
      aria-label="Información de la conversación"
    >
      <div className="chat-info-header">
        <h2 className="text-sm font-medium text-foreground">Información</h2>
        <button
          ref={closeRef}
          type="button"
          onClick={() => {
            onClose();
            const toggle = document.querySelector<HTMLButtonElement>(
              "[data-chat-info-toggle]",
            );
            requestAnimationFrame(() => toggle?.focus({ preventScroll: true }));
          }}
          className="chat-icon-button"
          aria-label="Cerrar información"
          title="Cerrar información"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      <div className="chat-info-body">
        <div className="flex flex-col items-center text-center">
          <Avatar
            name={title}
            group={active.kind === "group"}
            online={active.kind === "direct" && !!peer?.online}
            size="lg"
          />
          <p className="mt-3 flex max-w-full items-center justify-center gap-1 truncate text-[15px] font-medium text-foreground">
            <span className="truncate">{title}</span>
            {peer?.is_verified && active.kind === "direct" ? (
              <VerifiedTick className="h-3.5 w-3.5 shrink-0" />
            ) : null}
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
          {active.kind === "direct" ? (
            <p
              className={cn(
                "mt-1 text-xs",
                peer?.online
                  ? "text-emerald-700 dark:text-emerald-400"
                  : "text-muted-foreground",
              )}
            >
              {presenceLabel(peer)}
            </p>
          ) : null}
        </div>

        <div className="chat-info-section space-y-1">
          <button
            type="button"
            onClick={onToggleMute}
            aria-pressed={activeMuted}
            className="chat-info-row"
          >
            <span className="flex items-center gap-2.5">
              {activeMuted ? (
                <BellOff className="h-4 w-4 text-muted-foreground" strokeWidth={1.6} />
              ) : (
                <Bell className="h-4 w-4 text-muted-foreground" strokeWidth={1.6} />
              )}
              <span>Notificaciones</span>
            </span>
            <span className="text-xs text-muted-foreground">
              {activeMuted ? "Silenciadas" : "Activadas"}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenBackground}
            className="chat-info-row"
          >
            <span className="flex items-center gap-2.5">
              <Palette className="h-4 w-4 text-muted-foreground" strokeWidth={1.6} />
              <span>Personalización</span>
            </span>
            <span className="max-w-[112px] truncate text-xs text-muted-foreground">
              {background.label}
            </span>
          </button>

          <button type="button" className="chat-info-row" onClick={onHide}>
            <span className="flex items-center gap-2.5">
              <Archive className="h-4 w-4 text-muted-foreground" strokeWidth={1.6} />
              Quitar de mi lista
            </span>
          </button>
        </div>

        {active.kind === "group" ? (
          <div className="chat-info-section">
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Users className="h-3.5 w-3.5" strokeWidth={1.6} />
                Miembros
                <span className="tabular-nums">({active.members.length})</span>
              </span>
              {inviteControl}
            </div>
            <ul className="space-y-1">
              {active.members.map((member) => {
                const isSelf = member.user.id === meId;
                return (
                  <li
                    key={member.user.id}
                    className="flex items-center gap-2.5 rounded-lg px-2 py-1.5"
                  >
                    <Avatar
                      name={member.user.display_name}
                      online={Boolean(member.user.online)}
                      size="sm"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1 truncate text-xs font-medium text-foreground">
                        <span className="truncate">
                          {member.user.display_name}
                          {isSelf ? " (tú)" : ""}
                        </span>
                        {member.user.is_verified ? (
                          <VerifiedTick className="h-3 w-3 shrink-0" />
                        ) : null}
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {member.user.username
                          ? `@${member.user.username}`
                          : "Sin @usuario"}
                      </p>
                    </div>
                    {member.role === "owner" ? (
                      <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                        Admin
                      </span>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <div className="chat-info-section">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <FileText className="h-3.5 w-3.5" strokeWidth={1.6} />
              Archivos compartidos
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {sharedFiles.length}
            </span>
          </div>

          {fileError ? (
            <p className="mb-2 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
              {fileError}
            </p>
          ) : null}

          {sharedFiles.length === 0 ? (
            <p className="py-2 text-xs text-muted-foreground">
              Sin archivos en los mensajes cargados
            </p>
          ) : (
            <ul className="space-y-1.5">
              {sharedFiles.map((message) => {
                const attachment = message.attachment!;
                const img = isImage(attachment.content_type, attachment.name);
                const opening = busyKey === `${message.id}:open`;
                const saving = busyKey === `${message.id}:save`;
                return (
                  <li
                    key={message.id}
                    className="flex items-center gap-2.5 rounded-lg border border-[var(--chat-edge)] px-2.5 py-2"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                      {img ? (
                        <ImageIcon className="h-4 w-4" strokeWidth={1.6} />
                      ) : (
                        <FileText className="h-4 w-4" strokeWidth={1.6} />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-foreground">
                        {attachment.name}
                      </p>
                      <p className="text-[11px] tabular-nums text-muted-foreground">
                        {formatSize(attachment.size_bytes)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleAttachmentAction(message, "open")}
                        disabled={Boolean(busyKey)}
                        className="chat-icon-button h-7 w-7"
                        aria-label={`Abrir ${attachment.name}`}
                        title="Abrir"
                      >
                        {opening ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.6} />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleAttachmentAction(message, "save")}
                        disabled={Boolean(busyKey)}
                        className="chat-icon-button h-7 w-7"
                        aria-label={`Guardar ${attachment.name}`}
                        title="Guardar"
                      >
                        {saving ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Save className="h-3.5 w-3.5" strokeWidth={1.6} />
                        )}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </aside>
  );
}
