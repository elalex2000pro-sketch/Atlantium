"use client";

import { useEffect, useRef, useState } from "react";
import {
  CalendarClock,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Pin,
  PinOff,
  Plus,
  Send,
  Trash2,
} from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { useRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Switch } from "@/components/ui/switch";
import { api } from "@/lib/api";
import type { ClassAssignment, ClassEvent, ClassMessage, ClassMessageSearchHit } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ClassNewsSearchResults } from "./class-news-search-results";
import { ClassSearch, normalizeClassSearch } from "./class-search";

export function ClassNewsTab({
  classId,
  messages,
  isOwner,
  userId,
  onRefresh,
  onPin,
  onDelete,
  assignments,
  events,
}: {
  classId: string;
  messages: ClassMessage[];
  isOwner: boolean;
  userId: string;
  onRefresh: () => Promise<void>;
  onPin: (m: ClassMessage) => Promise<ClassMessage | null>;
  onDelete: (m: ClassMessage) => Promise<boolean>;
  assignments: ClassAssignment[];
  events: ClassEvent[];
}) {
  const { density } = usePreferences();
  const isDetailed = density === "detailed";
  const [draft, setDraft] = useState("");
  const [announcement, setAnnouncement] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [upcomingOpen, setUpcomingOpen] = useState(true);

  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [focused, setFocused] = useState<ClassMessageSearchHit | null>(null);
  const searchQuery = normalizeClassSearch(query);
  const focusedId = focused?.message.id;

  useEffect(() => {
    if (!focusedId) return;
    document.getElementById(`class-message-${focusedId}`)?.focus();
  }, [focusedId]);

  useEffect(() => {
    if (composerOpen) composerRef.current?.focus();
  }, [composerOpen]);

  function updateFocusedMessage(updated: ClassMessage) {
    setFocused((hit) => {
      if (hit?.publication?.id === updated.id) return { ...hit, publication: updated };
      if (hit?.message.id === updated.id) return { ...hit, message: updated };
      return hit;
    });
  }

  function removeFocusedMessage(id: string) {
    setFocused((hit) => {
      if (!hit || hit.publication?.id === id) return null;
      if (hit.message.id !== id) return hit;
      return hit.publication ? { message: hit.publication, publication: null } : null;
    });
  }

  useRealtime((event) => {
    if (event.event !== "classes" || event.data?.class_id !== classId) return;
    const { action, message, message_id: messageId } = event.data;
    const incoming = message as ClassMessage | undefined;
    if (searchQuery) {
      const matchCreated = action === "message_created" && incoming
        && [incoming.content, incoming.author_name ?? ""].some(
          (field) => normalizeClassSearch(field).includes(searchQuery),
        );
      if (matchCreated || action === "message_deleted") setRevision((value) => value + 1);
    }
    if (action === "message_updated" && incoming) updateFocusedMessage(incoming);
    if (action === "message_deleted" && typeof messageId === "string") removeFocusedMessage(messageId);
  });

  async function pin(message: ClassMessage) {
    const updated = await onPin(message);
    if (updated) updateFocusedMessage(updated);
  }

  async function remove(message: ClassMessage) {
    if (await onDelete(message)) removeFocusedMessage(message.id);
  }

  async function send(parent?: string) {
    const content = (parent ? replies[parent] : draft)?.trim();
    if (!content || busy) return;
    setBusy(true);
    setError("");
    try {
      await api.sendClassMessage(classId, {
        content,
        kind: !parent && announcement ? "announcement" : "message",
        ...(parent ? { parent_id: parent } : {}),
      });
      if (parent) setReplies((v) => ({ ...v, [parent]: "" }));
      else {
        setDraft("");
        setAnnouncement(false);
        setComposerOpen(false);
      }
      await onRefresh();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  const posts = messages
    .filter((m) => !m.parent_id)
    .sort(
      (a, b) =>
        Number(b.pinned) - Number(a.pinned) ||
        Date.parse(b.created_at) - Date.parse(a.created_at),
    );

  const focusedPost = focused?.publication ?? focused?.message;
  const visiblePosts = focusedPost ? [focusedPost] : posts;
  const showSearch = posts.length > 0 || Boolean(query);
  const showComposerForm = composerOpen || Boolean(draft.trim());

  const now = Date.now();
  const end = now + 7 * 86400000;
  const upcoming = [
    ...assignments
      .filter((a) => !a.my_completed && a.due_at)
      .map((a) => ({ id: a.id, title: a.title, date: a.due_at!, isExam: false })),
    ...events.map((e) => ({
      id: e.id,
      title: (e.is_exam ? "Examen: " : "") + e.title,
      date: e.start_at,
      isExam: e.is_exam,
    })),
  ]
    .filter((a) => Date.parse(a.date) >= now && Date.parse(a.date) <= end)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));

  return (
    <div
      className={cn(
        "grid min-w-0 items-start gap-4",
        upcomingOpen ? "xl:grid-cols-[minmax(0,1fr)_248px] 2xl:grid-cols-[minmax(0,1fr)_280px]" : "grid-cols-1",
      )}
    >
      <section className={cn("min-w-0", isDetailed ? "space-y-4" : "space-y-3")} aria-label="Publicaciones">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">Novedades</h2>
            <span className="rounded-full bg-black/[0.045] px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-muted-foreground dark:bg-white/[0.08]">
              {posts.length}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {showSearch && (
              <ClassSearch
                label="Buscar en Novedades"
                value={query}
                onChange={(value) => {
                  setQuery(value);
                  setFocused(null);
                }}
                className="sm:w-64"
              />
            )}
            {!upcomingOpen && (
              <button
                type="button"
                onClick={() => setUpcomingOpen(true)}
                aria-expanded={upcomingOpen}
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-background/70 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <PanelRightOpen className="h-3.5 w-3.5" />
                Próximas entregas
              </button>
            )}
          </div>
        </div>

        {!searchQuery && !focused && !showComposerForm && (
          <button
            type="button"
            onClick={() => setComposerOpen(true)}
            className="ws-surface flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Comparte un aviso con el aula…</span>
          </button>
        )}

        <form
          hidden={Boolean(searchQuery || focused || !showComposerForm)}
          className={cn(
            "ws-surface",
            isDetailed ? "space-y-3 p-4" : "space-y-2.5 p-3",
          )}
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <label className="block text-xs font-medium text-muted-foreground" htmlFor="class-post">
            Compartir con el aula
          </label>
          <textarea
            ref={composerRef}
            id="class-post"
            rows={isDetailed ? 3 : 2}
            placeholder="Escribe un aviso o duda para tus compañeros…"
            className="w-full resize-none rounded-lg border border-[var(--ws-border)] bg-background/70 px-3 py-2 text-sm outline-none transition-colors focus:border-primary/50"
            value={draft}
            maxLength={4000}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            {isOwner ? (
              <div className="inline-flex items-center gap-2 text-xs text-muted-foreground">
                <Switch
                  id="class-post-announcement"
                  checked={announcement}
                  onCheckedChange={setAnnouncement}
                />
                <label htmlFor="class-post-announcement" className="cursor-pointer">
                  Publicar como anuncio fijado
                </label>
              </div>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              {!draft.trim() && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-8 rounded-[7px] text-xs"
                  onClick={() => {
                    setAnnouncement(false);
                    setComposerOpen(false);
                  }}
                >
                  Cancelar
                </Button>
              )}
              <button
                type="submit"
                disabled={busy || !draft.trim()}
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:pointer-events-none disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100"
              >
                <Send className="h-3.5 w-3.5" />
                Publicar
              </button>
            </div>
          </div>
        </form>

        {error && (
          <p
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </p>
        )}

        {searchQuery && (
          <ClassNewsSearchResults
            key={`${searchQuery}:${revision}`}
            classId={classId}
            query={searchQuery}
            onOpen={(hit) => {
              setQuery("");
              setFocused(hit);
            }}
          />
        )}

        {focused && (
          <Button size="sm" variant="outline" onClick={() => setFocused(null)}>
            Volver a Novedades
          </Button>
        )}

        {!searchQuery && !visiblePosts.length && (
          <EmptyState
            icon={<MessageSquare className="h-5 w-5" aria-hidden="true" />}
            title="Sin publicaciones todavía"
            description="Comparte el primer aviso o duda con los miembros del aula."
            action={
              !showComposerForm ? (
                <Button
                  type="button"
                  size="sm"
                  className="h-8 rounded-[7px]"
                  onClick={() => setComposerOpen(true)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  Escribir aviso
                </Button>
              ) : undefined
            }
          />
        )}

        {!searchQuery && visiblePosts.map((m) => {
          const postReplies = messages.filter((r) => r.parent_id === m.id);
          if (focused?.publication?.id === m.id && !postReplies.some((r) => r.id === focused.message.id)) {
            postReplies.push(focused.message);
          }
          postReplies.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
          return (
            <article
              id={`class-message-${m.id}`}
              tabIndex={m.id === focusedId ? -1 : undefined}
              data-post-id={m.id}
              data-pinned={m.pinned}
              key={m.id}
              className={cn(
                "border-t border-border/60",
                m.pinned && "rounded-lg border border-primary/25 bg-primary/[0.04] px-3",
                isDetailed ? "space-y-3 py-4" : "space-y-2.5 py-3",
              )}
            >
              <header className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/12 text-xs font-semibold text-primary"
                  >
                    {(m.author_name || "?").slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-sm font-medium">{m.author_name}</span>
                      {m.pinned && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                          <Pin className="h-3 w-3" /> Fijada
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground">
                      {new Date(m.created_at).toLocaleString("es-ES")}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1 text-xs">
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => void pin(m)}
                      className="inline-flex items-center gap-1 rounded-lg border border-transparent px-2 py-1 text-muted-foreground transition-colors hover:border-border/60 hover:bg-accent hover:text-foreground"
                    >
                      {m.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                      {m.pinned ? "Desfijar" : "Fijar"}
                    </button>
                  )}
                  {(isOwner || m.user_id === userId) && (
                    <button
                      type="button"
                      onClick={() => void remove(m)}
                      className="inline-flex items-center gap-1 rounded-lg border border-transparent px-2 py-1 text-muted-foreground transition-colors hover:border-destructive/30 hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Borrar mensaje
                    </button>
                  )}
                </div>
              </header>

              <p className="whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere] leading-relaxed">{m.content}</p>

              <div className="space-y-2 border-t border-border/50 pt-3">
                {postReplies.length > 0 && (
                  <div className="space-y-2 border-l-2 border-border/60 pl-3">
                    {postReplies.map((r) => (
                      <div
                        key={r.id}
                        id={`class-message-${r.id}`}
                        tabIndex={r.id === focusedId ? -1 : undefined}
                        className={cn("py-1 text-sm", r.id === focusedId && "rounded-md bg-primary/10 px-2")}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="font-medium text-foreground/90">
                            {r.author_name}{" "}
                            <span className="font-normal text-muted-foreground">
                              · {new Date(r.created_at).toLocaleString("es-ES")}
                            </span>
                          </span>
                          {(isOwner || r.user_id === userId) && (
                            <button
                              type="button"
                              className="text-xs text-muted-foreground transition-colors hover:text-destructive"
                              onClick={() => void remove(r)}
                            >
                              Borrar respuesta
                            </button>
                          )}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap break-words text-sm [overflow-wrap:anywhere]">{r.content}</p>
                      </div>
                    ))}
                  </div>
                )}

                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(m.id);
                  }}
                >
                  <input
                    aria-label={`Responder a ${m.author_name}`}
                    maxLength={4000}
                    value={replies[m.id] ?? ""}
                    onChange={(e) =>
                      setReplies((v) => ({ ...v, [m.id]: e.target.value }))
                    }
                    placeholder="Responder a tus compañeros…"
                    className="h-9 min-w-0 flex-1 rounded-lg border border-border/70 bg-background/60 px-3 text-xs outline-none transition-colors focus:border-primary/50"
                  />
                  <button
                    type="submit"
                    disabled={busy || !replies[m.id]?.trim()}
                    className="inline-flex h-9 shrink-0 items-center rounded-lg border border-border/70 bg-background/80 px-3 text-xs font-medium transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
                  >
                    Responder
                  </button>
                </form>
              </div>
            </article>
          );
        })}
      </section>

      <aside
        hidden={!upcomingOpen}
        aria-label="Próximas entregas"
        className="min-w-0 rounded-xl border border-border/60 bg-card/60 p-3 sm:p-4"
      >
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold">
              <CalendarClock className="h-4 w-4 text-primary" />
              Próximas entregas
            </h2>
            {isDetailed && (
              <p className="mt-0.5 text-xs text-muted-foreground">Los próximos siete días</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setUpcomingOpen(false)}
            aria-label="Ocultar próximas entregas"
            title="Ocultar próximas entregas"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <PanelRightClose className="h-4 w-4" />
          </button>
        </div>

        {upcoming.length ? (
          <div className="divide-y divide-border/50">
            {upcoming.map((a) => (
              <div key={a.id} className="py-2.5 text-sm first:pt-1 last:pb-0">
                <p
                  className={cn(
                    "break-words font-medium leading-snug [overflow-wrap:anywhere]",
                    a.isExam && "text-rose-700 dark:text-rose-300",
                  )}
                >
                  {a.title}
                </p>
                <time className="mt-0.5 block text-xs text-muted-foreground">
                  {new Date(a.date).toLocaleString("es-ES", {
                    weekday: "short",
                    day: "2-digit",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
              </div>
            ))}
          </div>
        ) : (
          <p className="pt-1 text-xs text-muted-foreground">
            No hay entregas ni eventos próximos.
          </p>
        )}
      </aside>
    </div>
  );
}
