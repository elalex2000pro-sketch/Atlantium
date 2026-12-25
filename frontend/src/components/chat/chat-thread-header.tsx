"use client";

import type * as React from "react";
import type { Dispatch, SetStateAction } from "react";
import { Avatar } from "@/components/chat/chat-message-content";
import {
  conversationTitle,
  conversationSubtitle,
  presenceLabel,
} from "@/lib/chat-format";
import { ArrowLeft, Info, Palette, Search, Volume2, VolumeX } from "lucide-react";
import { VerifiedTick } from "@/components/verified-tick";
import { setChatMuted } from "@/lib/chat-mutes";
import type { ChatConversation, ChatUser } from "@/lib/types";
import { cn } from "@/lib/utils";

type Props = {
  setMobileThread: Dispatch<SetStateAction<boolean>>;
  active: ChatConversation;
  meId: string;
  peer: ChatUser | undefined;
  setMutedChats: Dispatch<SetStateAction<string[]>>;
  activeMuted: boolean;
  setBackgroundOpen: Dispatch<SetStateAction<boolean>>;
  InviteButton: ({
    conversation,
    onInvited,
  }: {
    conversation: ChatConversation;
    onInvited: () => void;
  }) => JSX.Element | null;
  refreshList: () => Promise<void>;
  infoPanelOpen: boolean;
  searchOpen: boolean;
  onToggleSearch: () => void;
  setInfoPanelOpen: Dispatch<SetStateAction<boolean>>;
};

export function ChatThreadHeader({
  setMobileThread,
  active,
  meId,
  peer,
  setMutedChats,
  activeMuted,
  setBackgroundOpen,
  InviteButton,
  refreshList,
  infoPanelOpen,
  searchOpen,
  onToggleSearch,
  setInfoPanelOpen,
}: Props) {
  const isOwner =
    active.kind === "group" &&
    active.members.find((member) => member.user.id === meId)?.role === "owner";
  const subtitle = conversationSubtitle(active, meId);

  return (
    <header className="chat-thread-header">
      <button
        type="button"
        className="chat-icon-button chat-back"
        onClick={() => setMobileThread(false)}
        aria-label="Volver a los chats"
      >
        <ArrowLeft className="h-[18px] w-[18px]" strokeWidth={1.75} />
      </button>
      <Avatar
        name={conversationTitle(active, meId)}
        seed={peer?.id ?? active.id}
        group={active.kind === "group"}
        online={active.kind === "direct" && !!peer?.online}
      />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1 truncate text-sm font-medium text-foreground">
          <span className="truncate">{conversationTitle(active, meId)}</span>
          {peer?.is_verified && active.kind === "direct" ? (
            <VerifiedTick className="h-3.5 w-3.5 shrink-0" />
          ) : null}
        </p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {subtitle ? <span>{subtitle}</span> : null}
          {active.kind === "direct" ? (
            <span
              className={cn(
                subtitle && "ml-2",
                peer?.online && "text-emerald-700 dark:text-emerald-400",
              )}
            >
              {presenceLabel(peer)}
            </span>
          ) : null}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={() => setMutedChats(setChatMuted(active.id, !activeMuted))}
          className="chat-icon-button chat-header-secondary"
          aria-label={
            activeMuted ? "Activar notificaciones" : "Silenciar conversación"
          }
          aria-pressed={activeMuted}
          title={activeMuted ? "Activar sonido" : "Silenciar"}
        >
          {activeMuted ? (
            <VolumeX className="h-4 w-4" strokeWidth={1.6} />
          ) : (
            <Volume2 className="h-4 w-4" strokeWidth={1.6} />
          )}
        </button>
        <button
          type="button"
          onClick={() => setBackgroundOpen(true)}
          className="chat-icon-button chat-header-secondary"
          aria-label="Cambiar fondo del chat"
          title="Fondo del chat"
        >
          <Palette className="h-4 w-4" strokeWidth={1.6} />
        </button>
        {isOwner ? (
          <div className="chat-header-secondary">
            <InviteButton
              conversation={active}
              onInvited={() => void refreshList()}
            />
          </div>
        ) : null}
        <button
          type="button"
          className={cn("chat-icon-button", searchOpen && "chat-icon-button-active")}
          onClick={onToggleSearch}
          aria-label="Buscar en la conversación"
          aria-expanded={searchOpen}
          title="Buscar en la conversación"
        >
          <Search className="h-4 w-4" strokeWidth={1.6} />
        </button>
        <button
          type="button"
          data-chat-info-toggle
          onClick={() => setInfoPanelOpen((value) => !value)}
          className={cn(
            "chat-icon-button",
            infoPanelOpen && "chat-icon-button-active",
          )}
          aria-label="Información de la conversación"
          aria-expanded={infoPanelOpen}
          title="Información"
        >
          <Info className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </div>
    </header>
  );
}
