"use client";

import {useSaveStatus} from "@/hooks/use-save-status";
import {Columns2, Plus as QuickCreate} from "lucide-react";
import dynamic from "next/dynamic";
import {useSearchParams} from "next/navigation";
import {openSection, preferences, updatePreferences} from "@/lib/workspace";
import Link from "next/link";
import { useParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Highlighter,
  LayoutGrid,
  ListTree,
  Loader2,
  Minus,
  MousePointer2,
  MoveHorizontal,
  MoveVertical,
  NotebookPen,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCw,
  Search,
  Settings2,
  Undo2,
  X,
} from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Document, pdfjs } from "react-pdf";
import type { PDFDocumentProxy } from "pdfjs-dist";

import { useAuth } from "@/components/auth-provider";
import { ThemeCycleButton } from "@/components/theme-toggle";
import { WindowControls } from "@/components/window-controls";
import { registerDesktopRestartGuard } from "@/lib/desktop-updater";
import {
  getBook,
  getBookFile,
  markBookOpened,
  progressPercent,
  updateBook,
  type LocalBook,
} from "@/lib/local-library";
import {
  applyHighlightChanges,
  loadHighlightsWithStatus,
  readerHighlightsStorageKey,
  type HighlightChangeOp,
  type ReaderHighlight,
  type ReaderHighlightRect,
} from "@/lib/reader-highlights";
import { cn } from "@/lib/utils";
import {
  BOOK_SYNC_CHANNEL,
  DEFAULT_READER_TOOLS,
  DEFAULT_TOOLBAR_OPTIONS,
  PAGE_ASPECT,
  READER_TOOLBAR_KEY,
  READER_TOOLS,
  SIDEBAR_DESKTOP_WIDTH,
  applyPendingHighlightOps,
  buildOutline,
  clamp,
  clamp01,
  formatMetadataSaveError,
  getRegionRect,
  highlightText,
  isStorageQuotaError,
  readToolbarOptions,
  safeDownloadName,
  searchDocument,
  type BookSyncMessage,
  type FitMode,
  type HighlightDrag,
  type HighlightSession,
  type OutlineNode,
  type ReaderTab,
  type ReaderTool,
  type ReaderToolbarOptions,
  type SearchHit,
  type SearchToken,
} from "./library/reader-helpers";
import { PdfPage, ReaderState } from "./library/reader-pdf-page";
import { ReaderSidebar } from "./library/reader-sidebar";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";


const Study=dynamic(()=>import("./workspace/study"),{ssr:false});

export default function BookReaderView() {
  const params = useParams();
  const bookId = String(params.id);
  const { user, loading: authLoading } = useAuth();
  const accountId = user?.id ? String(user.id) : null;
  const activeAccountIdRef = useRef<string | null>(accountId);
  activeAccountIdRef.current = accountId;
  const loadedAccountIdRef = useRef<string | null>(null);

  const [book, setBook] = useState<LocalBook | null>(null);
  const [loadedOwnerId, setLoadedOwnerId] = useState<string | null>(null);
  const [file, setFile] = useState<Blob | null>(null);
  const [loadingBook, setLoadingBook] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [pdfDocument, setPdfDocument] = useState<PDFDocumentProxy | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageDraft, setPageDraft] = useState("1");
  const [zoom, setZoom] = useState(100);
  const [fitMode, setFitMode] = useState<FitMode>("custom");
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window === "undefined" ? true : window.innerWidth >= SIDEBAR_DESKTOP_WIDTH,
  );
  const [sidebarTab, setSidebarTab] = useState<ReaderTab>("pages");
  const [toolbar, setToolbar] = useState(readToolbarOptions);
  const [outline, setOutline] = useState<OutlineNode[]>([]);
  const [outlineLoading, setOutlineLoading] = useState(false);
  const [bookmarks, setBookmarks] = useState<number[]>([]);
  const [notes, setNotes] = useState("");
  const [highlightMode, setHighlightMode] = useState(false);
  const [highlightSession, setHighlightSession] = useState<HighlightSession | null>(null);
  const highlightSessionRef = useRef<HighlightSession | null>(null);
  const [metadataSaveError, setMetadataSaveError] = useState<string | null>(null);
  const [highlightSaveError, setHighlightSaveError] = useState<string | null>(null);
  const [retryingSave, setRetryingSave] = useState(false);
  const [dragDraft, setDragDraft] = useState<{ page: number; rect: ReaderHighlightRect } | null>(null);
  const dragRef = useRef<HighlightDrag | null>(null);
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchDone, setSearchDone] = useState(false);
  const [searchProgress, setSearchProgress] = useState(0);
  const [contentSize, setContentSize] = useState({
    width: typeof window === "undefined" ? 1200 : window.innerWidth,
    height: typeof window === "undefined" ? 800 : window.innerHeight,
    viewportWidth: typeof window === "undefined" ? 1200 : window.innerWidth,
  });

  const [contentElement, setContentElement] = useState<HTMLDivElement | null>(null);
  const readerRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const sidebarToggleRef = useRef<HTMLButtonElement>(null);
  const sidebarCloseRef = useRef<HTMLButtonElement>(null);
  const sidebarScrollRef = useRef<HTMLDivElement>(null);
  const searchFieldRef = useRef<HTMLInputElement>(null);
  const pendingSidebarFocus = useRef<"search" | "panel" | null>(null);
  const toolbarMenuRef = useRef<HTMLDetailsElement>(null);
  const bookRef = useRef<LocalBook | null>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const lastObservedPageRef = useRef(1);
  const requestedPageRef = useRef<number | null>(null);
  const currentPageRef = useRef(1);
  const closingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const inFlightMetadataWritesRef = useRef(0);
  const pendingPatchRef = useRef<Partial<LocalBook>>({});
  const metadataSaveErrorRef = useRef<string | null>(null);
  const highlightSaveErrorRef = useRef<string | null>(null);
  const pendingHighlightOpsRef = useRef<HighlightChangeOp[]>([]);
  const syncChannelRef = useRef<BroadcastChannel | null>(null);
  const searchTokenRef = useRef<SearchToken>({ cancelled: true });
  const outlineTokenRef = useRef<{ cancelled: boolean }>({ cancelled: true });
  const [loadGeneration, setLoadGeneration] = useState(0);
  const loadGenerationRef = useRef(0);
  const initialPageRef = useRef(1);
  const pageRestoreTimerRef = useRef<number | null>(null);
  const scrollReadyRef = useRef(false);
  const [scrollReady, setScrollReady] = useState(false);
  // Ancla de lectura: guarda la página y su posición vertical antes de un
  // cambio de zoom/ancho para restaurarla cuando el navegador reflowe el PDF.
  const zoomAnchorRef = useRef<{ page: number; top: number } | null>(null);
  const pageLockRef = useRef(false);
  const pageLockTimerRef = useRef<number | null>(null);
  const zoomRef = useRef(100);

  const setReaderPage = useCallback((page: number) => {
    currentPageRef.current = page;
    setPageNumber(page);
  }, []);

  const cancelPageRestore = useCallback(() => {
    if (pageRestoreTimerRef.current === null) return;
    window.clearTimeout(pageRestoreTimerRef.current);
    pageRestoreTimerRef.current = null;
  }, []);

  const clearPageLock = useCallback(() => {
    if (pageLockTimerRef.current !== null) {
      window.clearTimeout(pageLockTimerRef.current);
      pageLockTimerRef.current = null;
    }
    zoomAnchorRef.current = null;
    pageLockRef.current = false;
  }, []);

  const flushPendingHighlights = useCallback(() => {
    const targetAccountId = loadedAccountIdRef.current;
    const targetBookId = bookRef.current?.id ?? bookId;
    if (
      !targetAccountId ||
      !targetBookId ||
      pendingHighlightOpsRef.current.length === 0
    ) {
      return { ok: true };
    }
    const result = applyHighlightChanges(
      targetAccountId,
      targetBookId,
      pendingHighlightOpsRef.current,
    );
    const stillSameBook =
      loadedAccountIdRef.current === targetAccountId &&
      (bookRef.current?.id ?? bookId) === targetBookId;
    if (result.ok) {
      pendingHighlightOpsRef.current = [];
      if (stillSameBook) {
        highlightSaveErrorRef.current = null;
        setHighlightSaveError(null);
        const currentSession = highlightSessionRef.current;
        if (currentSession && currentSession.bookId === targetBookId && result.marks) {
          const persistedIds = new Set(result.marks.map((mark) => mark.id));
          const synced: HighlightSession = {
            bookId: targetBookId,
            marks: result.marks,
            undoIds: currentSession.undoIds.filter((id) => persistedIds.has(id)),
          };
          highlightSessionRef.current = synced;
          setHighlightSession(synced);
        }
      }
      return result;
    }
    if (stillSameBook) {
      const message =
        result.error ?? "No se pudieron guardar los subrayados en este dispositivo.";
      highlightSaveErrorRef.current = message;
      setHighlightSaveError(message);
    }
    return result;
  }, [bookId]);

  const flushSave = useCallback(async (): Promise<boolean> => {
    const targetAccountId = loadedAccountIdRef.current;
    const targetBookId = bookRef.current?.id;
    if (
      !targetBookId ||
      !targetAccountId ||
      Object.keys(pendingPatchRef.current).length === 0
    ) {
      return true;
    }
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const patch = pendingPatchRef.current;
    pendingPatchRef.current = {};

    // Serializa las escrituras en la partición aislada de la cuenta propietaria
    // para que un cierre de sesión o cambio de cuenta no pierda ediciones
    // pendientes ni pueda contaminar otra cuenta.
    const runWrite = async (): Promise<boolean> => {
      inFlightMetadataWritesRef.current += 1;
      try {
        await updateBook(targetAccountId, targetBookId, patch);
        const stillSameBook =
          loadedAccountIdRef.current === targetAccountId &&
          bookRef.current?.id === targetBookId;
        if (stillSameBook && Object.keys(pendingPatchRef.current).length === 0) {
          metadataSaveErrorRef.current = null;
          setMetadataSaveError(null);
        }
        try {
          syncChannelRef.current?.postMessage({
            accountId: targetAccountId,
            bookId: targetBookId,
            fields: Object.keys(patch),
          } satisfies BookSyncMessage);
        } catch {
          // Canal cerrado o no disponible.
        }
        return true;
      } catch (caught) {
        const stillSameBook =
          loadedAccountIdRef.current === targetAccountId &&
          bookRef.current?.id === targetBookId;
        if (stillSameBook) {
          // Conserva los campos fallidos debajo de cualquier edición posterior.
          pendingPatchRef.current = { ...patch, ...pendingPatchRef.current };
          const message = formatMetadataSaveError(caught);
          metadataSaveErrorRef.current = message;
          setMetadataSaveError(message);
        }
        return false;
      } finally {
        inFlightMetadataWritesRef.current = Math.max(
          0,
          inFlightMetadataWritesRef.current - 1,
        );
      }
    };

    const writePromise =
      inFlightMetadataWritesRef.current === 0
        ? runWrite()
        : saveQueueRef.current.then(runWrite, runWrite);

    saveQueueRef.current = writePromise.then(
      () => undefined,
      () => undefined,
    );
    return writePromise;
  }, []);

  const persist = useCallback(
    (patch: Partial<LocalBook>) => {
      if (!bookRef.current || !loadedAccountIdRef.current) return;
      if (activeAccountIdRef.current !== loadedAccountIdRef.current) return;
      bookRef.current = {
        ...bookRef.current,
        ...patch,
        updatedAt: Date.now(),
      };
      setBook((current) => (current ? { ...current, ...patch } : current));
      pendingPatchRef.current = { ...pendingPatchRef.current, ...patch };
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushSave();
      }, 400);
    },
    [flushSave],
  );

  const retrySave = useCallback(async () => {
    if (retryingSave) return;
    setRetryingSave(true);
    try {
      const targetAccountId = loadedAccountIdRef.current;
      const targetBookId = bookRef.current?.id;
      if (pendingHighlightOpsRef.current.length > 0) {
        flushPendingHighlights();
      } else if (highlightSaveErrorRef.current && targetAccountId && targetBookId) {
        const status = loadHighlightsWithStatus(targetAccountId, targetBookId);
        if (!status.corrupted && !status.errorCode) {
          highlightSaveErrorRef.current = null;
          setHighlightSaveError(null);
          const currentSession = highlightSessionRef.current;
          if (currentSession && currentSession.bookId === targetBookId) {
            const persistedIds = new Set(status.highlights.map((mark) => mark.id));
            const synced: HighlightSession = {
              bookId: targetBookId,
              marks: status.highlights,
              undoIds: currentSession.undoIds.filter((id) => persistedIds.has(id)),
            };
            highlightSessionRef.current = synced;
            setHighlightSession(synced);
          }
        } else if (status.error) {
          highlightSaveErrorRef.current = status.error;
          setHighlightSaveError(status.error);
        }
      }
      if (Object.keys(pendingPatchRef.current).length > 0) {
        await flushSave();
      } else if (metadataSaveErrorRef.current) {
        metadataSaveErrorRef.current = null;
        setMetadataSaveError(null);
      }
    } finally {
      setRetryingSave(false);
    }
  }, [flushPendingHighlights, flushSave, retryingSave]);

  useEffect(() => {
    let cancelled = false;
    const generation = loadGenerationRef.current + 1;
    loadGenerationRef.current = generation;
    setLoadGeneration(generation);
    outlineTokenRef.current.cancelled = true;
    cancelPageRestore();
    clearPageLock();
    setLoadingBook(true);
    setBook(null);
    setLoadedOwnerId(null);
    setFile(null);
    setError(null);
    metadataSaveErrorRef.current = null;
    setMetadataSaveError(null);
    highlightSaveErrorRef.current = null;
    setHighlightSaveError(null);
    pendingHighlightOpsRef.current = [];
    setPdfDocument(null);
    setNumPages(0);
    setPageNumber(1);
    setPageDraft("1");
    setBookmarks([]);
    setNotes("");
    setHighlightMode(false);
    const emptySession = { bookId, marks: [], undoIds: [] };
    highlightSessionRef.current = emptySession;
    setHighlightSession(emptySession);
    dragRef.current = null;
    setDragDraft(null);
    setOutline([]);
    setOutlineLoading(false);
    setSearchInput("");
    setSearchQuery("");
    setSearchResults([]);
    setSearchDone(false);
    setSidebarTab("pages");
    pageRefs.current.clear();
    bookRef.current = null;
    loadedAccountIdRef.current = null;
    pendingPatchRef.current = {};
    lastObservedPageRef.current = 1;
    requestedPageRef.current = null;
    scrollReadyRef.current = false;
    setScrollReady(false);

    if (authLoading) {
      return () => {
        cancelled = true;
        loadGenerationRef.current += 1;
        outlineTokenRef.current.cancelled = true;
        cancelPageRestore();
        clearPageLock();
      };
    }

    if (!accountId) {
      setError("Inicia sesión para abrir este PDF local.");
      setLoadingBook(false);
      return () => {
        cancelled = true;
        loadGenerationRef.current += 1;
        outlineTokenRef.current.cancelled = true;
        cancelPageRestore();
        clearPageLock();
      };
    }

    async function load() {
      try {
        const metadata = await getBook(accountId, bookId);
        if (cancelled || activeAccountIdRef.current !== accountId) return;
        if (!metadata) {
          setLoadedOwnerId(accountId);
          setError("Este PDF no está guardado en este dispositivo.");
          return;
        }
        const blob = await getBookFile(accountId, bookId);
        if (cancelled || activeAccountIdRef.current !== accountId) return;
        const loadedHighlights = loadHighlightsWithStatus(accountId, bookId);
        const session = { bookId, marks: loadedHighlights.highlights, undoIds: [] };
        highlightSessionRef.current = session;
        setHighlightSession(session);
        if (loadedHighlights.corrupted) {
          const message =
            loadedHighlights.error ??
            "Los subrayados guardados en este dispositivo están dañados. No se sobrescribieron para evitar perder los de otros libros.";
          highlightSaveErrorRef.current = message;
          setHighlightSaveError(message);
        }
        loadedAccountIdRef.current = accountId;
        bookRef.current = metadata;
        setLoadedOwnerId(accountId);
        setBook(metadata);
        setBookmarks(metadata.bookmarks ?? []);
        setNotes(metadata.notes ?? "");
        setZoom(metadata.zoom >= 50 && metadata.zoom <= 200 ? metadata.zoom : 100);
        const requested = Number(new URL(location.href).searchParams.get("page"));
        const initial = clamp(Number.isSafeInteger(requested)&&requested>0?requested:metadata.lastPage, metadata.pages);
        initialPageRef.current = initial;
        lastObservedPageRef.current = initial;
        setReaderPage(initial);
        setPageDraft(String(initial));
        if (!blob) {
          setError("El archivo PDF no está disponible en este dispositivo.");
          return;
        }
        setFile(blob);
      } catch (caught) {
        if (!cancelled && activeAccountIdRef.current === accountId) {
          setLoadedOwnerId(accountId);
          setError(
            caught instanceof Error
              ? caught.message
              : "No se pudo abrir el PDF local.",
          );
        }
      } finally {
        if (!cancelled && activeAccountIdRef.current === accountId) {
          setLoadingBook(false);
        }
      }
    }

    void load();
    return () => {
      cancelled = true;
      loadGenerationRef.current += 1;
      searchTokenRef.current.cancelled = true;
      outlineTokenRef.current.cancelled = true;
      cancelPageRestore();
      clearPageLock();
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (bookRef.current && loadedAccountIdRef.current) {
        if (pendingHighlightOpsRef.current.length > 0) {
          flushPendingHighlights();
        }
        const current = clamp(currentPageRef.current, bookRef.current.pages);
        if (
          current !== bookRef.current.lastPage ||
          Object.keys(pendingPatchRef.current).length > 0
        ) {
          pendingPatchRef.current = {
            ...pendingPatchRef.current,
            lastPage: current,
          };
          void flushSave();
        }
      }
    };
  }, [
    accountId,
    authLoading,
    bookId,
    cancelPageRestore,
    clearPageLock,
    flushPendingHighlights,
    flushSave,
    setReaderPage,
  ]);

  const saveCurrentPage = useCallback(() => {
    if (!bookRef.current || !loadedAccountIdRef.current) return;
    if (pendingHighlightOpsRef.current.length > 0) {
      flushPendingHighlights();
    }
    const current = clamp(currentPageRef.current, bookRef.current.pages);
    if (
      current !== bookRef.current.lastPage ||
      Object.keys(pendingPatchRef.current).length > 0
    ) {
      pendingPatchRef.current = {
        ...pendingPatchRef.current,
        lastPage: current,
      };
      void flushSave();
    }
  }, [flushPendingHighlights, flushSave]);

  useEffect(() => {
    closingRef.current = false;
    return () => {
      closingRef.current = true;
      outlineTokenRef.current.cancelled = true;
      cancelPageRestore();
      clearPageLock();
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      saveCurrentPage();
    };
  }, [cancelPageRestore, clearPageLock, saveCurrentPage]);

  // AUD-07-03: vuelca cambios pendientes al ocultar, recargar o cerrar la pestaña/ventana.
  useEffect(() => {
    const flushPendingOnExit = () => {
      if (!loadedAccountIdRef.current || !bookRef.current) return;
      if (pendingHighlightOpsRef.current.length > 0) {
        flushPendingHighlights();
      }
      if (Object.keys(pendingPatchRef.current).length > 0) {
        void flushSave();
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        flushPendingOnExit();
      }
    };

    const onPageHide = () => {
      flushPendingOnExit();
    };

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const hadFailedMetadataSave =
        metadataSaveErrorRef.current !== null &&
        Object.keys(pendingPatchRef.current).length > 0;
      flushPendingOnExit();
      const hasFailedHighlightSave = pendingHighlightOpsRef.current.length > 0;
      if (hadFailedMetadataSave || hasFailedHighlightSave) {
        event.preventDefault();
        event.returnValue = "";
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [flushPendingHighlights, flushSave]);

  useEffect(() => {
    return registerDesktopRestartGuard("pdf-reader", async () => {
      if (!loadedAccountIdRef.current || !bookRef.current) return null;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (pendingHighlightOpsRef.current.length > 0) {
        flushPendingHighlights();
      }
      const current = clamp(currentPageRef.current, bookRef.current.pages);
      if (
        current !== bookRef.current.lastPage ||
        Object.keys(pendingPatchRef.current).length > 0
      ) {
        pendingPatchRef.current = {
          ...pendingPatchRef.current,
          lastPage: current,
        };
      }
      const savedOk = await flushSave();
      if (
        !savedOk ||
        pendingHighlightOpsRef.current.length > 0 ||
        Object.keys(pendingPatchRef.current).length > 0 ||
        highlightSaveErrorRef.current !== null ||
        metadataSaveErrorRef.current !== null
      ) {
        return {
          source: "pdf",
          message:
            "Lector PDF: no se pudieron guardar tus últimas notas, subrayados o página en este dispositivo. Revisa el aviso del lector o exporta una copia en Ajustes antes de actualizar.",
        };
      }
      return null;
    });
  }, [flushPendingHighlights, flushSave]);

  // AUD-07-04: sincroniza subrayados (storage) y metadatos no sucios (BroadcastChannel)
  // entre pestañas abiertas del mismo PDF manteniendo el aislamiento por cuenta.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea && event.storageArea !== window.localStorage) return;
      const targetAccountId = loadedAccountIdRef.current;
      if (!targetAccountId || activeAccountIdRef.current !== targetAccountId) return;
      if (bookRef.current?.id !== bookId) return;
      const expectedKey = readerHighlightsStorageKey(targetAccountId);
      if (event.key !== null && event.key !== expectedKey) return;

      const loaded = loadHighlightsWithStatus(targetAccountId, bookId);
      if (loaded.corrupted) {
        const message =
          loaded.error ??
          "Los subrayados guardados en este dispositivo están dañados. No se sobrescribieron para evitar perder los de otros libros.";
        highlightSaveErrorRef.current = message;
        setHighlightSaveError(message);
        return;
      }
      if (loaded.errorCode === "unavailable") return;

      const currentSession = highlightSessionRef.current;
      if (!currentSession || currentSession.bookId !== bookId) return;
      const reconciledMarks = applyPendingHighlightOps(
        loaded.highlights,
        pendingHighlightOpsRef.current,
      );
      const reconciledIds = new Set(reconciledMarks.map((mark) => mark.id));
      const nextSession: HighlightSession = {
        bookId,
        marks: reconciledMarks,
        undoIds: currentSession.undoIds.filter((id) => reconciledIds.has(id)),
      };
      highlightSessionRef.current = nextSession;
      setHighlightSession(nextSession);
      if (pendingHighlightOpsRef.current.length === 0) {
        highlightSaveErrorRef.current = null;
        setHighlightSaveError(null);
      }
    };

    window.addEventListener("storage", onStorage);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(BOOK_SYNC_CHANNEL);
        syncChannelRef.current = channel;
        channel.onmessage = (event: MessageEvent<BookSyncMessage>) => {
          const payload = event.data;
          if (!payload || typeof payload !== "object") return;
          const targetAccountId = loadedAccountIdRef.current;
          if (
            !targetAccountId ||
            activeAccountIdRef.current !== targetAccountId ||
            payload.accountId !== targetAccountId ||
            payload.bookId !== bookId ||
            bookRef.current?.id !== bookId
          ) {
            return;
          }
          const fields = Array.isArray(payload.fields) ? payload.fields : [];
          if (!fields.includes("bookmarks") && !fields.includes("notes")) return;
          void getBook(targetAccountId, bookId)
            .then((fresh) => {
              if (
                !fresh ||
                loadedAccountIdRef.current !== targetAccountId ||
                activeAccountIdRef.current !== targetAccountId ||
                bookRef.current?.id !== bookId
              ) {
                return;
              }
              const patch: Partial<LocalBook> = {};
              if (
                fields.includes("bookmarks") &&
                pendingPatchRef.current.bookmarks === undefined
              ) {
                patch.bookmarks = fresh.bookmarks ?? [];
                setBookmarks(fresh.bookmarks ?? []);
              }
              if (
                fields.includes("notes") &&
                pendingPatchRef.current.notes === undefined &&
                document.activeElement?.getAttribute("aria-label") !==
                  "Notas del libro"
              ) {
                patch.notes = fresh.notes ?? "";
                setNotes(fresh.notes ?? "");
              }
              if (Object.keys(patch).length > 0 && bookRef.current) {
                bookRef.current = { ...bookRef.current, ...patch };
                setBook((current) => (current ? { ...current, ...patch } : current));
              }
            })
            .catch(() => undefined);
        };
      } catch {
        channel = null;
      }
    }

    return () => {
      window.removeEventListener("storage", onStorage);
      if (channel) {
        if (syncChannelRef.current === channel) {
          syncChannelRef.current = null;
        }
        channel.close();
      }
    };
  }, [bookId]);

  const attachContent = useCallback((element: HTMLDivElement | null) => {
    setContentElement(element);
  }, []);

  const capturePageAnchor = useCallback(() => {
    if (!scrollReadyRef.current) return;
    const page = lastObservedPageRef.current;
    const element = pageRefs.current.get(page);
    if (!element) return;
    zoomAnchorRef.current = {
      page,
      top: element.getBoundingClientRect().top,
    };
    // Mientras el PDF se reflowea, los eventos de scroll no deben cambiar la
    // página activa: el zoom no es una intención de pasar de página.
    pageLockRef.current = true;
    if (pageLockTimerRef.current) window.clearTimeout(pageLockTimerRef.current);
    pageLockTimerRef.current = window.setTimeout(() => {
      pageLockRef.current = false;
      zoomAnchorRef.current = null;
      pageLockTimerRef.current = null;
    }, 500);
  }, []);

  useEffect(() => {
    let previousWidth = 0;
    let previousHeight = 0;
    let previousViewportWidth = 0;
    const update = () => {
      const width = contentElement?.clientWidth ?? window.innerWidth;
      const height = window.innerHeight;
      const viewportWidth = window.innerWidth;
      if (width === previousWidth && height === previousHeight && viewportWidth === previousViewportWidth) return;
      previousWidth = width;
      previousHeight = height;
      previousViewportWidth = viewportWidth;
      capturePageAnchor();
      setContentSize({ width, height, viewportWidth });
    };
    update();
    const observer = new ResizeObserver(update);
    if (contentElement) observer.observe(contentElement);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [capturePageAnchor, contentElement]);

  useEffect(() => {
    return () => {
      searchTokenRef.current.cancelled = true;
      if (pageLockTimerRef.current) {
        window.clearTimeout(pageLockTimerRef.current);
        pageLockTimerRef.current = null;
      }
    };
  }, []);

  const totalPages = numPages || book?.pages || 1;
  const availableWidth = Math.max(
    260,
    contentSize.width - (contentSize.width < 780 ? 24 : 48),
  );
  const availableHeight = Math.max(
    360,
    contentSize.height - (contentSize.width < 780 ? 250 : 150),
  );
  const pageWidth =
    fitMode === "height"
      ? undefined
      : fitMode === "width"
        ? availableWidth
        : Math.max(260, Math.min(contentSize.viewportWidth >= 2200 ? 1080 : 900, availableWidth) * (zoom / 100));
  const pageHeight = fitMode === "height" ? availableHeight : undefined;
  const placeholderHeight = pageHeight ?? Math.round((pageWidth ?? availableWidth) * PAGE_ASPECT);

  const highlightsByPage = useMemo(() => {
    const map = new Map<number, ReaderHighlight[]>();
    if (highlightSession?.bookId !== bookId) return map;
    for (const mark of highlightSession.marks) {
      const list = map.get(mark.page);
      if (list) list.push(mark);
      else map.set(mark.page, [mark]);
    }
    return map;
  }, [bookId, highlightSession]);

  // Publica el alto real de la barra para que los saltos de página dejen la
  // primera línea justo debajo y no escondida detrás del cristal.
  useLayoutEffect(() => {
    const reader = readerRef.current;
    const header = headerRef.current;
    if (!reader || !header) return;
    const apply = () => {
      reader.style.setProperty(
        "--reader-header-h",
        `${Math.round(header.getBoundingClientRect().height)}px`,
      );
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(header);
    return () => observer.disconnect();
    // El lector solo monta la barra cuando el libro y el archivo están listos:
    // sin estas dependencias el efecto se quedaba con las referencias vacías.
  }, [book?.id, file]);

  const addHighlight = useCallback(
    (page: number, rects: ReaderHighlightRect[]) => {
      const targetAccountId = loadedAccountIdRef.current;
      if (!targetAccountId || activeAccountIdRef.current !== targetAccountId) return;
      const session = highlightSessionRef.current;
      if (!session || session.bookId !== bookId) return;
      const mark: ReaderHighlight = {
        id:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `hl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        page,
        rects,
        createdAt: Date.now(),
      };
      const optimistic: HighlightSession = {
        bookId,
        marks: [...session.marks, mark],
        undoIds: [...session.undoIds, mark.id],
      };
      highlightSessionRef.current = optimistic;
      setHighlightSession(optimistic);
      pendingHighlightOpsRef.current = [
        ...pendingHighlightOpsRef.current,
        { type: "add", mark },
      ];
      flushPendingHighlights();
    },
    [bookId, flushPendingHighlights],
  );

  const undoHighlight = useCallback(() => {
    const targetAccountId = loadedAccountIdRef.current;
    if (!targetAccountId || activeAccountIdRef.current !== targetAccountId) return false;
    const session = highlightSessionRef.current;
    if (!session || session.bookId !== bookId) return false;
    const id = session.undoIds.at(-1);
    if (id === undefined) return false;

    const optimistic: HighlightSession = {
      bookId,
      marks: session.marks.filter((mark) => mark.id !== id),
      undoIds: session.undoIds.slice(0, -1),
    };
    highlightSessionRef.current = optimistic;
    setHighlightSession(optimistic);

    const unsavedAddIndex = pendingHighlightOpsRef.current.findIndex(
      (op) => op.type === "add" && op.mark.id === id,
    );
    if (unsavedAddIndex >= 0) {
      pendingHighlightOpsRef.current = pendingHighlightOpsRef.current.filter(
        (_, index) => index !== unsavedAddIndex,
      );
      if (pendingHighlightOpsRef.current.length === 0) {
        const status = loadHighlightsWithStatus(targetAccountId, bookId);
        if (!status.corrupted && !status.errorCode) {
          highlightSaveErrorRef.current = null;
          setHighlightSaveError(null);
        }
      } else {
        flushPendingHighlights();
      }
      return true;
    }

    pendingHighlightOpsRef.current = [
      ...pendingHighlightOpsRef.current,
      { type: "remove", id },
    ];
    flushPendingHighlights();
    return true;
  }, [bookId, flushPendingHighlights]);

  useEffect(() => {
    const onUndoKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey) ||
        event.altKey || event.shiftKey || event.key.toLowerCase() !== "z") return;
      if (!readerRef.current) return;
      if (event.composedPath().some((target) => target instanceof HTMLElement &&
        (target.isContentEditable || target.matches('input, textarea, select, [role="textbox"], [role="searchbox"]')))) return;
      if (undoHighlight()) event.preventDefault();
    };
    window.addEventListener("keydown", onUndoKey);
    return () => window.removeEventListener("keydown", onUndoKey);
  }, [undoHighlight]);

  const captureHighlight = useCallback((selection: Selection, expectedPage: number) => {
    if (!selection.toString().trim()) return;
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const element = node instanceof Element ? node : node.parentElement;
    const textLayer = element?.closest(".textLayer");
    const shell = textLayer?.closest<HTMLElement>(".pdf-page-shell");
    const pageBox = shell?.querySelector<HTMLElement>(".react-pdf__Page");
    if (!shell || !pageBox) return;
    const page = Number(shell.dataset.page);
    if (page !== expectedPage) return;
    const box = pageBox.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) return;

    // Rectángulos normalizados respecto a la página: se dibujan igual con
    // cualquier zoom, ancho o densidad de pantalla.
    const rects = Array.from(range.getClientRects())
      .filter((rect) => rect.width > 1 && rect.height > 1)
      .map((rect) => ({
        x: (rect.left - box.left) / box.width,
        y: (rect.top - box.top) / box.height,
        w: rect.width / box.width,
        h: rect.height / box.height,
      }))
      .filter(
        (rect) =>
          rect.x >= -0.02 &&
          rect.y >= -0.02 &&
          rect.x + rect.w <= 1.02 &&
          rect.y + rect.h <= 1.02,
      );
    if (rects.length === 0) return;

    addHighlight(page, rects);
    selection.removeAllRanges();
  }, [addHighlight]);

  // Subrayado por zona: los PDFs escaneados no tienen capa de texto, así que
  // en modo subrayar también se puede arrastrar un rectángulo sobre la imagen.
  const beginRegionHighlight = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!highlightMode || event.button !== 0 || !event.isPrimary) return;
      const target = event.target as HTMLElement | null;
      const shell = target?.closest<HTMLElement>(".pdf-page-shell");
      const pageBox = shell?.querySelector<HTMLElement>(".react-pdf__Page");
      if (!shell || !pageBox) return;
      const page = Number(shell.dataset.page);
      if (!Number.isFinite(page) || page < 1) return;
      dragRef.current = {
        pointerId: event.pointerId,
        page,
        pageBox: pageBox.getBoundingClientRect(),
        startX: event.clientX,
        startY: event.clientY,
      };
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Sin captura el arrastre sigue funcionando dentro de la página.
      }
    },
    [highlightMode],
  );

  const updateRegionHighlight = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const rect = getRegionRect(drag, event.clientX, event.clientY);
      if (rect) setDragDraft({ page: drag.page, rect });
    },
    [],
  );

  const cancelRegionHighlight = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragDraft(null);
    const selection = window.getSelection();
    if (selection?.anchorNode && event.currentTarget.contains(selection.anchorNode)) selection.removeAllRanges();
  }, []);

  const finishRegionHighlight = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDragDraft(null);
    if (!highlightMode) return;

    // Si el PDF sí tiene texto y hay selección, manda el subrayado de texto.
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.rangeCount > 0) {
      captureHighlight(selection, drag.page);
      return;
    }

    // Un clic suelto o un temblor del ratón no crean una marca.
    const rect = getRegionRect(drag, event.clientX, event.clientY);
    if (rect && rect.w >= 0.01 && rect.h >= 0.006) addHighlight(drag.page, [rect]);
  }, [addHighlight, captureHighlight, highlightMode]);

  const customTextRenderer = useCallback(
    (textItem: { str: string }) => highlightText(textItem.str, searchQuery),
    [searchQuery],
  );

  const registerPage = useCallback(
    (page: number, element: HTMLDivElement | null) => {
      if (element) pageRefs.current.set(page, element);
      else pageRefs.current.delete(page);
    },
    [],
  );

  useEffect(() => {
    setPageDraft(String(pageNumber));
  }, [pageNumber]);

  const handleActivePage = useCallback(
    (page: number) => {
      if (closingRef.current || pageLockRef.current) return;
      if (page === lastObservedPageRef.current) return;
      lastObservedPageRef.current = page;
      setReaderPage(page);
      persist({ lastPage: page });
    },
    [persist, setReaderPage],
  );

  useEffect(() => {
    if (!numPages) return;
    let frame = 0;

    const updateActivePage = () => {
      frame = 0;
      if (!scrollReadyRef.current || pageLockRef.current || closingRef.current) return;
      let active = 1;
      let previousTop = -Infinity;
      // El salto deja 14 px bajo la barra. En horizontal o con varias filas
      // el 35 % de la ventana puede quedar incluso dentro de la propia barra.
      const headerBottom = headerRef.current?.getBoundingClientRect().bottom ?? 0;
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1;
      // Si dos hojas caben enteras al final, el mismo desplazamiento puede
      // corresponder a las dos. Respetar la elegida hasta salir del extremo.
      if (atEnd && requestedPageRef.current !== null) {
        const target = pageRefs.current.get(requestedPageRef.current)?.getBoundingClientRect();
        if (target && target.height > 0 && target.top >= headerBottom - 1 &&
          target.bottom <= window.innerHeight + 1) return;
      }
      requestedPageRef.current = null;
      // Al agotar el recorrido, la última hoja puede quedar por debajo de la línea.
      const readingLine = atEnd && window.scrollY > 0
        ? window.innerHeight
        : Math.max(window.innerHeight * 0.35, headerBottom + 16);
      for (let page = 1; page <= numPages; page += 1) {
        const element = pageRefs.current.get(page);
        // Si el layout aún no está completo o las páginas se solapan durante
        // una transición, no interpretes el final del documento como leído.
        if (!element) return;
        const top = element.getBoundingClientRect().top;
        if (!Number.isFinite(top)) return;
        if (page > 1 && top <= previousTop) return;
        previousTop = top;
        if (top <= readingLine) active = page;
        else break;
      }
      handleActivePage(active);
    };

    const onScroll = () => {
      if (!scrollReadyRef.current || pageLockRef.current || closingRef.current || frame) return;
      frame = window.requestAnimationFrame(updateActivePage);
    };

    const readyTimer = window.setTimeout(() => {
      scrollReadyRef.current = true;
      setScrollReady(true);
      updateActivePage();
    }, 500);

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(readyTimer);
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, [handleActivePage, numPages]);

  const goToPage = useCallback(
    (value: number, behavior: ScrollBehavior = "auto") => {
      // Un salto explícito tiene prioridad sobre la restauración al abrir el PDF.
      cancelPageRestore();
      const next = clamp(value, totalPages);
      zoomAnchorRef.current = null;
      requestedPageRef.current = next;
      lastObservedPageRef.current = next;
      setReaderPage(next);
      persist({ lastPage: next });
      const element = pageRefs.current.get(next);
      if (element) {
        element.scrollIntoView({ behavior, block: "start" });
      }
    },
    [cancelPageRestore, persist, setReaderPage, totalPages],
  );

  const handleLoadSuccess = useCallback(
    (pdf: PDFDocumentProxy) => {
      const targetAccountId = loadedOwnerId;
      const isCurrentLoad = () =>
        loadGenerationRef.current === loadGeneration &&
        targetAccountId !== null &&
        loadedAccountIdRef.current === targetAccountId &&
        activeAccountIdRef.current === targetAccountId &&
        bookRef.current?.id === bookId;

      if (!isCurrentLoad()) return;

      setPdfDocument(pdf);
      setNumPages(pdf.numPages);
      setError(null);
      // Apertura correcta: se registra aunque no se cambie de página y se
      // serializa con el guardado de lectura.
      if (bookRef.current && targetAccountId) {
        saveQueueRef.current = saveQueueRef.current.then(() => {
          if (activeAccountIdRef.current !== targetAccountId) return;
          return markBookOpened(targetAccountId, bookId, {
            isCurrentAccount: () => activeAccountIdRef.current === targetAccountId,
          }).catch(() => undefined);
        });
      }
      const initial = clamp(currentPageRef.current, pdf.numPages);
      requestedPageRef.current = initial;
      lastObservedPageRef.current = initial;
      setReaderPage(initial);
      setPageDraft(String(initial));

      outlineTokenRef.current.cancelled = true;
      const outlineToken = { cancelled: false };
      outlineTokenRef.current = outlineToken;
      const isOutlineCancelled = () => outlineToken.cancelled || !isCurrentLoad();
      setOutlineLoading(true);
      void buildOutline(pdf, isOutlineCancelled)
        .then((nodes) => {
          if (!isOutlineCancelled()) setOutline(nodes);
        })
        .catch(() => {
          if (!isOutlineCancelled()) setOutline([]);
        })
        .finally(() => {
          if (!isOutlineCancelled()) setOutlineLoading(false);
        });

      cancelPageRestore();
      pageRestoreTimerRef.current = window.setTimeout(() => {
        pageRestoreTimerRef.current = null;
        if (!isCurrentLoad()) return;
        pageRefs.current
          .get(initial)
          ?.scrollIntoView({ behavior: "auto", block: "start" });
      }, 250);
    },
    [bookId, cancelPageRestore, loadGeneration, loadedOwnerId, setReaderPage],
  );

  const handleDocumentError = useCallback(
    (reason: unknown) => {
      const targetAccountId = loadedOwnerId;
      if (
        loadGenerationRef.current !== loadGeneration ||
        targetAccountId === null ||
        loadedAccountIdRef.current !== targetAccountId ||
        activeAccountIdRef.current !== targetAccountId ||
        bookRef.current?.id !== bookId
      ) {
        return;
      }
      outlineTokenRef.current.cancelled = true;
      cancelPageRestore();
      clearPageLock();
      setPdfDocument(null);
      setNumPages(0);
      setOutline([]);
      setOutlineLoading(false);
      setError(
        reason instanceof Error
          ? reason.message
          : "No se pudo procesar el PDF.",
      );
    },
    [bookId, cancelPageRestore, clearPageLock, loadGeneration, loadedOwnerId],
  );

  const toggleBookmark = useCallback(() => {
    if (!bookRef.current) return;
    const current = pageNumber;
    const next = bookmarks.includes(current)
      ? bookmarks.filter((page) => page !== current)
      : [...bookmarks, current].sort((a, b) => a - b);
    setBookmarks(next);
    persist({ bookmarks: next });
  }, [bookmarks, pageNumber, persist]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current;
    if (!anchor) return;
    const element = pageRefs.current.get(anchor.page);
    if (element) {
      const delta = element.getBoundingClientRect().top - anchor.top;
      if (Math.abs(delta) > 0.5) window.scrollBy(0, delta);
      // La página ancla manda durante el reflow, aunque el navegador haya
      // emitido un scroll intermedio al cambiar el tamaño de las páginas.
      lastObservedPageRef.current = anchor.page;
      setReaderPage(anchor.page);
    }
    if (pageLockTimerRef.current) window.clearTimeout(pageLockTimerRef.current);
    pageLockTimerRef.current = window.setTimeout(() => {
      pageLockRef.current = false;
      zoomAnchorRef.current = null;
      pageLockTimerRef.current = null;
    }, 250);
  }, [contentSize.width, contentSize.height, contentSize.viewportWidth, fitMode, setReaderPage, zoom]);

  const changeZoom = useCallback(
    (delta: number) => {
      capturePageAnchor();
      const next = Math.min(200, Math.max(50, zoomRef.current + delta));
      zoomRef.current = next;
      setFitMode("custom");
      setZoom(next);
      persist({ zoom: next });
    },
    [capturePageAnchor, persist],
  );

  const handleWheel = useCallback(
    (event: WheelEvent) => {
      // En trackpads el gesto de pinza llega como wheel con ctrlKey. Se consume
      // aquí para que no haga scroll ni active el detector de página.
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      if (Math.abs(event.deltaY) < 0.5) return;
      changeZoom(event.deltaY < 0 ? 10 : -10);
    },
    [changeZoom],
  );

  useEffect(() => {
    if (!contentElement) return;
    contentElement.addEventListener("wheel", handleWheel, { passive: false });
    return () => contentElement.removeEventListener("wheel", handleWheel);
  }, [contentElement, handleWheel]);

  const chooseFit = useCallback(
    (mode: FitMode) => {
      capturePageAnchor();
      setFitMode(mode);
    },
    [capturePageAnchor],
  );

  const runSearch = useCallback(
    async (event?: FormEvent) => {
      event?.preventDefault();
      const term = searchInput.trim();
      searchTokenRef.current.cancelled = true;
      const token: SearchToken = { cancelled: false };
      searchTokenRef.current = token;
      setSearchQuery(term);
      setSearchResults([]);
      setSearchDone(false);
      if (!term || !pdfDocument) {
        setSearching(false);
        return;
      }
      setSearching(true);
      setSearchProgress(0);
      try {
        const hits = await searchDocument(pdfDocument, term, token, setSearchProgress);
        if (!token.cancelled) {
          setSearchResults(hits);
          setSearchDone(true);
        }
      } catch {
        if (!token.cancelled) {
          setSearchResults([]);
          setSearchDone(true);
        }
      } finally {
        if (!token.cancelled) setSearching(false);
      }
    },
    [pdfDocument, searchInput],
  );

  const clearSearch = useCallback(() => {
    searchTokenRef.current.cancelled = true;
    setSearchInput("");
    setSearchQuery("");
    setSearchResults([]);
    setSearchDone(false);
    setSearching(false);
    setSearchProgress(0);
  }, []);

  const exportNotes = useCallback(() => {
    if (!book) return;
    const markdown = [
      `# ${book.title}`,
      "",
      `**Autor:** ${book.author}`,
      `**Páginas:** ${book.pages}`,
      `**Página actual:** ${pageNumber}`,
      bookmarks.length > 0
        ? `**Marcapáginas:** ${bookmarks.map((page) => `p. ${page}`).join(", ")}`
        : "",
      "",
      "## Notas",
      "",
      notes.trim() || "_Sin notas todavía._",
      "",
    ]
      .filter((line) => line !== "")
      .join("\n");
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${safeDownloadName(book.title)}-notas.md`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, [book, bookmarks, notes, pageNumber]);

  const closeSidebar = useCallback(() => {
    setSidebarOpen(false);
    sidebarToggleRef.current?.focus({ preventScroll: true });
  }, []);

  const showSidebar = useCallback((tab?: ReaderTab) => {
    if (tab) setSidebarTab(tab);
    setSidebarOpen(true);
    if (tab === "search") {
      if (searchFieldRef.current) searchFieldRef.current.focus({ preventScroll: true });
      else pendingSidebarFocus.current = "search";
    } else if (window.innerWidth < SIDEBAR_DESKTOP_WIDTH) {
      if (sidebarCloseRef.current) sidebarCloseRef.current.focus({ preventScroll: true });
      else pendingSidebarFocus.current = "panel";
    }
  }, []);

  useLayoutEffect(() => {
    if (!sidebarOpen) return;
    const target = pendingSidebarFocus.current === "search" ? searchFieldRef.current
      : pendingSidebarFocus.current === "panel" ? sidebarCloseRef.current : null;
    target?.focus({ preventScroll: true });
    pendingSidebarFocus.current = null;
  }, [sidebarOpen, sidebarTab]);

  useEffect(() => {
    if (!sidebarOpen || sidebarTab !== "pages") return;
    const scroller = sidebarScrollRef.current;
    const active = scroller?.querySelector('[aria-current="page"]');
    if (!scroller || !active) return;
    const bounds = scroller.getBoundingClientRect();
    const thumbnail = active.getBoundingClientRect();
    if (thumbnail.top < bounds.top || thumbnail.bottom > bounds.bottom) {
      scroller.scrollTop += thumbnail.top - bounds.top - (bounds.height - thumbnail.height) / 2;
    }
  }, [pageNumber, pdfDocument, sidebarOpen, sidebarTab]);

  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") return;
      const reader = readerRef.current;
      if (!reader) return;
      event.preventDefault();
      showSidebar("search");
    };
    window.addEventListener("keydown", openSearch);
    return () => window.removeEventListener("keydown", openSearch);
  }, [showSidebar]);

  const goFromSidebar = useCallback((page: number) => {
    goToPage(page);
    if (window.innerWidth < SIDEBAR_DESKTOP_WIDTH) closeSidebar();
  }, [closeSidebar, goToPage]);

  function updateToolbar(options: ReaderToolbarOptions) {
    setToolbar(options);
    try {
      localStorage.setItem(READER_TOOLBAR_KEY, JSON.stringify(options));
    } catch {
      // La personalización sigue disponible en memoria.
    }
  }

  function moveTool(index: number, offset: number) {
    const order = [...toolbar.order];
    const target = index + offset;
    [order[index], order[target]] = [order[target], order[index]];
    updateToolbar({ ...toolbar, order });
    window.requestAnimationFrame(() => {
      const row = toolbarMenuRef.current?.querySelector(`[data-tool-option="${order[target]}"]`);
      const direction = offset < 0 ? "up" : "down";
      const button = row?.querySelector<HTMLButtonElement>(`[data-move="${direction}"]:not(:disabled)`);
      (button ?? row?.querySelector("input"))?.focus({ preventScroll: true });
    });
  }

  const [split,setSplit]=useState(false);
  const [side,setSide]=useState(false);
  const [width,setWidth]=useState(43);
  const query=useSearchParams();
  const linked=query.get("notebook");
  const pair="pair:"+bookId;
  useSaveStatus("PDF",book ? (metadataSaveError||highlightSaveError?"Error de guardado":retryingSave?"Guardando":"En este dispositivo"):"", retrySave);
  useEffect(()=>{
    if(!accountId || !split || !linked)return;
    const views=preferences(accountId).views||{};
    try{updatePreferences(accountId,{views:{...views,[pair]:{linked,side,width}}})}catch{}
  },[pair,accountId,linked,split,side,width]);
  function toggleStudy(){
    if(!accountId)return;
    const url=new URL(location.href);
    if(!split){
      const last=preferences(accountId).views?.[pair] as {linked:string;side:boolean;width:number}|undefined;
      if(last){url.searchParams.set("notebook",last.linked);setSide(last.side);setWidth(last.width)}
      setSidebarOpen(false);
    }else url.searchParams.delete("notebook");
    window.history.replaceState(null,"",url);
    setSplit(!split);
  }
  const isAccountPending = Boolean(accountId) && loadedOwnerId !== accountId;

  if (authLoading || loadingBook || isAccountPending) {
    return (
      <ReaderState>
        <Loader2 className="mx-auto h-8 w-8 animate-spin text-[color:var(--reader-secondary)]" />
        <p className="mt-3 text-sm text-[color:var(--reader-secondary)]">Abriendo tu PDF local…</p>
      </ReaderState>
    );
  }

  if (!accountId || loadedOwnerId !== accountId || error || !book) {
    return (
      <ReaderState error>
        <AlertCircle className="mx-auto h-9 w-9 text-rose-300" />
        <h1 className="mt-3 text-lg font-semibold text-[color:var(--reader-ink)]">
          No se pudo abrir el PDF
        </h1>
        <p className="mt-2 text-sm leading-6 text-[color:var(--reader-secondary)]">
          {error ?? "El libro no está disponible en este dispositivo."}
        </p>
        <Link
          href="/library"
          className="mt-5 inline-flex h-10 items-center gap-2 rounded-lg bg-[var(--reader-selection)] px-4 text-xs font-semibold text-[color:var(--reader-selection-ink)] transition-colors"
        >
          <ArrowLeft className="h-4 w-4" /> Volver a la biblioteca
        </Link>
      </ReaderState>
    );
  }

  const progress = progressPercent({
    lastPage: pageNumber,
    pages: totalPages,
  });
  const isBookmarked = bookmarks.includes(pageNumber);
  const compactToolbar = contentSize.viewportWidth < 768;
  const narrowToolbar = contentSize.viewportWidth < 376;
  const sidebarTabs: Array<{
    id: ReaderTab;
    label: string;
    icon: typeof ListTree;
  }> = [
    { id: "outline", label: "Índice", icon: ListTree },
    { id: "pages", label: "Miniaturas", icon: LayoutGrid },
    { id: "bookmarks", label: "Marcas", icon: Bookmark },
    { id: "notes", label: "Notas", icon: NotebookPen },
    { id: "search", label: "Buscar", icon: Search },
  ];

  const actions: Record<ReaderTool, {
    run: () => void; pressed?: boolean; disabled?: boolean; label?: string; title?: string; shortcuts?: string;
  }> = {
    select: { run: () => setHighlightMode(false), pressed: !highlightMode },
    highlight: { run: () => setHighlightMode(true), pressed: highlightMode,
      title: "Selecciona texto o arrastra sobre la página para subrayar" },
    undo: {
      run: undoHighlight,
      disabled: highlightSession?.bookId !== bookId || highlightSession.undoIds.length === 0,
      shortcuts: "Control+Z Meta+Z",
    },
    bookmark: { run: toggleBookmark, pressed: isBookmarked,
      label: isBookmarked ? "Quitar marcapáginas" : "Guardar marcapáginas" },
    notes: { run: () => showSidebar("notes"), pressed: sidebarOpen && sidebarTab === "notes" },
    width: { run: () => chooseFit("width"), pressed: fitMode === "width" },
    height: { run: () => chooseFit("height"), pressed: fitMode === "height" },
  };
  const submitPageDraft = () => {
    const next = Number(pageDraft);
    if (pageDraft.trim() && Number.isFinite(next) && next !== pageNumber) goToPage(next);
    else setPageDraft(String(pageNumber));
  };
  const searchButton = (
    <button type="button" className="pdf-reader-button pdf-reader-search"
      aria-label="Buscar en el documento" aria-keyshortcuts="Control+F Meta+F" title="Buscar en el documento"
      aria-pressed={sidebarOpen && sidebarTab === "search"}
      onClick={() => showSidebar("search")}>
      <Search aria-hidden />
      <span>Buscar</span>
    </button>
  );
  const pageNavigation = (
    <form className="pdf-reader-group pdf-reader-pagination" aria-label="Navegación por páginas"
      onSubmit={(event) => {
        event.preventDefault();
        submitPageDraft();
      }}>
      <button type="button" className="pdf-reader-button" data-touch-compact aria-label="Página anterior" title="Página anterior"
        disabled={pageNumber <= 1} onClick={() => goToPage(pageNumber - 1)}>
        <ChevronLeft aria-hidden />
      </button>
      <input type="number" min={1} max={totalPages} value={pageDraft}
        onChange={(event) => setPageDraft(event.target.value)} onBlur={submitPageDraft}
        aria-label="Ir a la página" />
      <span>/ {totalPages}</span>
      <button type="button" className="pdf-reader-button" data-touch-compact aria-label="Página siguiente" title="Página siguiente"
        disabled={pageNumber >= totalPages} onClick={() => goToPage(pageNumber + 1)}>
        <ChevronRight aria-hidden />
      </button>
    </form>
  );

  return (
    <>
    <div ref={readerRef} style={{"--study-width":width+"%"} as React.CSSProperties} className={"pdf-reader"+(split?" study-split":"")+(side?" study-reversed":"")} onPointerDownCapture={(event) => {
      const settings = toolbarMenuRef.current;
      if (settings?.open && event.target instanceof Node && !settings.contains(event.target)) {
        settings.open = false;
      }
    }} onKeyDown={(event) => {
      if (event.key !== "Escape") return;
      const settings = toolbarMenuRef.current;
      if (settings?.open) {
        settings.open = false;
        settings.querySelector("summary")?.focus({ preventScroll: true });
        event.stopPropagation();
      } else if (sidebarOpen && (window.innerWidth < SIDEBAR_DESKTOP_WIDTH ||
        (event.target instanceof Element && event.target.closest("#pdf-reader-sidebar")))) {
        closeSidebar();
        event.stopPropagation();
      }
    }}>
      <header ref={headerRef} className="pdf-reader-header">
        <div className="pdf-reader-top">
          <Link
            href="/library"
            onClick={saveCurrentPage}
            className="pdf-reader-button pdf-reader-back"
            aria-label="Volver a la biblioteca"
            title="Volver a la biblioteca"
          >
            <ArrowLeft aria-hidden />
            <span>Biblioteca</span>
          </Link>
          <div className="pdf-reader-title app-drag">
            <h1 title={book.title}>{book.title}</h1>
            {book.author && book.author !== "Autor desconocido" && <span>{book.author}</span>}
          </div>
          {narrowToolbar && searchButton}
          <ThemeCycleButton className="pdf-reader-button" />
          <button type="button" className="pdf-reader-button" aria-label="Creación rápida" title="Crear" onClick={() => openSection("Crear")}><QuickCreate aria-hidden /></button>
          <button type="button" className="pdf-reader-button" aria-label="Estudiar con cuaderno" title="Estudiar con cuaderno" aria-pressed={split} onClick={toggleStudy}><Columns2 aria-hidden/></button>
          <div className="pdf-reader-window">
            <WindowControls compact />
          </div>
          <details ref={toolbarMenuRef} className="pdf-reader-settings">
            <summary className="pdf-reader-button" aria-label="Personalizar barra de herramientas" title="Personalizar barra de herramientas">
              <Settings2 aria-hidden />
            </summary>
            <div className="pdf-reader-settings-menu">
              <div className="pdf-reader-settings-heading">
                <h2>Barra de herramientas</h2>
                <button type="button" className="pdf-reader-button" onClick={() => updateToolbar(DEFAULT_TOOLBAR_OPTIONS)}>
                  Restablecer
                </button>
              </div>
              <label className="pdf-reader-setting">
                <input type="checkbox" checked={!toolbar.collapsed}
                  onChange={(event) => updateToolbar({ ...toolbar, collapsed: !event.target.checked })} />
                Mostrar herramientas
              </label>
              <label className="pdf-reader-setting">
                <input type="checkbox" checked={toolbar.navigationRight}
                  onChange={(event) => updateToolbar({ ...toolbar, navigationRight: event.target.checked })} />
                Desplazar la navegación a la derecha
              </label>
              <ul className="pdf-reader-tool-options">
                {toolbar.order.map((id, index) => {
                  const { icon: Icon, label } = READER_TOOLS[id];
                  return (
                    <li key={id} data-tool-option={id}>
                      <label className="pdf-reader-setting">
                        <input type="checkbox" checked={!toolbar.hidden.includes(id)}
                          onChange={(event) => updateToolbar({
                            ...toolbar,
                            hidden: event.target.checked ? toolbar.hidden.filter((tool) => tool !== id) : [...toolbar.hidden, id],
                          })} />
                        <Icon aria-hidden />
                        {label}
                      </label>
                      <button type="button" className="pdf-reader-button" data-move="up" disabled={index === 0}
                        aria-label={`Subir «${label}»`} onClick={() => moveTool(index, -1)}>
                        <ChevronUp aria-hidden />
                      </button>
                      <button type="button" className="pdf-reader-button" data-move="down" disabled={index === toolbar.order.length - 1}
                        aria-label={`Bajar «${label}»`} onClick={() => moveTool(index, 1)}>
                        <ChevronDown aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </details>
        </div>

        <div className={cn("pdf-reader-controls", toolbar.navigationRight && "pdf-reader-controls-end")}>
          <div className="pdf-reader-group">
            <button type="button" ref={sidebarToggleRef} className="pdf-reader-button"
              aria-expanded={sidebarOpen} aria-controls="pdf-reader-sidebar"
              aria-label={sidebarOpen ? "Ocultar panel lateral" : "Mostrar panel lateral"}
              title={sidebarOpen ? "Ocultar panel lateral" : "Mostrar panel lateral"}
              onClick={() => sidebarOpen ? closeSidebar() : showSidebar()}>
              {sidebarOpen ? <PanelLeftClose aria-hidden /> : <PanelLeftOpen aria-hidden />}
            </button>
            {!narrowToolbar && searchButton}
          </div>
          {!toolbar.navigationRight && pageNavigation}
          <div className="pdf-reader-group" aria-label="Zoom" role="group">
            <button type="button" data-touch-compact onClick={() => changeZoom(-10)} aria-label="Reducir zoom" title="Reducir zoom"
              className="pdf-reader-button" disabled={fitMode === "custom" && zoom === 50}>
              <Minus aria-hidden />
            </button>
            <span className="pdf-reader-zoom">{fitMode === "width" ? "Ancho" : fitMode === "height" ? "Alto" : `${zoom}%`}</span>
            <button type="button" data-touch-compact onClick={() => changeZoom(10)} aria-label="Aumentar zoom" title="Aumentar zoom"
              className="pdf-reader-button" disabled={fitMode === "custom" && zoom === 200}>
              <Plus aria-hidden />
            </button>
          </div>
          {toolbar.navigationRight && compactToolbar && pageNavigation}
          <div className="pdf-reader-group pdf-reader-tools" role="group" aria-label="Herramientas del documento">
            <button type="button" className="pdf-reader-button"
              aria-label={toolbar.collapsed ? "Mostrar herramientas" : "Plegar herramientas"}
              title={toolbar.collapsed ? "Mostrar herramientas" : "Plegar herramientas"}
              aria-expanded={!toolbar.collapsed} aria-controls="pdf-reader-tools"
              onClick={() => updateToolbar({ ...toolbar, collapsed: !toolbar.collapsed })}>
              {toolbar.collapsed ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
            </button>
            <div id="pdf-reader-tools" className="pdf-reader-tool-list" hidden={toolbar.collapsed}>
              {toolbar.order.filter((id) => !toolbar.hidden.includes(id)).map((id) => {
                const { icon: Icon, label } = READER_TOOLS[id];
                const action = actions[id];
                const ActualIcon = id === "bookmark" && isBookmarked ? BookmarkCheck : Icon;
                return (
                  <button type="button" key={id} data-reader-tool={id} className="pdf-reader-button"
                    onClick={action.run} aria-pressed={action.pressed} disabled={action.disabled}
                    aria-keyshortcuts={action.shortcuts}
                    aria-label={action.label ?? label} title={action.title ?? action.label ?? label}>
                    <ActualIcon aria-hidden />
                  </button>
                );
              })}
            </div>
          </div>
          {toolbar.navigationRight && !compactToolbar && pageNavigation}
        </div>
        {(metadataSaveError || highlightSaveError) && (
          <div
            role="alert"
            data-reader-save-error
            className="mx-4 mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-400/35 bg-rose-500/10 px-3 py-2 text-[11.5px] text-rose-900 backdrop-blur-md dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-100"
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-rose-500 dark:text-rose-300"
                aria-hidden
              />
              <div className="min-w-0 space-y-0.5 leading-4">
                {highlightSaveError && <p>{highlightSaveError}</p>}
                {metadataSaveError && <p>{metadataSaveError}</p>}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => void retrySave()}
                disabled={retryingSave}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-rose-400/30 bg-white/50 px-2.5 text-[11px] font-semibold text-rose-900 transition-colors hover:bg-white/75 disabled:opacity-50 dark:border-rose-300/25 dark:bg-rose-400/15 dark:text-rose-100 dark:hover:bg-rose-400/25"
              >
                {retryingSave ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <RotateCw className="h-3.5 w-3.5" aria-hidden />
                )}
                Reintentar
              </button>
            </div>
          </div>
        )}
        <div className="pdf-reader-progress" aria-hidden="true">
          <span style={{ width: `${progress}%` }} />
        </div>
      </header>

      <div className="pdf-reader-workspace">

      {sidebarOpen && (
        <>
          <button
            type="button"
            aria-label="Cerrar panel lateral"
            tabIndex={-1}
            className="pdf-reader-sidebar-overlay"
            onClick={closeSidebar}
          />
          <ReaderSidebar
            book={book}
            progress={progress}
            pdfDocument={pdfDocument}
            totalPages={totalPages}
            pageNumber={pageNumber}
            sidebarTab={sidebarTab}
            setSidebarTab={setSidebarTab}
            sidebarTabs={sidebarTabs}
            sidebarCloseRef={sidebarCloseRef}
            sidebarScrollRef={sidebarScrollRef}
            closeSidebar={closeSidebar}
            goFromSidebar={goFromSidebar}
            outline={outline}
            outlineLoading={outlineLoading}
            bookmarks={bookmarks}
            setBookmarks={setBookmarks}
            persist={persist}
            notes={notes}
            setNotes={setNotes}
            metadataSaveError={metadataSaveError}
            exportNotes={exportNotes}
            searchFieldRef={searchFieldRef}
            searchInput={searchInput}
            setSearchInput={setSearchInput}
            searchQuery={searchQuery}
            searching={searching}
            searchDone={searchDone}
            searchProgress={searchProgress}
            searchResults={searchResults}
            runSearch={runSearch}
            clearSearch={clearSearch}
          />
        </>
      )}

        <div
          ref={attachContent}
          role="region"
          aria-label="Páginas del PDF"
          aria-keyshortcuts="ArrowLeft ArrowRight"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey ||
              event.altKey || event.shiftKey) return;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              goToPage(pageNumber + (event.key === "ArrowLeft" ? -1 : 1));
            }
          }}
          onPointerDown={beginRegionHighlight}
          onPointerMove={updateRegionHighlight}
          onPointerUp={finishRegionHighlight}
          onPointerCancel={cancelRegionHighlight}
          onLostPointerCapture={cancelRegionHighlight}
          className={cn(
            "pdf-reader-pages",
            highlightMode && "cursor-text",
          )}
        >
          {file && (
            <Document
              key={`${loadedOwnerId}:${book.id}`}
              file={file}
              onLoadSuccess={handleLoadSuccess}
              onLoadError={handleDocumentError}
              onSourceError={handleDocumentError}
              loading={
                <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-[color:var(--reader-muted)]">
                  <Loader2 className="h-6 w-6 animate-spin text-[color:var(--reader-secondary)]" />
                  <span className="text-[11px]">Preparando el documento…</span>
                </div>
              }
              error={
                <div className="flex min-h-[60vh] flex-col items-center justify-center gap-2 text-center text-[color:var(--reader-secondary)]">
                  <AlertCircle className="h-7 w-7 text-rose-300" />
                  <span className="text-sm">No se pudo abrir este PDF.</span>
                </div>
              }
            >
              {numPages > 0 &&
                Array.from({ length: numPages }, (_, index) => {
                  const page = index + 1;
                  const keepMounted =
                    Math.abs(page - pageNumber) <= 2 ||
                    (!scrollReady && page === initialPageRef.current) ||
                    dragDraft?.page === page;
                  return (
                    <PdfPage
                      key={page}
                      pageNumber={page}
                      width={pageWidth}
                      height={pageHeight}
                      placeholderHeight={placeholderHeight}
                      keepMounted={keepMounted}
                      customTextRenderer={customTextRenderer}
                      register={registerPage}
                      highlights={highlightsByPage.get(page) ?? []}
                      draft={dragDraft?.page === page ? dragDraft.rect : null}
                    />
                  );
                })}
            </Document>
          )}
        </div>
      </div>
    </div>
    {split&&<Study jump={goToPage} bookId={bookId} title={book.title} page={pageNumber} side={side} width={width} resize={setWidth} swap={()=>setSide(!side)} close={toggleStudy}/>}
    </>
  );
}
