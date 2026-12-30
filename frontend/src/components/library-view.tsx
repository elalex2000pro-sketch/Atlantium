"use client";

import {useWorkspaceRefresh,useWorkspaceView} from "@/hooks/use-workspace-view";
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
  FolderInput,
  HardDrive,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SelectMenu } from "@/components/ui/select-menu";
import { ViewToggle } from "@/components/ui/view-toggle";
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

  formatBytes,
  hasLegacyLibraryData,
  importPdf,
  LibrarySessionChangedError,
  listBooks,
  progressPercent,
  updateBookCategory,
  type ImportStage,
  type LocalBook,
} from "@/lib/local-library";
import { localTrash } from "@/lib/workspace";
import { hasLegacyHighlights } from "@/lib/reader-highlights";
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
type LibrarySortMode = "recent" | "title";

const FILTERS: Array<{ value: LibraryFilter; label: string }> = [
  { value: "all", label: "Todos" },
  { value: "reading", label: "En curso" },
  { value: "not-started", label: "Sin empezar" },
];

const SORT_OPTIONS: Array<{ value: LibrarySortMode; label: string }> = [
  { value: "recent", label: "Más recientes" },
  { value: "title", label: "Título (A-Z)" },
];

const controlClass =
  "rounded-[7px] text-[0.75rem] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.98] disabled:opacity-50";
const iconControlClass =
  "ws-row inline-flex size-8 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground max-md:size-11";
const segmentClass =
  "relative inline-flex h-8 items-center justify-center whitespace-nowrap text-muted-foreground hover:text-foreground max-md:h-11";
const primaryActionClass =
  "inline-flex h-8 shrink-0 items-center justify-center gap-1.5 bg-primary px-3 text-primary-foreground shadow-sm hover:bg-primary/90 max-md:h-11";
const secondaryActionClass =
  "ws-row inline-flex h-8 items-center gap-2 border border-[var(--ws-border)] px-3 text-foreground max-md:h-11";
const coverFrameClass =
  "relative aspect-[3/4] shrink-0 overflow-hidden rounded-md border border-[var(--ws-border)] bg-muted shadow-sm";
const menuWidth = 216;
const menuHeight = 224;
const iconClass = "size-4 shrink-0";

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
          "flex h-full w-full items-center justify-center bg-muted text-muted-foreground",
          className,
        )}
      >
        <BookOpen aria-hidden="true" className="h-1/4 w-1/4 max-w-8" strokeWidth={1.7} />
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

function ReadingProgress({ percent, className }: { percent: number; className?: string }) {
  return (
    <span
      role="progressbar"
      aria-label="Progreso de lectura"
      aria-valuenow={percent}
      className={cn("flex min-w-0 items-center gap-2", className)}
    >
      <span className="h-0.5 flex-1 overflow-hidden rounded-full bg-foreground/10">
        <span className="block h-full bg-primary" style={{ width: `${percent}%` }} />
      </span>
      <span aria-hidden="true" className="w-[4ch] shrink-0 text-right text-[0.7rem] tabular-nums text-muted-foreground">
        {percent}%
      </span>
    </span>
  );
}

export default function LibraryView() {
  const { user, loading: authLoading } = useAuth();
  const {
    density,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
    navigationMotion,
    animationSpeed,
  } = usePreferences();

  const [booksState, setBooksState] = useState<{
    accountId: string | null;
    items: LocalBook[];
  }>({ accountId: null, items: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importLabel, setImportLabel] = useState("");
  const [pendingDelete, setPendingDelete] = useState<LocalBook | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [category, setCategory] = useState<"all" | LibraryCategoryId>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortMode, setSortMode] = useState<LibrarySortMode>("recent");
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [importCategory, setImportCategory] = useState<LibraryCategoryId>("apuntes");
  const [menu, setMenu] = useState<{ book: LocalBook; x: number; y: number } | null>(null);
  const [viewMode, setViewMode] = useState<LibraryViewMode>("grid");
  const [recentsCollapsed, setRecentsCollapsed] = useState(false);
  const [hasLegacyData, setHasLegacyData] = useState(false);
  const [legacyNoticeDismissed, setLegacyNoticeDismissed] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelDeleteRef = useRef<HTMLButtonElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const accountId = user?.id ? String(user.id) : null;
  useWorkspaceRefresh(()=>void load(accountId));
  useWorkspaceView(accountId,"library",{filter,category,sortMode},saved=>{
    setCategory(saved.category||"all");
    setFilter(saved.filter||"all");
    setSortMode(saved.sortMode||"recent");
  });
  const activeAccountIdRef = useRef<string | null>(accountId);
  activeAccountIdRef.current = accountId;

  const isAccountSynced = Boolean(accountId) && booksState.accountId === accountId;
  const books = useMemo(
    () => (isAccountSynced ? booksState.items : []),
    [isAccountSynced, booksState.items],
  );
  const effectiveLoading = authLoading || loading || (Boolean(accountId) && !isAccountSynced);
  const isImportingForAccount = isAccountSynced && importing;

  const userScope = accountId ?? "local";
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

  const segmentIndicator = (layoutId: string) => (
    <motion.span
      aria-hidden="true"
      layoutId={allowEntryMotion ? layoutId : undefined}
      transition={{ duration: allowEntryMotion ? animationDuration(0.18, animationSpeed) : 0, ease: [0.22, 1, 0.36, 1] }}
      className="absolute inset-0 rounded-[6px] bg-white shadow-sm ring-1 ring-black/[0.05] dark:bg-white/[0.13] dark:ring-white/[0.06]"
    />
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

  const load = useCallback(async (targetAccountId: string | null = activeAccountIdRef.current) => {
    if (!targetAccountId) {
      setBooksState({ accountId: null, items: [] });
      setError(null);
      setLoading(false);
      return;
    }
    try {
      const localBooks = await listBooks(targetAccountId);
      if (activeAccountIdRef.current !== targetAccountId) return;
      setBooksState({ accountId: targetAccountId, items: localBooks });
      setError(null);
    } catch (caught) {
      if (activeAccountIdRef.current !== targetAccountId) return;
      setBooksState({ accountId: targetAccountId, items: [] });
      setError(errorMessage(caught));
    } finally {
      if (activeAccountIdRef.current === targetAccountId) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    setBooksState({ accountId: null, items: [] });
    setPendingDelete(null);
    setMenu(null);
    setError(null);
    setImporting(false);
    setImportLabel("");
    setDeleting(false);
    setHasLegacyData(false);
    setLegacyNoticeDismissed(false);
    if (authLoading) {
      setLoading(true);
      return;
    }
    setLoading(Boolean(accountId));
    const targetAccountId = accountId;
    void load(targetAccountId).finally(() => {
      if (!targetAccountId || activeAccountIdRef.current !== targetAccountId) return;
      void hasLegacyLibraryData()
        .then((hasLegacyBooks) => {
          if (activeAccountIdRef.current !== targetAccountId) return;
          setHasLegacyData(hasLegacyBooks || hasLegacyHighlights());
        })
        .catch(() => {
          if (activeAccountIdRef.current !== targetAccountId) return;
          setHasLegacyData(hasLegacyHighlights());
        });
    });
  }, [accountId, authLoading, load]);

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
    const targetAccountId = activeAccountIdRef.current;
    if (files.length === 0 || importing || !targetAccountId) return;
    setImporting(true);
    setError(null);
    const failures: string[] = [];
    const isCurrentAccount = () => activeAccountIdRef.current === targetAccountId;

    for (let index = 0; index < files.length; index += 1) {
      if (!isCurrentAccount()) break;
      const file = files[index];
      try {
        await importPdf(
          targetAccountId,
          file,
          (stage) => {
            if (!isCurrentAccount()) return;
            setImportLabel(
              `${stageLabel(stage)}: ${file.name} (${index + 1}/${files.length})`,
            );
          },
          importCategory,
          { isCurrentAccount },
        );
      } catch (caught) {
        if (caught instanceof LibrarySessionChangedError || !isCurrentAccount()) {
          break;
        }
        failures.push(`${file.name}: ${errorMessage(caught)}`);
      }
    }

    if (isCurrentAccount()) {
      await load(targetAccountId);
      if (failures.length > 0 && isCurrentAccount()) {
        setError(failures.join(" "));
      }
      if (isCurrentAccount()) {
        setImporting(false);
        setImportLabel("");
      }
    }
  }

  async function confirmDelete() {
    const targetAccountId = activeAccountIdRef.current;
    if (!pendingDelete || deleting || !targetAccountId) return;
    const bookId = pendingDelete.id;
    const isCurrentAccount = () => activeAccountIdRef.current === targetAccountId;
    setDeleting(true);
    try {
      localTrash(targetAccountId, "pdf", bookId);
      if (!isCurrentAccount()) return;
      window.dispatchEvent(new Event("atlantium:library-catalog-changed"));
      setBooksState((current) =>
        current.accountId === targetAccountId
          ? { ...current, items: current.items.filter((book) => book.id !== bookId) }
          : current,
      );
      closeDeleteDialog();
    } catch (caught) {
      if (isCurrentAccount()) setError(errorMessage(caught));
    } finally {
      if (isCurrentAccount()) setDeleting(false);
    }
  }

  const openMenu = useCallback((book: LocalBook, point?: { x: number; y: number }) => {
    lastFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const x = point?.x ?? window.innerWidth / 2 - menuWidth / 2;
    const y = point?.y ?? window.innerHeight / 2 - menuHeight / 2;
    setMenu({
      book,
      x: Math.max(12, Math.min(x, window.innerWidth - menuWidth - 12)),
      y: Math.max(12, Math.min(y, window.innerHeight - menuHeight - 12)),
    });
  }, []);

  const moveBook = useCallback(
    async (book: LocalBook, next: LibraryCategoryId) => {
      closeMenu();
      const targetAccountId = activeAccountIdRef.current;
      if (book.category === next || !targetAccountId) return;
      const isCurrentAccount = () => activeAccountIdRef.current === targetAccountId;
      try {
        const updated = await updateBookCategory(targetAccountId, book.id, next, {
          isCurrentAccount,
        });
        if (!updated || !isCurrentAccount()) return;
        setBooksState((current) =>
          current.accountId === targetAccountId
            ? {
                ...current,
                items: current.items.map((item) => (item.id === updated.id ? updated : item)),
              }
            : current,
        );
      } catch (caught) {
        if (isCurrentAccount()) setError(errorMessage(caught));
      }
    },
    [closeMenu],
  );

  useEffect(() => {
    if (!menu) return;
    const firstItem = menuRef.current?.querySelector<HTMLButtonElement>(
      'button[role="menuitemradio"]:not([disabled])',
    );
    firstItem?.focus({ preventScroll: true });
    const onScroll = (event: Event) => {
      if (event.target !== menuRef.current) closeMenu();
    };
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
    window.addEventListener("resize", closeMenu);
    // Un desplazamiento previo al clic puede emitir su evento en este mismo fotograma.
    const scrollListenerFrame = window.requestAnimationFrame(() => {
      window.addEventListener("scroll", onScroll, true);
    });
    return () => {
      window.cancelAnimationFrame(scrollListenerFrame);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("scroll", onScroll, true);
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

  const visibleBooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = books.filter((book) => {
      if (category !== "all" && book.category !== category) return false;
      if (filter === "reading" && !(book.lastPage > 1)) return false;
      if (filter === "not-started" && !(book.lastPage <= 1)) return false;
      if (q && !book.title.toLowerCase().includes(q)) return false;
      return true;
    });
    if (sortMode === "title") {
      return [...list].sort((a, b) =>
        a.title.localeCompare(b.title, "es", { sensitivity: "base" }),
      );
    }
    return list;
  }, [books, category, filter, searchQuery, sortMode]);

  const handleDragOverDropzone = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!draggingFiles) setDraggingFiles(true);
  };

  const handleDragLeaveDropzone = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDraggingFiles(false);
    }
  };

  const handleDropDropzone = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDraggingFiles(false);
    if (isImportingForAccount) return;
    void handleFiles(event.dataTransfer.files);
  };

  const categoryTabs = useMemo(
    () => [
      {
        id: "all" as const,
        label: "Todos",
        count: books.length,
      },
      ...LIBRARY_CATEGORIES.map((option) => ({
        id: option.id,
        label: option.label,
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

  return (
    <motion.div
      data-library-view
      data-density={density}
      data-panel-id="books"
      initial={allowEntryMotion ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: entryDuration, ease: [0.22, 1, 0.36, 1] }}
      className="w-full px-4 py-2 text-foreground sm:px-5 lg:px-6"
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

      <PageHeader
        title="Biblioteca"
        badge={
          <span
            title="Los PDFs y anotaciones de esta biblioteca se guardan solo en este dispositivo"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ws-border)] bg-black/[0.03] px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:bg-white/[0.05]"
          >
            <HardDrive className="h-3 w-3 shrink-0" strokeWidth={1.75} />
            Almacenamiento local
          </span>
        }
        subtitle={
          isDetailed && books.length > 0
            ? `${books.length} ${books.length === 1 ? "PDF" : "PDFs"} · ${formatBytes(totalSize)}`
            : "Tus libros y apuntes en PDF guardados en este equipo."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <SelectMenu
              value={importCategory}
              onValueChange={(value) => setImportCategory(normalizeCategory(value))}
              options={LIBRARY_CATEGORIES.map((option) => ({
                value: option.id,
                label: option.label,
              }))}
              ariaLabel="Sección para los nuevos PDFs"
              triggerClassName="min-w-[8.5rem]"
            />
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={isImportingForAccount}
              className={cn(controlClass, primaryActionClass)}
            >
              {isImportingForAccount ? (
                <Loader2 className={cn(iconClass, allowPanelMotion && "animate-spin")} strokeWidth={1.7} />
              ) : (
                <Plus className={iconClass} strokeWidth={1.7} />
              )}
              {isImportingForAccount ? "Importando…" : "Importar PDF"}
            </button>
          </div>
        }
      />

      {isAccountSynced && error ? (
        <div
          role="alert"
          className="mt-4 flex items-center gap-3 rounded-[10px] bg-rose-500/10 p-2 pl-3 text-[0.8125rem] text-rose-700 dark:text-rose-300"
        >
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Cerrar aviso"
            className={cn(controlClass, iconControlClass)}
          >
            <X className={iconClass} strokeWidth={1.7} />
          </button>
        </div>
      ) : null}

      {isAccountSynced && hasLegacyData && !legacyNoticeDismissed ? (
        <div
          role="status"
          data-legacy-library-notice
          className="mt-4 flex items-start gap-3 rounded-[10px] border border-[var(--ws-border)] bg-card/60 p-3 text-[0.8125rem] text-muted-foreground backdrop-blur-md"
        >
          <span className="min-w-0 flex-1 break-words leading-relaxed">
            Hay PDFs o anotaciones locales de una versión anterior sin cuenta asignada en este
            dispositivo. Se conservan intactos y separados por privacidad; no se han asignado
            automáticamente y podrán recuperarse de forma segura más adelante.
          </span>
          <button
            type="button"
            onClick={() => setLegacyNoticeDismissed(true)}
            aria-label="Ocultar aviso de datos anteriores"
            className={cn(controlClass, iconControlClass, "shrink-0")}
          >
            <X className={iconClass} strokeWidth={1.7} />
          </button>
        </div>
      ) : null}

      {effectiveLoading ? (
        <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className={cn(iconClass, allowPanelMotion && "animate-spin")} strokeWidth={1.7} />
          Leyendo tu biblioteca local…
        </div>
      ) : (
        <div
          data-library-layout
          className={cn(
            "mt-5 grid grid-cols-1 items-start gap-6 lg:gap-8",
            books.length > 0 && !recentsCollapsed && "xl:[grid-template-columns:minmax(0,1fr)_clamp(13rem,20%,16rem)]",
          )}
        >
          <div className="min-w-0 space-y-5">
            {/* Colecciones siempre visibles */}
            <section aria-label="Colecciones">
              <div
                role="tablist"
                aria-label="Secciones de la biblioteca"
                className="flex flex-wrap gap-1 border-b border-[var(--ws-border)] pb-2"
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
                        controlClass,
                        segmentClass,
                        "gap-1.5 px-2.5",
                        active && "text-foreground",
                      )}
                    >
                      {active ? segmentIndicator("library-collection") : null}
                      <span className="relative z-10">{tab.label}</span>
                      <span className="relative z-10 text-[0.7rem] tabular-nums text-muted-foreground">
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Barra de herramientas siempre visible */}
            <section aria-label="Libros">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
                <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
                  <Search
                    aria-hidden="true"
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Buscar en tus PDFs…"
                    aria-label="Buscar libros en la biblioteca"
                    className="h-8 w-full rounded-[7px] border border-[var(--ws-border)] bg-white/75 pl-8 pr-2.5 text-[12.5px] text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 dark:bg-white/[0.04]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <SegmentedControl
                    ariaLabel="Filtrar por estado de lectura"
                    layoutId="library-filter"
                    value={filter}
                    onChange={setFilter}
                    options={FILTERS.map((option) => ({
                      value: option.value,
                      label: option.label,
                    }))}
                  />

                  <SelectMenu
                    value={sortMode}
                    onValueChange={(value) => setSortMode(value as LibrarySortMode)}
                    options={SORT_OPTIONS}
                    ariaLabel="Ordenar libros"
                    triggerClassName="min-w-[8.75rem]"
                  />

                  <ViewToggle
                    value={viewMode}
                    onChange={updateViewMode}
                    ariaLabel="Modo de visualización"
                    layoutId="library-view-mode"
                  />

                  {books.length > 0 && recentsCollapsed ? (
                    <button
                      type="button"
                      onClick={toggleRecents}
                      aria-expanded={false}
                      aria-label="Mostrar lecturas recientes"
                      className={cn(controlClass, secondaryActionClass)}
                    >
                      <PanelRightOpen className={iconClass} strokeWidth={1.7} />
                      Recientes
                    </button>
                  ) : null}
                </div>
              </div>

              {books.length === 0 ? (
                <EmptyState
                  variant="dropzone"
                  dragging={draggingFiles}
                  onDragOver={handleDragOverDropzone}
                  onDragLeave={handleDragLeaveDropzone}
                  onDrop={handleDropDropzone}
                  icon={<Upload className="h-5 w-5" strokeWidth={1.7} />}
                  title="Aún no tienes PDFs en tu biblioteca"
                  description="Arrastra archivos PDF aquí o impórtalos desde tu equipo. Se guardan localmente en este dispositivo para leer y subrayar sin conexión."
                  action={
                    <button
                      type="button"
                      onClick={() => inputRef.current?.click()}
                      disabled={isImportingForAccount}
                      className={cn(controlClass, primaryActionClass)}
                    >
                      <Plus className={iconClass} strokeWidth={1.7} />
                      Importar PDF
                    </button>
                  }
                  className="min-h-[300px]"
                />
              ) : visibleBooks.length === 0 ? (
                <EmptyState
                  icon={<Search className="h-5 w-5" strokeWidth={1.7} />}
                  title="No hay PDFs que coincidan"
                  description="Prueba con otro término de búsqueda o limpia los filtros activos."
                  action={
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        setFilter("all");
                        setCategory("all");
                      }}
                      className={cn(controlClass, secondaryActionClass)}
                    >
                      Limpiar filtros
                    </button>
                  }
                />
              ) : null}

              {/* Colección de libros: cuadrícula o lista */}
              <motion.div
                layout={allowPanelMotion}
                data-library-books
                data-view-mode={viewMode}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className={
                  visibleBooks.length === 0
                    ? "hidden"
                    : viewMode === "grid"
                      ? "relative grid grid-cols-[repeat(auto-fill,minmax(min(100%,10rem),1fr))] gap-x-4 gap-y-6 xl:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] xl:gap-x-6"
                      : "relative flex flex-col divide-y divide-[var(--ws-border)] border-y border-[var(--ws-border)]"
                }
              >
                <AnimatePresence key={accountId ?? "signed-out"} mode="popLayout" initial={false}>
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
                          className={cn(
                            "ws-row grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 px-1 sm:grid-cols-[auto_minmax(0,1fr)_7rem_auto] sm:gap-4 sm:px-2",
                            isDetailed ? "py-3" : "py-2",
                          )}
                        >
                          <Link
                            href={`/library/${book.id}`}
                            aria-label={`Abrir ${book.title}`}
                            className={cn(
                              coverFrameClass,
                              "outline-none focus-visible:ring-2 focus-visible:ring-ring",
                              isDetailed ? "w-11" : "w-9 max-md:w-11",
                            )}
                          >
                            <BookCover book={book} sizes="48px" />
                          </Link>

                          <div className="min-w-0 flex-1">
                            <Link
                              href={`/library/${book.id}`}
                              title={book.title}
                              className="block truncate rounded-[4px] text-sm font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                              {book.title}
                            </Link>
                            {isDetailed ? (
                              <p className="mt-1 truncate text-[0.75rem] text-muted-foreground">
                                {categoryLabel(book.category)} · {book.author}
                                <span className="hidden tabular-nums sm:inline"> · {book.pages} páginas · {formatBytes(book.size)}</span>
                              </p>
                            ) : null}
                            <p className="mt-1 text-[0.7rem] tabular-nums text-muted-foreground">
                              {readingText}
                            </p>
                            <ReadingProgress percent={percent} className="mt-1 max-w-28 sm:hidden" />
                          </div>

                          <ReadingProgress percent={percent} className="hidden sm:flex" />

                          <div className="flex shrink-0 items-center">
                            <button
                              type="button"
                              onClick={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                openMenu(book, { x: rect.right - menuWidth, y: rect.bottom + 6 });
                              }}
                              aria-label={`Mover ${book.title} a otra sección`}
                              title="Mover a otra sección"
                              className={cn(controlClass, iconControlClass)}
                            >
                              <FolderInput className={iconClass} strokeWidth={1.7} />
                            </button>
                            <button
                              type="button"
                              onClick={() => openDeleteDialog(book)}
                              aria-label={`Eliminar ${book.title}`}
                              title="Eliminar PDF y datos locales"
                              className={cn(controlClass, iconControlClass, "hover:text-rose-700 dark:hover:text-rose-300")}
                            >
                              <Trash2 className={iconClass} strokeWidth={1.7} />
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
                        className="group flex min-w-0 max-w-56 flex-col"
                      >
                        <Link
                          href={`/library/${book.id}`}
                          aria-label={`Abrir ${book.title}`}
                          className={cn(
                            coverFrameClass,
                            "block w-full rounded-lg shadow-[0_6px_18px_-12px_rgb(0_0_0/0.35)] outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            allowPanelMotion && "transition-shadow duration-200 group-hover:shadow-[0_10px_22px_-12px_rgb(0_0_0/0.4)]",
                          )}
                        >
                          <BookCover
                            book={book}
                            sizes="(max-width: 639px) 44vw, 220px"
                          />
                        </Link>

                        <div className="mt-2 flex min-w-0 flex-1 flex-col">
                          <Link
                            href={`/library/${book.id}`}
                            title={book.title}
                            className="line-clamp-2 rounded-[4px] text-sm font-medium leading-snug hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {book.title}
                          </Link>
                          {isDetailed ? (
                            <div className="mt-1 space-y-1 text-[0.75rem] text-muted-foreground">
                              <p className="truncate">{categoryLabel(book.category)} · {book.author}</p>
                              <p className="truncate tabular-nums">{book.pages} páginas · {formatBytes(book.size)}</p>
                            </div>
                          ) : null}
                          <div className="mt-auto pt-2">
                            <p className="text-[0.7rem] tabular-nums text-muted-foreground">{readingText}</p>
                            <div className="flex items-center gap-2">
                              <ReadingProgress percent={percent} className="flex-1" />
                              <div className="flex shrink-0 items-center">
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    const rect = event.currentTarget.getBoundingClientRect();
                                    openMenu(book, { x: rect.right - menuWidth, y: rect.bottom + 6 });
                                  }}
                                  aria-label={`Mover ${book.title} a otra sección`}
                                  title="Mover a otra sección"
                                  className={cn(controlClass, iconControlClass)}
                                >
                                  <FolderInput className={iconClass} strokeWidth={1.7} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openDeleteDialog(book)}
                                  aria-label={`Eliminar ${book.title}`}
                                  title="Eliminar PDF y datos locales"
                                  className={cn(controlClass, iconControlClass, "hover:text-rose-700 dark:hover:text-rose-300")}
                                >
                                  <Trash2 className={iconClass} strokeWidth={1.7} />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      </motion.article>
                    );
                  })}
                </AnimatePresence>
              </motion.div>
            </section>
          </div>

          {/* Panel único de Lecturas recientes (integrado en el lienzo) */}
          <AnimatePresence key={`recents-${accountId ?? "signed-out"}`} initial={false}>
            {!recentsCollapsed && recentBooks.length > 0 ? (
              <motion.aside
                key="library-recents"
                data-library-recents
                aria-label="Lecturas recientes"
                initial={allowPanelMotion ? { opacity: 0, x: 12 } : false}
                animate={{ opacity: 1, x: 0 }}
                exit={allowPanelMotion ? { opacity: 0, x: 12 } : { opacity: 0 }}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className="order-first min-w-0 border-b border-foreground/10 pb-4 xl:sticky xl:top-5 xl:order-none xl:border-b-0 xl:border-l xl:pb-0 xl:pl-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base font-semibold tracking-[-0.018em]">
                    Lecturas recientes
                  </h2>
                  <button
                    type="button"
                    onClick={toggleRecents}
                    aria-expanded={true}
                    aria-label="Ocultar lecturas recientes"
                    title="Ocultar lecturas recientes"
                    className={cn(controlClass, iconControlClass)}
                  >
                    <PanelRightClose className={iconClass} strokeWidth={1.7} />
                  </button>
                </div>

                {!hasStartedBooks && isDetailed ? (
                  <p className="mt-1 text-[0.75rem] text-muted-foreground">
                    Abre un PDF para empezar a leer.
                  </p>
                ) : null}

                <div className="mt-2 grid gap-x-4 sm:grid-cols-2 xl:grid-cols-1">
                  {recentBooks.map((book) => {
                    const percent = progressPercent(book);
                    return (
                      <Link
                        key={book.id}
                        href={`/library/${book.id}`}
                        className="ws-row group flex min-w-0 items-center gap-3 px-1 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className={cn(coverFrameClass, "w-9")}>
                          <BookCover book={book} sizes="40px" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="line-clamp-2 block text-sm font-medium leading-snug group-hover:underline">
                            {book.title}
                          </span>
                          <span className="mt-1 block text-[0.75rem] tabular-nums text-muted-foreground">
                            {book.lastPage > 1
                              ? `Pág. ${book.lastPage} de ${book.pages}`
                              : "Sin empezar"}
                          </span>
                          <ReadingProgress percent={percent} className="mt-1 max-w-36" />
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

      {isImportingForAccount ? (
        <div
          role="status"
          aria-live="polite"
          className="ws-surface fixed bottom-[calc(var(--mobile-nav-offset,0px)+1rem)] right-4 z-[70] flex max-w-[calc(100vw-2rem)] items-center gap-3 px-4 py-3 text-xs text-foreground shadow-md lg:bottom-5"
        >
          <Loader2 className={cn(iconClass, "text-muted-foreground", allowPanelMotion && "animate-spin")} strokeWidth={1.7} />
          <span className="min-w-0 truncate">{importLabel || "Preparando importación…"}</span>
        </div>
      ) : null}

      <AnimatePresence key={`menu-${accountId ?? "signed-out"}`}>
        {isAccountSynced && menu ? (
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
              style={{ left: menu.x, top: menu.y, width: menuWidth }}
              className="ws-surface fixed max-h-[calc(100dvh-24px)] overflow-y-auto p-1.5 shadow-lg"
              onClick={(event) => event.stopPropagation()}
            >
              <p className="px-2 py-1 text-[0.75rem] font-medium text-muted-foreground">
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
                      controlClass,
                      "ws-row flex min-h-8 w-full items-center justify-between gap-2 px-2 text-left max-md:min-h-11",
                      current && "bg-primary/10 text-foreground disabled:opacity-100",
                    )}
                  >
                    {option.label}
                    {current ? <Check className={iconClass} strokeWidth={1.7} /> : null}
                  </button>
                );
              })}
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence key={`delete-${accountId ?? "signed-out"}`}>
        {isAccountSynced && pendingDelete ? (
          <motion.div
            key="library-delete-overlay"
            initial={allowPanelMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: allowPanelMotion ? animationDuration(0.18, animationSpeed) : 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center bg-black/45 p-4"
            onClick={() => !deleting && closeDeleteDialog()}
          >
            <motion.div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-local-book-title"
              aria-describedby="delete-local-book-description"
              initial={allowPanelMotion ? { opacity: 0, scale: 0.96, y: 8 } : false}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={allowPanelMotion ? { opacity: 0, scale: 0.96, y: 6 } : { opacity: 0 }}
              transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
              className="ws-surface max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto p-4 shadow-lg sm:p-5"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3">
                <h2 id="delete-local-book-title" className="text-base font-semibold tracking-[-0.018em]">
                  ¿Eliminar este PDF?
                </h2>
                <button
                  type="button"
                  onClick={closeDeleteDialog}
                  disabled={deleting}
                  aria-label="Cerrar"
                  className={cn(controlClass, iconControlClass)}
                >
                  <X className={iconClass} strokeWidth={1.7} />
                </button>
              </div>
              <p id="delete-local-book-description" className="mt-2 text-sm text-muted-foreground">
                El PDF y sus anotaciones se conservarán 30 días en la papelera de este dispositivo.
              </p>
              <div className="mt-4 flex items-center gap-3 border-y border-foreground/10 py-3">
                <span className={cn(coverFrameClass, "w-10")}>
                  <BookCover book={pendingDelete} sizes="40px" />
                </span>
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium">{pendingDelete.title}</p>
                  <p className="mt-1 text-[0.75rem] tabular-nums text-muted-foreground">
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
                  className={cn(controlClass, secondaryActionClass)}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void confirmDelete()}
                  disabled={deleting}
                  className={cn(controlClass, "inline-flex h-8 items-center gap-2 bg-rose-700 px-3 text-white hover:bg-rose-800 max-md:h-11")}
                >
                  {deleting ? (
                    <Loader2 className={cn(iconClass, allowPanelMotion && "animate-spin")} strokeWidth={1.7} />
                  ) : (
                    <Trash2 className={iconClass} strokeWidth={1.7} />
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
