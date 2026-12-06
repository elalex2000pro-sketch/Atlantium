"use client";

import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import type { ClassMessageSearchHit, ClassMessageSearchPage } from "@/lib/types";
import { ClassSearchCount } from "./class-search";

export function ClassNewsSearchResults({
  classId,
  query,
  onOpen,
}: {
  classId: string;
  query: string;
  onOpen: (hit: ClassMessageSearchHit) => void;
}) {
  const [page, setPage] = useState<ClassMessageSearchPage | null>(null);
  const [error, setError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const search = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    search.current = controller;
    const timer = window.setTimeout(async () => {
      try {
        const firstPage = await api.searchClassMessages(classId, query, null, controller.signal);
        if (!controller.signal.aborted) setPage(firstPage);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [classId, query, attempt]);

  async function loadMore() {
    const controller = search.current;
    if (!page?.next_cursor || !controller || loadingMore) return;
    setLoadingMore(true);
    setError(false);
    try {
      const next = await api.searchClassMessages(classId, query, page.next_cursor, controller.signal);
      if (!controller.signal.aborted) {
        setPage({ results: [...page.results, ...next.results], next_cursor: next.next_cursor });
      }
    } catch {
      if (!controller.signal.aborted) setError(true);
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  return (
    <div className="space-y-2.5">
      {!page && !error && (
        <p role="status" className="text-xs text-muted-foreground">Buscando en el historial…</p>
      )}
      {page && (
        <ClassSearchCount count={page.results.length} hasMore={Boolean(page.next_cursor)} empty="No se encontraron publicaciones ni respuestas." />
      )}
      {page?.results.length ? (
        <ul className="divide-y divide-border/60 rounded-xl border border-border/60 bg-card/60">
          {page.results.map((hit) => {
            const { message, publication } = hit;
            const kind = publication ? "Respuesta" : message.kind === "announcement" ? "Anuncio" : "Publicación";
            return (
              <li key={message.id}>
                <button
                  type="button"
                  onClick={() => onOpen(hit)}
                  className="block w-full min-w-0 space-y-1 rounded-lg px-3 py-2.5 text-left hover:bg-accent/70 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                >
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                    <span className="font-medium text-foreground">{message.author_name || "Autor desconocido"}</span>
                    <time dateTime={message.created_at}>{new Date(message.created_at).toLocaleString("es-ES")}</time>
                    <span>{kind}</span>
                  </span>
                  <span className="line-clamp-2 whitespace-pre-wrap text-sm [overflow-wrap:anywhere]">{message.content}</span>
                  {publication && (
                    <span className="line-clamp-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                      En la publicación de {publication.author_name || "autor desconocido"} · {publication.content}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {page?.next_cursor && (
        <Button size="sm" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? "Cargando…" : "Cargar más resultados"}
        </Button>
      )}
      {error && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <p role="alert" className="text-destructive">No se pudo completar la búsqueda.</p>
          {!page && (
            <Button size="sm" variant="outline" onClick={() => {
              setError(false);
              setAttempt((value) => value + 1);
            }}>
              Reintentar
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
