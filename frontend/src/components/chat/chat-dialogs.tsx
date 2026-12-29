"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Loader2, Search, UserPlus, X } from "lucide-react";

import { VerifiedTick } from "@/components/verified-tick";
import { Button } from "@/components/ui/button";
import { chatApi } from "@/lib/api";
import { initials, nameOf, readError } from "@/lib/chat-format";
import { lockBodyScroll } from "@/lib/scroll-lock";
import type { ChatConversation, ChatUser } from "@/lib/types";
import { cn } from "@/lib/utils";

/* --------------------------------------------------------------- invitados */

export function InviteButton({
  conversation,
  onInvited,
}: {
  conversation: ChatConversation;
  onInvited: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  if (conversation.kind !== "group" || conversation.members.length === 0) {
    return null;
  }

  async function invite() {
    const clean = username.trim().replace(/^@/, "");
    if (!clean) return;
    setBusy(true);
    setMessage(null);
    try {
      await chatApi.invite(conversation.id, clean);
      setUsername("");
      setOpen(false);
      onInvited();
    } catch (inviteError) {
      setMessage(readError(inviteError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => setOpen((value) => !value)}
        aria-label="Invitar al grupo"
        title="Invitar"
        className="h-8 gap-1.5 rounded-[7px] px-2.5 text-xs"
      >
        <UserPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
        <span className="hidden sm:inline">Invitar</span>
      </Button>
      {open ? (
        <div className="absolute right-0 top-full z-20 mt-1 w-64 rounded-lg border border-border bg-card p-3 shadow-lg">
          <label className="text-xs font-medium" htmlFor="invite-username">
            @usuario
          </label>
          <div className="mt-1 flex gap-2">
            <input
              id="invite-username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="ana"
              className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
            />
            <Button
              type="button"
              size="sm"
              onClick={() => void invite()}
              disabled={busy}
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Invitar"}
            </Button>
          </div>
          {message ? (
            <p className="mt-2 text-xs text-destructive">{message}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------ nueva conversacion */

export function NewConversationDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (conversation: ChatConversation) => void;
}) {
  const [mode, setMode] = useState<"direct" | "group">("direct");
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ChatUser[]>([]);
  const [selected, setSelected] = useState<ChatUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const dialogMounted = useRef(true);
  closeRef.current = onClose;

  useEffect(() => {
    dialogMounted.current = true;
    const previous = document.activeElement as HTMLElement | null;
    const release = lockBodyScroll();
    dialogRef.current
      ?.querySelector<HTMLInputElement>("#chat-contact-search")
      ?.focus();
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = dialogRef.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled), [tabindex='0']",
      );
      if (!items?.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      dialogMounted.current = false;
      release();
      document.removeEventListener("keydown", handleKey);
      previous?.focus();
    };
  }, []);

  useEffect(() => {
    const term = query.trim().replace(/^@/, "").toLowerCase();
    setResults([]);
    setError(null);
    if (!term) {
      setSearching(false);
      return;
    }
    if (!/^[a-z0-9_]{1,24}$/.test(term)) {
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      chatApi
        .users(term)
        .then((users) => {
          if (!cancelled) setResults(users);
        })
        .catch((caught) => {
          if (!cancelled) {
            setResults([]);
            setError(readError(caught));
          }
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  function toggle(user: ChatUser) {
    if (mode === "direct") {
      setSelected((current) => current[0]?.id === user.id ? [] : [user]);
      return;
    }
    setSelected((current) =>
      current.some((item) => item.id === user.id)
        ? current.filter((item) => item.id !== user.id)
        : [...current, user],
    );
  }

  async function create() {
    if (busy) return;
    if (selected.length === 0) {
      setError("Elige al menos a una persona");
      return;
    }
    if (mode === "group" && !title.trim()) {
      setError("Ponle un nombre al grupo");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const conversation = await chatApi.createConversation({
        kind: mode,
        title: mode === "group" ? title.trim() : null,
        usernames: selected
          .map((user) => user.username)
          .filter((name): name is string => !!name),
      });
      if (dialogMounted.current) onCreated(conversation);
    } catch (createError) {
      if (dialogMounted.current) setError(readError(createError));
    } finally {
      if (dialogMounted.current) setBusy(false);
    }
  }

  return createPortal(
    <div
      className="chat-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-chat-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div ref={dialogRef} className="chat-dialog">
        <div className="flex items-center justify-between">
          <h2
            id="new-chat-title"
            className="text-lg font-semibold tracking-tight"
          >
            Nuevo chat
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="rounded-md p-1 hover:bg-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-muted p-1">
          {(["direct", "group"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => {
                setMode(option);
                setSelected([]);
              }}
              className={cn(
                "rounded-md px-2 py-1.5 text-xs font-medium transition",
                mode === option
                  ? "bg-card shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {option === "direct" ? "Chat privado" : "Grupo"}
            </button>
          ))}
        </div>

        {mode === "group" ? (
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Nombre del grupo"
            maxLength={200}
            className="mt-3 w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
          />
        ) : null}

        {selected.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {selected.map((user) => (
              <span
                key={user.id}
                className="flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary"
              >
                {nameOf(user)}
                <button
                  type="button"
                  onClick={() => toggle(user)}
                  aria-label={`Quitar ${nameOf(user)}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        ) : null}

        <label
          htmlFor="chat-contact-search"
          className="mt-4 block text-xs font-medium"
        >
          Añadir contacto por @usuario
        </label>
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-border bg-background/40 px-3">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            id="chat-contact-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="@alejandro"
            autoComplete="off"
            spellCheck={false}
            maxLength={25}
            className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none"
          />
        </div>

        <div
          className="mt-2 max-h-56 overflow-y-auto"
          aria-live="polite"
          aria-busy={searching}
        >
          {searching && results.length === 0 ? (
            <div className="flex justify-center py-6 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          ) : results.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted-foreground">
              {query.trim()
                ? "No encontramos ese @usuario."
                : "Escribe el @usuario de tu compañero para empezar."}
            </p>
          ) : (
            results.map((user) => {
              const picked = selected.some((item) => item.id === user.id);
              return (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => toggle(user)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-muted",
                    picked && "bg-muted",
                  )}
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                    {initials(user.display_name)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 truncate font-medium">
                      {user.display_name}
                      {user.is_verified ? (
                        <VerifiedTick className="h-3 w-3" />
                      ) : null}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {user.username ? `@${user.username}` : "Sin @usuario"}
                    </span>
                  </span>
                  {picked ? <Check className="h-4 w-4 text-primary" /> : null}
                </button>
              );
            })
          )}
        </div>

        {error ? (
          <p className="mt-3 text-xs text-destructive">{error}</p>
        ) : null}

        <div className="mt-4 flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void create()}
            disabled={busy || selected.length === 0}
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : mode === "direct" ? (
              "Abrir chat"
            ) : (
              "Crear grupo"
            )}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
