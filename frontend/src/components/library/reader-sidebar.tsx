"use client";

import type { FormEvent, RefObject } from "react";
import {
  BookOpen,
  BookmarkCheck,
  ChevronRight,
  Download,
  Loader2,
  Search,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";

import type { LocalBook } from "@/lib/local-library";
import type { ReaderTab, SearchHit, OutlineNode } from "./reader-helpers";
import { OutlineItems, PdfThumbnail } from "./reader-pdf-page";

export interface ReaderSidebarProps {
  book: LocalBook;
  progress: number;
  pdfDocument: PDFDocumentProxy | null;
  totalPages: number;
  pageNumber: number;
  sidebarTab: ReaderTab;
  setSidebarTab: (tab: ReaderTab) => void;
  sidebarTabs: Array<{ id: ReaderTab; label: string; icon: LucideIcon }>;
  sidebarCloseRef: RefObject<HTMLButtonElement>;
  sidebarScrollRef: RefObject<HTMLDivElement>;
  closeSidebar: () => void;
  goFromSidebar: (page: number) => void;
  outline: OutlineNode[];
  outlineLoading: boolean;
  bookmarks: number[];
  setBookmarks: (next: number[]) => void;
  persist: (patch: Partial<LocalBook>) => void;
  notes: string;
  setNotes: (next: string) => void;
  metadataSaveError: string | null;
  exportNotes: () => void;
  searchFieldRef: RefObject<HTMLInputElement>;
  searchInput: string;
  setSearchInput: (value: string) => void;
  searchQuery: string;
  searching: boolean;
  searchDone: boolean;
  searchProgress: number;
  searchResults: SearchHit[];
  runSearch: (event: FormEvent) => Promise<void>;
  clearSearch: () => void;
}

export function ReaderSidebar({
  book,
  progress,
  pdfDocument,
  totalPages,
  pageNumber,
  sidebarTab,
  setSidebarTab,
  sidebarTabs,
  sidebarCloseRef,
  sidebarScrollRef,
  closeSidebar,
  goFromSidebar,
  outline,
  outlineLoading,
  bookmarks,
  setBookmarks,
  persist,
  notes,
  setNotes,
  metadataSaveError,
  exportNotes,
  searchFieldRef,
  searchInput,
  setSearchInput,
  searchQuery,
  searching,
  searchDone,
  searchProgress,
  searchResults,
  runSearch,
  clearSearch,
}: ReaderSidebarProps) {
  return (
          <aside id="pdf-reader-sidebar" aria-label="Panel del documento" className="pdf-reader-sidebar">
            <div className="flex items-center justify-between border-b border-[color:var(--reader-border)] px-3 py-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[color:var(--reader-secondary)]" aria-hidden />
                <span className="text-[13px] font-semibold">Documento</span>
              </div>
              <button
                type="button"
                ref={sidebarCloseRef}
                onClick={closeSidebar}
                className="pdf-reader-button"
                aria-label="Cerrar barra lateral"
                title="Cerrar barra lateral"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="pdf-reader-sidebar-tabs" role="group" aria-label="Secciones del documento">
              {sidebarTabs.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSidebarTab(tab.id)}
                    aria-pressed={sidebarTab === tab.id}
                    className="pdf-reader-button"
                  >
                    <Icon className="h-4 w-4" />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div ref={sidebarScrollRef} className="pdf-reader-sidebar-content">
              {sidebarTab === "outline" && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[color:var(--reader-muted)]">
                      Índice del documento
                    </p>
                    {outlineLoading && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[color:var(--reader-secondary)]" />
                    )}
                  </div>
                  {outline.length > 0 ? (
                    <OutlineItems nodes={outline} onGo={goFromSidebar} />
                  ) : (
                    <p className="rounded-lg border border-dashed border-[color:var(--reader-border)] p-3 text-[11px] leading-5 text-[color:var(--reader-muted)]">
                      Este PDF no incluye un índice navegable. Puedes usar el
                      número de página de la barra superior.
                    </p>
                  )}
                </div>
              )}

              {sidebarTab === "pages" && (
                <div>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[color:var(--reader-muted)]">
                      Páginas
                    </p>
                    <span className="text-[9px] tabular-nums text-[color:var(--reader-muted)]">
                      {pdfDocument ? `${totalPages} páginas` : "Cargando…"}
                    </span>
                  </div>
                  {pdfDocument ? (
                    <div className="pdf-reader-thumbnails">
                      {Array.from({ length: totalPages }, (_, index) => {
                        const page = index + 1;
                        return (
                          <PdfThumbnail
                            key={page}
                            pdfDocument={pdfDocument}
                            pageNumber={page}
                            active={page === pageNumber}
                            scrollRootRef={sidebarScrollRef}
                            onSelect={goFromSidebar}
                          />
                        );
                      })}
                    </div>
                  ) : (
                    <p className="flex items-center gap-2 rounded-lg border border-dashed border-[color:var(--reader-border)] p-3 text-[11px] text-[color:var(--reader-muted)]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Preparando las miniaturas del documento…
                    </p>
                  )}
                </div>
              )}

              {sidebarTab === "bookmarks" && (
                <div>
                  <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-[color:var(--reader-muted)]">
                    Marcapáginas
                  </p>
                  {bookmarks.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-[color:var(--reader-border)] p-3 text-[11px] leading-5 text-[color:var(--reader-muted)]">
                      Aún no has guardado ninguna página. Pulsa el icono de
                      marcapáginas en la barra superior.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {bookmarks.map((page) => (
                        <div
                          key={page}
                          className="flex items-center gap-1 rounded-lg hover:bg-[var(--reader-surface)]"
                        >
                          <button
                            type="button"
                            onClick={() => goFromSidebar(page)}
                            className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-[12px] text-[color:var(--reader-secondary)]"
                          >
                            <BookmarkCheck className="h-3.5 w-3.5 shrink-0 text-[color:var(--reader-secondary)]" />
                            <span className="flex-1">Página {page}</span>
                            <ChevronRight className="h-3.5 w-3.5 text-[color:var(--reader-muted)]" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const next = bookmarks.filter((item) => item !== page);
                              setBookmarks(next);
                              persist({ bookmarks: next });
                            }}
                            aria-label={`Quitar marca de la página ${page}`}
                            className="mr-1 rounded-md p-1 text-[color:var(--reader-muted)] hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {sidebarTab === "notes" && (
                <div className="flex h-full min-h-[320px] flex-col">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[color:var(--reader-muted)]">
                      Notas del libro
                    </p>
                    <span className="text-[9px] text-[color:var(--reader-muted)]">
                      {metadataSaveError ? "Error al guardar" : "Autoguardado"}
                    </span>
                  </div>
                  <textarea
                    aria-label="Notas del libro"
                    value={notes}
                    onChange={(event) => {
                      setNotes(event.target.value);
                      persist({ notes: event.target.value });
                    }}
                    placeholder="Escribe aquí tus apuntes, citas o ideas sobre este PDF…"
                    className="min-h-[220px] flex-1 resize-none rounded-lg border border-[color:var(--reader-border)] bg-[var(--reader-surface)] p-3 text-[12px] leading-5 text-[color:var(--reader-ink)] outline-none placeholder:text-[color:var(--reader-muted)] transition-colors focus:border-[color:var(--reader-ring)] focus:bg-[var(--reader-surface)]"
                  />
                  <button
                    type="button"
                    onClick={exportNotes}
                    className="mt-2 inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[var(--reader-hover)] px-3 text-[11px] font-semibold text-[color:var(--reader-secondary)] transition hover:bg-[var(--reader-hover)] hover:text-[color:var(--reader-ink)]"
                  >
                    <Download className="h-3.5 w-3.5" /> Exportar notas a Markdown
                  </button>
                </div>
              )}

              {sidebarTab === "search" && (
                <div>
                  <form onSubmit={(event) => void runSearch(event)} className="space-y-2">
                    <label className="relative block">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[color:var(--reader-muted)]" />
                      <input
                        ref={searchFieldRef}
                        value={searchInput}
                        onChange={(event) => setSearchInput(event.target.value)}
                        placeholder="Buscar en el PDF…"
                        aria-label="Buscar texto en el PDF"
                        className="h-9 w-full rounded-lg border border-[color:var(--reader-border)] bg-[var(--reader-surface)] pl-8 pr-2 text-[12px] text-[color:var(--reader-ink)] outline-none placeholder:text-[color:var(--reader-muted)] transition-colors focus:border-[color:var(--reader-ring)] focus:bg-[var(--reader-surface)]"
                      />
                    </label>
                    <div className="flex gap-1.5">
                      <button
                        type="submit"
                        disabled={searching || !searchInput.trim()}
                        className="inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[color:var(--reader-border)] bg-[var(--reader-hover)] px-2 text-[11px] font-semibold text-[color:var(--reader-ink)] transition-colors hover:bg-[var(--reader-hover)] disabled:opacity-40"
                      >
                        {searching ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Search className="h-3.5 w-3.5" />
                        )}
                        Buscar
                      </button>
                      {(searchQuery || searchResults.length > 0) && (
                        <button
                          type="button"
                          onClick={clearSearch}
                          className="h-8 rounded-lg bg-[var(--reader-hover)] px-2.5 text-[11px] text-[color:var(--reader-secondary)] hover:bg-[var(--reader-hover)]"
                        >
                          Limpiar
                        </button>
                      )}
                    </div>
                  </form>

                  {searching && (
                    <p className="mt-3 flex items-center gap-2 text-[10px] text-[color:var(--reader-muted)]">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Buscando en {searchProgress} de {totalPages} páginas…
                    </p>
                  )}
                  {!searching && searchDone && searchResults.length === 0 && (
                    <p className="mt-3 rounded-lg border border-dashed border-[color:var(--reader-border)] p-3 text-[11px] leading-5 text-[color:var(--reader-muted)]">
                      No se ha encontrado «{searchQuery}». Si el PDF es escaneado,
                      no contiene una capa de texto seleccionable.
                    </p>
                  )}
                  {searchResults.length > 0 && (
                    <div className="mt-3 space-y-1.5">
                      <p className="text-[10px] text-[color:var(--reader-muted)]">
                        {searchResults.reduce((total, hit) => total + hit.count, 0)}{" "}
                        coincidencias en {searchResults.length} páginas
                      </p>
                      {searchResults.map((hit) => (
                        <button
                          key={hit.page}
                          type="button"
                          onClick={() => goFromSidebar(hit.page)}
                          className="w-full rounded-lg border border-[color:var(--reader-border)] bg-[var(--reader-surface)] p-2.5 text-left transition hover:border-[color:var(--reader-ring)] hover:bg-[var(--reader-surface)]"
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold text-[color:var(--reader-ink)]">
                              Página {hit.page}
                            </span>
                            <span className="text-[9px] text-[color:var(--reader-muted)]">
                              {hit.count} {hit.count === 1 ? "vez" : "veces"}
                            </span>
                          </span>
                          <span className="mt-1 line-clamp-3 block text-[10.5px] leading-4 text-[color:var(--reader-muted)]">
                            …{hit.snippet}…
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="border-t border-[color:var(--reader-border)] px-3 py-2 text-[9px] text-[color:var(--reader-muted)]">
              {book.pages} páginas · {Math.round(progress)}% leído
            </div>
          </aside>
  );
}
