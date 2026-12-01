"use client";

import Image from "next/image";
import Link from "next/link";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  BookOpen,
  Check,
  Clock,
  Folder,
  FolderInput,
  HardDrive,
  LayoutGrid,
  Library,
  List,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Trash2,
  X,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import {
  animationDuration,
  motionAllowed,
} from "@/lib/interface-preferences";
import {
  LIBRARY_CATEGORIES,
  categoryLabel,
  normalizeCategory,
  type LibraryCategoryId,
} from "@/lib/library-categories";
import { lockBodyScroll } from "@/lib/scroll-lock";
import {
  deleteBook,
  formatBytes,
  importPdf,
  listBooks,
  progressPercent,
  updateBookCategory,
  type ImportStage,
  type LocalBook,
} from "@/lib/local-library";
import { cn } from "@/lib/utils";

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "No se pudo importar el PDF.";
}

function stageLabel(stage: ImportStage): string {
  if (stage === "reading") return "Leyendo el PDF";
  if (stage === "cover") return "Generando la portada";
  return "Guardando en IndexedDB";
}

type LibraryFilter = "all" | "reading" | "not-started";
type LibraryViewMode = "grid" | "list";

const FILTERS: Array<{ value: LibraryFilter; label: string }> = [
  { value: "all", label: "Todos" },
  { value: "reading", label: "En curso" },
  { value: "not-started", label: "Sin empezar" },
];

const VIEW_MODE_KEY_PREFIX = "atlantium:library:view-mode:";
const RECENTS_COLLAPSED_KEY_PREFIX = "atlantium:library:recents-collapsed:";

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Sin almacenamiento persistente seguimos en memoria. */
  }
}

const BookCover = memo(function BookCover({
  book,
  className,
  sizes,
}: {
  book: LocalBook;
  className?: string;
  sizes: string;
}) {
  if (!book.cover) {
    return (
      <div
        className={cn(
          "flex h-full w-full items-center justify-center bg-slate-200 text-slate-500 dark:bg-slate-800 dark:text-slate-300",
          className,
        )}
      >
        <BookOpen className="h-7 w-7 opacity-65" />
      </div>
    );
  }
  return (
    <Image
      src={book.cover}
      alt={`Portada de ${book.title}`}
      fill
      unoptimized
      sizes={sizes}
      className={cn("object-cover", className)}
    />
  );
});

export default function LibraryView() {
  const { user } = useAuth();
  const {
    density,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
    navigationMotion,
    animationSpeed,
  } = usePreferences();

  const [books, setBooks] = useState<LocalBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importLabel, setImportLabel] = useState("");
  const [pendingDelete, setPendingDelete] = useState<LocalBook | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [category, setCategory] = useState<"all" | LibraryCategoryId>("all");
  const [importCategory, setImportCategory] = useState<LibraryCategoryId>("apuntes");
  const [menu, setMenu] = useState<{ book: LocalBook; x: number; y: number } | null>(null);
  const [viewMode, setViewMode] = useState<LibraryViewMode>("grid");
  const [recentsCollapsed, setRecentsCollapsed] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const userScope = user?.id ? String(user.id) : "local";
  const isDetailed = density === "detailed";

  const allowEntryMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
  );
  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );

  const entryDuration = allowEntryMotion ? animationDuration(0.22, animationSpeed) : 0;
  const panelDuration = allowPanelMotion ? animationDuration(0.22, animationSpeed) : 0;
  const itemDuration = allowPanelMotion ? animationDuration(0.2, animationSpeed) : 0;

  useEffect(() => {
    const savedMode = readStorage(`${VIEW_MODE_KEY_PREFIX}${userScope}`);
    setViewMode(savedMode === "list" ? "list" : "grid");
    const savedCollapsed = readStorage(`${RECENTS_COLLAPSED_KEY_PREFIX}${userScope}`);
    setRecentsCollapsed(savedCollapsed === "1");
  }, [userScope]);

  const updateViewMode = useCallback(
    (next: LibraryViewMode) => {
      setViewMode(next);
      writeStorage(`${VIEW_MODE_KEY_PREFIX}${userScope}`, next);
    },
    [userScope],
  );

  const toggleRecents = useCallback(() => {
    setRecentsCollapsed((current) => {
      const next = !current;
      writeStorage(`${RECENTS_COLLAPSED_KEY_PREFIX}${userScope}`, next ? "1" : "0");
      return next;
    });
  }, [userScope]);

  const load = useCallback(async () => {
    try {
      const localBooks = await listBooks();
      setBooks(localBooks);
      setError(null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const closeDeleteDialog = useCallback(() => {
    setPendingDelete(null);
    const previous = lastFocusRef.current;
    lastFocusRef.current = null;
    if (previous && document.contains(previous)) {
      window.requestAnimationFrame(() => previous.focus());
    }
  }, []);

  const openDeleteDialog = useCallback((book: LocalBook) => {
    lastFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMenu(null);
    setPendingDelete(book);
  }, []);

  const closeMenu = useCallback(() => {
    setMenu(null);
    const previous = lastFocusRef.current;
    lastFocusRef.current = null;
    if (previous && document.contains(previous)) {
      window.requestAnimationFrame(() => previous.focus());
    }
  }, []);

  useEffect(() => {
    if (!pendingDelete) return;
    cancelDeleteRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deleting) {
        event.preventDefault();
        closeDeleteDialog();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    const releaseScrollLock = lockBodyScroll();
    window.addEventListener("keydown", onKey);
    return () => {
      releaseScrollLock();
      window.removeEventListener("keydown", onKey);
    };
  }, [pendingDelete, deleting, closeDeleteDialog]);

  async function handleFiles(fileList: FileList | null) {
    const files = Array.from(fileList ?? []);
    if (files.length === 0 || importing) return;
    setImporting(true);
    setError(null);
    const failures: string[] = [];

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      try {
        await importPdf(
          file,
          (stage) => {
            setImportLabel(
              `${stageLabel(stage)}: ${file.name} (${index + 1}/${files.length})`,
            );
          },
          importCategory,
        );
      } catch (caught) {
        failures.push(`${file.name}: ${errorMessage(caught)}`);
      }
    }

    await load();
    setImporting(false);
    setImportLabel("");
    if (failures.length > 0) setError(failures.join(" "));
  }

  async function confirmDelete() {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      await deleteBook(pendingDelete.id);
      setBooks((current) => current.filter((book) => book.id !== pendingDelete.id));
      closeDeleteDialog();
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setDeleting(false);
    }
  }

  const openMenu = useCallback((book: LocalBook, point?: { x: number; y: number }) => {
    lastFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const width = 216;
    const height = 224;
    const x = point?.x ?? window.innerWidth / 2 - width / 2;
    const y = point?.y ?? window.innerHeight / 2 - height / 2;
    setMenu({
      book,
      x: Math.max(12, Math.min(x, window.innerWidth - width - 12)),
      y: Math.max(12, Math.min(y, window.innerHeight - height - 12)),
    });
  }, []);

  const moveBook = useCallback(
    async (book: LocalBook, next: LibraryCategoryId) => {
      closeMenu();
      if (book.category === next) return;
      try {
        const updated = await updateBookCategory(book.id, next);
        if (!updated) return;
        setBooks((current) =>
          current.map((item) => (item.id === updated.id ? updated : item)),
        );
      } catch (caught) {
        setError(errorMessage(caught));
      }
    },
    [closeMenu],
  );

  useEffect(() => {
    if (!menu) return;
    const firstItem = menuRef.current?.querySelector<HTMLButtonElement>(
      'button[role="menuitemradio"]:not([disabled])',
    );
    firstItem?.focus();
    const onResizeOrScroll = () => closeMenu();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeMenu();
        return;
      }
      if (!menuRef.current) return;
      const items = Array.from(
        menuRef.current.querySelectorAll<HTMLButtonElement>(
          'button[role="menuitemradio"]:not([disabled])',
        ),
      );
      if (items.length === 0) return;
      const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        items[(currentIndex + 1 + items.length) % items.length]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[(currentIndex - 1 + items.length) % items.length]?.focus();
      } else if (event.key === "Home") {
        event.preventDefault();
        items[0]?.focus();
      } else if (event.key === "End") {
        event.preventDefault();
        items[items.length - 1]?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [menu, closeMenu]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const book of books) {
      counts.set(book.category, (counts.get(book.category) ?? 0) + 1);
    }
    return counts;
  }, [books]);

  const totalSize = useMemo(
    () => books.reduce((sum, book) => sum + (Number(book.size) || 0), 0),
    [books],
  );

  // Priorizamos libros con lectura iniciada (lastPage > 1) respetando el orden
  // existente de listBooks() sin presentar updatedAt como fecha de última lectura.
  const recentBooks = useMemo(() => {
    const started = books.filter((book) => book.lastPage > 1);
    const source = started.length > 0 ? started : books;
    return source.slice(0, 4);
  }, [books]);

  const hasStartedBooks = useMemo(
    () => books.some((book) => book.lastPage > 1),
    [books],
  );

  const visibleBooks = useMemo(
    () =>
      books.filter((book) => {
        if (category !== "all" && book.category !== category) return false;
        if (filter === "reading") return book.lastPage > 1;
        if (filter === "not-started") return book.lastPage <= 1;
        return true;
      }),
    [books, category, filter],
  );

  const categoryTabs = useMemo(
    () => [
      {
        id: "all" as const,
        label: "Todos",
        hint: "Toda tu biblioteca local",
        count: books.length,
      },
      ...LIBRARY_CATEGORIES.map((option) => ({
        id: option.id,
        label: option.label,
        hint: option.hint,
        count: categoryCounts.get(option.id) ?? 0,
      })),
    ],
    [books.length, categoryCounts],
  );

  const handleCategoryKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % categoryTabs.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + categoryTabs.length) % categoryTabs.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = categoryTabs.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    const target = categoryTabs[nextIndex];
    setCategory(target.id);
    tabRefs.current[nextIndex]?.focus();
  };

  const gridColumnsClass = recentsCollapsed
    ? "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-6 min-[2100px]:grid-cols-7"
    : "grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4 2xl:grid-cols-5 min-[2100px]:grid-cols-6";

  return (
    <motion.div
      data-library-view
      data-density={density}
      data-panel-id="books"
      initial={allowEntryMotion ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: entryDuration, ease: [0.22, 1, 0.36, 1] }}
      className="mx-auto w-full max-w-[2400px] px-4 py-5 sm:px-6 lg:px-8"
    >
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        className="hidden"
        onChange={(event) => {
          void handleFiles(event.target.files);
          event.target.value = "";
        }}
      />

      <header
        data-library-header
        className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"
      >
        <div className="min-w-0">
          <h1 className="text-[28px] font-semibold leading-[1.1] tracking-[-0.03em] text-slate-900 dark:text-white sm:text-[32px]">
            Biblioteca
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.06] bg-white/60 px-2 py-0.5 text-[11.5px] font-medium text-slate-600 backdrop-blur-xl dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-white/60">
              <HardDrive className="h-3 w-3 shrink-0" />
              Solo en este dispositivo
            </span>
            {isDetailed && books.length > 0 ? (
              <p className="text-[12px] text-slate-500 dark:text-white/50">
                {books.length} {books.length === 1 ? "PDF" : "PDFs"} · {formatBytes(totalSize)}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex h-9 items-center gap-2 rounded-lg border border-black/[0.08] bg-white/70 px-3 text-[12px] font-medium text-slate-600 backdrop-blur-xl dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-white/65">
            <span className="whitespace-nowrap">Guardar en</span>
            <select
              value={importCategory}
              onChange={(event) => setImportCategory(normalizeCategory(event.target.value))}
              aria-label="Sección para los nuevos PDFs"
              className="max-w-[128px] cursor-pointer truncate bg-transparent text-[12px] font-semibold text-slate-900 outline-none dark:text-white"
            >
              {LIBRARY_CATEGORIES.map((option) => (
                <option key={option.id} value={option.id} className="text-slate-900">
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={importing}
            className="inline-flex h-9 shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-wait disabled:opacity-60 dark:bg-white dark:text-slate-950 dark:hover:bg-white/90"
          >
            {importing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            {importing ? "Importando…" : "Importar PDF"}
          </button>
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="mt-4 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50/90 p-3 text-[13px] text-rose-700 dark:border-rose-400/20 dark:bg-rose-500/10 dark:text-rose-200"
        >
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Cerrar aviso"
            className="rounded-md p-1 hover:bg-rose-100 dark:hover:bg-rose-500/15"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="mt-12 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-white/50">
          <Loader2 className="h-4 w-4 animate-spin" />
          Leyendo tu biblioteca local…
        </div>
      ) : books.length === 0 ? (
        <section className="glass-card mt-6 rounded-2xl border-dashed p-8 text-center sm:p-12">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-xl bg-black/[0.04] text-slate-500 dark:bg-white/[0.06] dark:text-white/60">
            <BookOpen className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-lg font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">
            Aún no tienes libros
          </h2>
          <p className="mx-auto mt-1.5 max-w-sm text-[13px] text-slate-500 dark:text-white/55">
            Importa uno o varios PDF para empezar a leer sin salir del navegador.
          </p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={importing}
            className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-white/90"
          >
            <Plus className="h-3.5 w-3.5" />
            Importar PDF
          </button>
        </section>
      ) : (
        <div
          data-library-layout
          className={cn(
            "mt-5 grid grid-cols-1 items-start gap-5",
            !recentsCollapsed && "lg:grid-cols-[minmax(0,1fr)_272px] 2xl:grid-cols-[minmax(0,1fr)_304px]",
          )}
        >
          {/* Columna principal: Colecciones arriba + controles + cuadrícula/lista */}
          <div className="min-w-0 space-y-5">
            {/* Colecciones (categorías existentes con contadores reales) */}
            <section aria-label="Colecciones">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-white/50">
                  Colecciones
                </h2>
              </div>
              <div
                role="tablist"
                aria-label="Secciones de la biblioteca"
                className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5"
              >
                {categoryTabs.map((tab, index) => {
                  const active = category === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(node) => {
                        tabRefs.current[index] = node;
                      }}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      tabIndex={active ? 0 : -1}
                      onClick={() => setCategory(tab.id)}
                      onKeyDown={(event) => handleCategoryKeyDown(event, index)}
                      className={cn(
                        "relative flex min-w-0 items-center gap-2.5 rounded-lg border px-3 text-left transition-colors",
                        isDetailed ? "py-2.5" : "py-2",
                        active
                          ? "border-slate-900/20 bg-white/90 text-slate-950 shadow-sm dark:border-white/25 dark:bg-white/[0.14] dark:text-white"
                          : "border-black/[0.07] bg-white/55 text-slate-700 hover:bg-white/80 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-white/75 dark:hover:bg-white/[0.08]",
                      )}
                    >
                      <span
                        className={cn(
                          "flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
                          active
                            ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                            : "bg-black/[0.05] text-slate-500 dark:bg-white/[0.08] dark:text-white/60",
                        )}
                      >
                        {tab.id === "all" ? (
                          <Library className="h-3.5 w-3.5" />
                        ) : (
                          <Folder className="h-3.5 w-3.5" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-[12.5px] font-semibold">
                            {tab.label}
                          </span>
                          <span
                            className={cn(
                              "shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums",
                              active
                                ? "bg-slate-900/10 text-slate-800 dark:bg-white/20 dark:text-white"
                                : "bg-black/[0.05] text-slate-500 dark:bg-white/[0.08] dark:text-white/55",
                            )}
                          >
                            {tab.count}
                          </span>
                        </span>
                        {isDetailed ? (
                          <span className="mt-0.5 block truncate text-[11px] text-slate-500 dark:text-white/45">
                            {tab.hint}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Barra de herramientas: título activo, filtros de lectura, alternancia lista/cuadrícula y botón de recientes */}
            <section aria-label="Libros">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-slate-900 dark:text-white">
                    {category === "all" ? "Todos los libros" : categoryLabel(category)}
                    <span className="ml-2 text-[12px] font-normal text-slate-500 dark:text-white/50">
                      {visibleBooks.length} de {books.length}
                    </span>
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Filtrar por estado de lectura"
                    className="inline-flex items-center gap-1 rounded-lg border border-black/[0.07] bg-white/55 p-1 backdrop-blur-xl dark:border-white/[0.08] dark:bg-white/[0.04]"
                  >
                    {FILTERS.map((option) => {
                      const active = filter === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setFilter(option.value)}
                          aria-pressed={active}
                          className={cn(
                            "h-7 touch-manipulation rounded-md px-2.5 text-[12px] font-medium transition-colors",
                            active
                              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                              : "text-slate-600 hover:bg-black/[0.05] hover:text-slate-900 dark:text-white/65 dark:hover:bg-white/[0.08] dark:hover:text-white",
                          )}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>

                  <div
                    role="group"
                    aria-label="Modo de visualización"
                    className="inline-flex items-center gap-0.5 rounded-lg border border-black/[0.07] bg-white/55 p-1 backdrop-blur-xl dark:border-white/[0.08] dark:bg-white/[0.04]"
                  >
                    <button
                      type="button"
                      onClick={() => updateViewMode("grid")}
                      aria-pressed={viewMode === "grid"}
                      aria-label="Vista en cuadrícula"
                      title="Vista en cuadrícula"
                      className={cn(
                        "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors",
                        viewMode === "grid"
                          ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                          : "text-slate-500 hover:bg-black/[0.05] hover:text-slate-900 dark:text-white/60 dark:hover:bg-white/[0.08] dark:hover:text-white",
                      )}
                    >
                      <LayoutGrid className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => updateViewMode("list")}
                      aria-pressed={viewMode === "list"}
                      aria-label="Vista en lista"
                      title="Vista en lista"
                      className={cn(
                        "inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors",
                        viewMode === "list"
                          ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                          : "text-slate-500 hover:bg-black/[0.05] hover:text-slate-900 dark:text-white/60 dark:hover:bg-white/[0.08] dark:hover:text-white",
                      )}
                    >
                      <List className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {recentsCollapsed ? (
                    <button
                      type="button"
                      onClick={toggleRecents}
                      aria-expanded={false}
                      aria-label="Mostrar lecturas recientes"
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white/65 px-2.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.11]"
                    >
                      <PanelRightOpen className="h-3.5 w-3.5" />
                      Recientes
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Colección de libros: cuadrícula o lista */}
              <motion.div
                layout={allowPanelMotion}
                data-library-books
                data-view-mode={viewMode}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className={cn(
                  viewMode === "grid"
                    ? `grid gap-3.5 ${gridColumnsClass}`
                    : "flex flex-col gap-2",
                )}
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  {visibleBooks.map((book) => {
                    const percent = progressPercent(book);
                    const readingText =
                      book.lastPage > 1
                        ? `Pág. ${book.lastPage} de ${book.pages}`
                        : "Sin empezar";

                    if (viewMode === "list") {
                      return (
                        <motion.article
                          key={book.id}
                          layout={allowPanelMotion}
                          initial={allowPanelMotion ? { opacity: 0, y: 6 } : false}
                          animate={{ opacity: 1, y: 0 }}
                          exit={allowPanelMotion ? { opacity: 0, scale: 0.98 } : { opacity: 0 }}
                          transition={{ duration: itemDuration, ease: [0.22, 1, 0.36, 1] }}
                          onContextMenu={(event) => {
                            event.preventDefault();
                            openMenu(book, { x: event.clientX, y: event.clientY });
                          }}
                          className="glass-card group flex min-w-0 items-center gap-3 rounded-xl px-3 py-2.5 transition-colors hover:border-black/[0.12] dark:hover:border-white/[0.16]"
                        >
                          <Link
                            href={`/library/${book.id}`}
                            className={cn(
                              "relative shrink-0 overflow-hidden rounded-md border border-black/[0.08] bg-slate-100 shadow-sm dark:border-white/[0.1] dark:bg-slate-800",
                              isDetailed ? "aspect-[3/4] w-11" : "aspect-[3/4] w-9",
                            )}
                          >
                            <BookCover book={book} sizes="48px" />
                          </Link>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <Link
                                href={`/library/${book.id}`}
                                className="truncate text-[13.5px] font-semibold text-slate-900 hover:underline dark:text-white"
                              >
                                {book.title}
                              </Link>
                              {isDetailed ? (
                                <span className="inline-flex shrink-0 items-center rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10.5px] font-medium text-slate-600 dark:bg-white/[0.08] dark:text-white/65">
                                  {categoryLabel(book.category)}
                                </span>
                              ) : null}
                            </div>

                            {isDetailed ? (
                              <p className="mt-0.5 truncate text-[11.5px] text-slate-500 dark:text-white/50">
                                {book.author} · {book.pages} páginas · {formatBytes(book.size)} · {readingText}
                              </p>
                            ) : (
                              <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-white/50">
                                {readingText}
                              </p>
                            )}
                          </div>

                          <div className="hidden w-28 shrink-0 items-center gap-2 sm:flex">
                            <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/15">
                              <div
                                className="h-full rounded-full bg-slate-900 dark:bg-white"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                            <span className="w-8 text-right text-[11px] font-medium tabular-nums text-slate-500 dark:text-white/60">
                              {percent}%
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                openMenu(book, { x: rect.right - 216, y: rect.bottom + 6 });
                              }}
                              aria-label={`Mover ${book.title} a otra sección`}
                              title="Mover a otra sección"
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-black/[0.06] hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 dark:text-white/45 dark:hover:bg-white/10 dark:hover:text-white"
                            >
                              <FolderInput className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openDeleteDialog(book)}
                              aria-label={`Eliminar ${book.title}`}
                              title="Eliminar PDF y datos locales"
                              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 dark:text-white/45 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </motion.article>
                      );
                    }

                    return (
                      <motion.article
                        key={book.id}
                        layout={allowPanelMotion}
                        initial={allowPanelMotion ? { opacity: 0, scale: 0.98, y: 8 } : false}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={allowPanelMotion ? { opacity: 0, scale: 0.96 } : { opacity: 0 }}
                        whileHover={allowPanelMotion ? { y: -2 } : undefined}
                        transition={{ duration: itemDuration, ease: [0.22, 1, 0.36, 1] }}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          openMenu(book, { x: event.clientX, y: event.clientY });
                        }}
                        className="glass-card group flex min-w-0 flex-col rounded-xl p-2.5 transition-colors hover:border-black/[0.12] dark:hover:border-white/[0.16]"
                      >
                        <Link
                          href={`/library/${book.id}`}
                          className="relative block aspect-[3/4] w-full overflow-hidden rounded-lg border border-black/[0.08] bg-slate-100 shadow-[0_6px_18px_-12px_rgba(15,23,42,0.35)] transition-shadow duration-200 group-hover:shadow-[0_10px_22px_-12px_rgba(15,23,42,0.4)] dark:border-white/[0.1] dark:bg-slate-800"
                        >
                          <BookCover
                            book={book}
                            sizes="(max-width: 640px) 46vw, (max-width: 1280px) 24vw, 220px"
                          />
                        </Link>

                        <div className="mt-2.5 flex min-w-0 flex-1 flex-col">
                          <div className="flex items-start justify-between gap-1">
                            <Link
                              href={`/library/${book.id}`}
                              className="line-clamp-2 min-w-0 flex-1 text-[13px] font-semibold leading-snug text-slate-900 hover:underline dark:text-white/95"
                            >
                              {book.title}
                            </Link>
                            <div className="flex shrink-0 items-center gap-0.5">
                              <button
                                type="button"
                                onClick={(event) => {
                                  const rect = event.currentTarget.getBoundingClientRect();
                                  openMenu(book, { x: rect.right - 216, y: rect.bottom + 6 });
                                }}
                                aria-label={`Mover ${book.title} a otra sección`}
                                title="Mover a otra sección"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-black/[0.06] hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 dark:text-white/40 dark:hover:bg-white/10 dark:hover:text-white"
                              >
                                <FolderInput className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openDeleteDialog(book)}
                                aria-label={`Eliminar ${book.title}`}
                                title="Eliminar PDF y datos locales"
                                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 dark:text-white/40 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {isDetailed ? (
                            <div className="mt-1 space-y-1">
                              <p className="truncate text-[11px] text-slate-500 dark:text-white/50">
                                {book.author}
                              </p>
                              <p className="truncate text-[10.5px] text-slate-400 dark:text-white/40">
                                {book.pages} páginas · {formatBytes(book.size)}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-white/[0.08] dark:text-white/60">
                                  {categoryLabel(book.category)}
                                </span>
                                <span className="text-[10.5px] text-slate-500 dark:text-white/45">
                                  {readingText}
                                </span>
                              </div>
                            </div>
                          ) : null}

                          <div className="mt-auto pt-2.5">
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/15">
                                <div
                                  className="h-full rounded-full bg-slate-900 dark:bg-white"
                                  style={{ width: `${percent}%` }}
                                />
                              </div>
                              <span className="shrink-0 text-[10.5px] font-medium tabular-nums text-slate-500 dark:text-white/60">
                                {percent}%
                              </span>
                            </div>
                          </div>
                        </div>
                      </motion.article>
                    );
                  })}
                </AnimatePresence>

                {visibleBooks.length === 0 ? (
                  <motion.p
                    key="library-empty"
                    initial={allowPanelMotion ? { opacity: 0, y: 6 } : false}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: itemDuration }}
                    className="col-span-full rounded-xl border border-dashed border-black/[0.1] px-4 py-8 text-center text-[12.5px] text-slate-500 dark:border-white/[0.12] dark:text-white/45"
                  >
                    {category === "all"
                      ? "No hay libros en este filtro."
                      : `Aún no hay PDFs en ${categoryLabel(category)}.`}
                  </motion.p>
                ) : null}
              </motion.div>
            </section>
          </div>

          {/* Panel único de Lecturas recientes (arriba en móvil, lateral derecho en escritorio) */}
          <AnimatePresence initial={false}>
            {!recentsCollapsed && recentBooks.length > 0 ? (
              <motion.aside
                key="library-recents"
                data-library-recents
                aria-label="Lecturas recientes"
                initial={allowPanelMotion ? { opacity: 0, x: 12 } : false}
                animate={{ opacity: 1, x: 0 }}
                exit={allowPanelMotion ? { opacity: 0, x: 12 } : { opacity: 0 }}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className="glass-card order-first rounded-2xl p-4 lg:sticky lg:top-5 lg:order-none"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-slate-500 dark:text-white/55" />
                    <h2 className="text-[14px] font-semibold text-slate-900 dark:text-white">
                      Lecturas recientes
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={toggleRecents}
                    aria-expanded={true}
                    aria-label="Ocultar lecturas recientes"
                    title="Ocultar lecturas recientes"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-black/[0.06] hover:text-slate-900 dark:text-white/55 dark:hover:bg-white/10 dark:hover:text-white"
                  >
                    <PanelRightClose className="h-4 w-4" />
                  </button>
                </div>

                {!hasStartedBooks && isDetailed ? (
                  <p className="mt-1.5 text-[11.5px] text-slate-500 dark:text-white/45">
                    Aún no has iniciado lectura; abre cualquier PDF para retomar desde su página.
                  </p>
                ) : null}

                <div className="mt-3 space-y-2.5">
                  {recentBooks.map((book) => {
                    const percent = progressPercent(book);
                    return (
                      <Link
                        key={book.id}
                        href={`/library/${book.id}`}
                        className="group flex items-center gap-3 rounded-xl border border-black/[0.06] bg-white/55 p-2 transition-colors hover:bg-white/90 dark:border-white/[0.08] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                      >
                        <span className="relative aspect-[3/4] w-10 shrink-0 overflow-hidden rounded-md border border-black/[0.08] bg-slate-100 shadow-sm dark:border-white/[0.1] dark:bg-slate-800">
                          <BookCover book={book} sizes="40px" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 block text-[12.5px] font-semibold leading-snug text-slate-900 group-hover:underline dark:text-white">
                            {book.title}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-slate-500 dark:text-white/50">
                            {book.lastPage > 1
                              ? `Pág. ${book.lastPage} de ${book.pages}`
                              : "Sin empezar"}
                          </span>
                          <span className="mt-1.5 flex items-center gap-2">
                            <span className="block h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/15">
                              <span
                                className="block h-full rounded-full bg-slate-900 dark:bg-white"
                                style={{ width: `${percent}%` }}
                              />
                            </span>
                            <span className="shrink-0 text-[10.5px] font-medium tabular-nums text-slate-500 dark:text-white/55">
                              {percent}%
                            </span>
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </motion.aside>
            ) : null}
          </AnimatePresence>
        </div>
      )}

      {importing ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(var(--mobile-nav-offset,0px)+1rem)] right-4 z-[70] flex max-w-[calc(100vw-2rem)] items-center gap-3 rounded-xl border border-black/[0.08] bg-white/90 px-4 py-3 text-xs text-slate-800 shadow-lg backdrop-blur-2xl dark:border-white/10 dark:bg-slate-900/92 dark:text-white/85 lg:bottom-5"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-slate-700 dark:text-white" />
          <span className="min-w-0 truncate">{importLabel || "Preparando importación…"}</span>
        </div>
      ) : null}

      <AnimatePresence>
        {menu ? (
          <motion.div
            key="library-category-menu-overlay"
            initial={allowPanelMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: allowPanelMotion ? animationDuration(0.14, animationSpeed) : 0 }}
            className="fixed inset-0 z-[86]"
            onClick={closeMenu}
            onContextMenu={(event) => {
              event.preventDefault();
              closeMenu();
            }}
          >
            <motion.div
              ref={menuRef}
              role="menu"
              aria-label={`Mover ${menu.book.title} de sección`}
              initial={allowPanelMotion ? { opacity: 0, scale: 0.96 } : false}
              animate={{ opacity: 1, scale: 1 }}
              exit={allowPanelMotion ? { opacity: 0, scale: 0.96 } : { opacity: 0 }}
              transition={{ duration: allowPanelMotion ? animationDuration(0.16, animationSpeed) : 0 }}
              style={{ left: menu.x, top: menu.y }}
              className="fixed w-[216px] rounded-xl border border-black/[0.08] bg-white/95 p-1.5 shadow-xl backdrop-blur-2xl dark:border-white/10 dark:bg-slate-950/95"
              onClick={(event) => event.stopPropagation()}
            >
              <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400 dark:text-white/40">
                Mover a
              </p>
              {LIBRARY_CATEGORIES.map((option) => {
                const current = menu.book.category === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={current}
                    disabled={current}
                    onClick={() => void moveBook(menu.book, option.id)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400",
                      current
                        ? "text-slate-400 dark:text-white/35"
                        : "text-slate-700 hover:bg-black/[0.05] dark:text-white/80 dark:hover:bg-white/10",
                    )}
                  >
                    {option.label}
                    {current ? <Check className="h-3.5 w-3.5" /> : null}
                  </button>
                );
              })}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {pendingDelete ? (
          <motion.div
            key="library-delete-overlay"
            initial={allowPanelMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: allowPanelMotion ? animationDuration(0.18, animationSpeed) : 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm"
            onClick={() => !deleting && closeDeleteDialog()}
          >
            <motion.div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-local-book-title"
              initial={allowPanelMotion ? { opacity: 0, scale: 0.96, y: 8 } : false}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={allowPanelMotion ? { opacity: 0, scale: 0.96, y: 6 } : { opacity: 0 }}
              transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
              className="w-full max-w-md rounded-2xl border border-black/[0.08] bg-white/95 p-5 shadow-2xl backdrop-blur-2xl dark:border-white/10 dark:bg-slate-950/95"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-500/10 dark:text-rose-300">
                  <Trash2 className="h-4.5 w-4.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-rose-600 dark:text-rose-300">
                    Biblioteca local
                  </p>
                  <h2
                    id="delete-local-book-title"
                    className="mt-0.5 text-lg font-semibold tracking-[-0.02em] text-slate-900 dark:text-white"
                  >
                    ¿Eliminar este PDF?
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={closeDeleteDialog}
                  disabled={deleting}
                  aria-label="Cerrar"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-[13px] leading-5 text-slate-600 dark:text-white/60">
                Se borrarán el archivo, la portada, las marcas y las notas de{" "}
                <strong className="text-slate-900 dark:text-white">
                  {pendingDelete.title}
                </strong>{" "}
                de este dispositivo.
              </p>
              <div className="mt-4 flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-white/10 dark:bg-white/[0.04]">
                <span className="relative flex h-14 w-10 shrink-0 overflow-hidden rounded-md bg-slate-200 dark:bg-slate-800">
                  <BookCover book={pendingDelete} sizes="40px" />
                </span>
                <div className="min-w-0">
                  <p className="line-clamp-2 text-[12.5px] font-semibold text-slate-900 dark:text-white/90">
                    {pendingDelete.title}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-white/45">
                    {pendingDelete.pages} páginas · {formatBytes(pendingDelete.size)}
                  </p>
                </div>
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <button
                  ref={cancelDeleteRef}
                  type="button"
                  onClick={closeDeleteDialog}
                  disabled={deleting}
                  className="h-9 rounded-lg border border-black/[0.08] px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-40 dark:border-white/10 dark:text-white/75 dark:hover:bg-white/10"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void confirmDelete()}
                  disabled={deleting}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 disabled:opacity-50"
                >
                  {deleting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                  Eliminar PDF
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
}
