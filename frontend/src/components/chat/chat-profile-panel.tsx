"use client";

import type * as React from "react";
import type { RefObject, Dispatch, SetStateAction } from "react";
import { AtSign, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { User } from "@/lib/types";

type Props = {
  query: string;
  setQuery: Dispatch<SetStateAction<string>>;
  user: User | null;
  editingUsername: boolean;
  savingName: boolean;
  setUsernameDraft: Dispatch<SetStateAction<string>>;
  setNameMessage: Dispatch<SetStateAction<string | null>>;
  setEditingUsername: Dispatch<SetStateAction<boolean>>;
  setDialogOpen: Dispatch<SetStateAction<boolean>>;
  claimUsername: () => Promise<void>;
  usernameRef: RefObject<HTMLInputElement>;
  usernameDraft: string;
  nameMessage: string | null;
};

export function ChatProfilePanel({
  query,
  setQuery,
  user,
  editingUsername,
  savingName,
  setUsernameDraft,
  setNameMessage,
  setEditingUsername,
  setDialogOpen,
  claimUsername,
  usernameRef,
  usernameDraft,
  nameMessage,
}: Props) {
  return (
    <div className="chat-sidebar-header">
      <div className="chat-sidebar-top">
        <div className="min-w-0 flex-1">
          <h1 className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-foreground">
            Chat
          </h1>
          <button
            type="button"
            aria-label="Cambiar tu @usuario"
            aria-expanded={editingUsername}
            aria-controls="chat-username-form"
            disabled={savingName}
            title="Cambiar tu @usuario"
            className="chat-profile-trigger mt-0.5"
            onClick={() => {
              setUsernameDraft(user?.username ?? "");
              setNameMessage(null);
              setEditingUsername((value) => !value);
            }}
          >
            <span className="truncate">
              {user?.username ? `@${user.username}` : "Configura tu @usuario"}
            </span>
            <AtSign className="h-3 w-3 shrink-0 opacity-60" strokeWidth={1.75} />
          </button>
        </div>
        <button
          type="button"
          className="chat-icon-button"
          onClick={() => setDialogOpen(true)}
          aria-label="Nuevo chat / Añadir contacto"
          title="Nuevo chat"
        >
          <Plus className="h-[18px] w-[18px]" strokeWidth={1.75} />
        </button>
      </div>

      <label className="chat-search">
        <Search className="h-4 w-4 shrink-0" strokeWidth={1.6} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar chats o @usuario"
          aria-label="Buscar chats abiertos"
        />
        {query ? (
          <button
            type="button"
            aria-label="Limpiar búsqueda"
            className="rounded p-0.5 text-muted-foreground hover:text-foreground"
            onClick={() => setQuery("")}
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          </button>
        ) : null}
      </label>

      {!user?.username || editingUsername ? (
        <form
          id="chat-username-form"
          className="rounded-lg border border-[var(--chat-edge-strong)] bg-background/60 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void claimUsername();
          }}
        >
          <p className="mb-2 text-xs text-muted-foreground">
            Elige tu @usuario para que puedan encontrarte
          </p>
          <div className="flex gap-2">
            <input
              ref={usernameRef}
              aria-label="Tu nuevo @usuario"
              value={usernameDraft}
              onChange={(event) => setUsernameDraft(event.target.value)}
              placeholder="@tu_usuario"
              maxLength={25}
              disabled={savingName}
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 rounded-md border border-[var(--chat-edge-strong)] bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-primary/60"
            />
            <Button
              type="submit"
              size="sm"
              className="rounded-md"
              disabled={savingName || !usernameDraft.trim()}
            >
              Guardar
            </Button>
          </div>
          {user?.username ? (
            <button
              type="button"
              className="mt-2 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              disabled={savingName}
              onClick={() => {
                setEditingUsername(false);
                setNameMessage(null);
              }}
            >
              Cancelar
            </button>
          ) : null}
          {nameMessage ? (
            <p className="mt-2 text-xs text-destructive">{nameMessage}</p>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
