import {
  Bookmark,
  Highlighter,
  MousePointer2,
  MoveHorizontal,
  MoveVertical,
  NotebookPen,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";

import type {
  HighlightChangeOp,
  ReaderHighlight,
  ReaderHighlightRect,
} from "@/lib/reader-highlights";

export type ReaderTab = "outline" | "pages" | "bookmarks" | "notes" | "search";
export type FitMode = "custom" | "width" | "height";

export interface OutlineNode {
  title: string;
  page: number | null;
  children: OutlineNode[];
}

export interface SearchHit {
  page: number;
  snippet: string;
  count: number;
}

export interface SearchToken {
  cancelled: boolean;
}

export const PAGE_ASPECT = 1.414;
export const SIDEBAR_DESKTOP_WIDTH = 1024;
export const READER_TOOLBAR_KEY = "atlantium:reader-toolbar";
export const READER_TOOLS = {
  select: { label: "Seleccionar texto", icon: MousePointer2 },
  highlight: { label: "Subrayar texto", icon: Highlighter },
  undo: { label: "Deshacer subrayado", icon: Undo2 },
  bookmark: { label: "Marcapáginas", icon: Bookmark },
  notes: { label: "Notas", icon: NotebookPen },
  width: { label: "Ajustar al ancho", icon: MoveHorizontal },
  height: { label: "Ajustar al alto", icon: MoveVertical },
} satisfies Record<string, { label: string; icon: LucideIcon }>;
export type ReaderTool = keyof typeof READER_TOOLS;
export const DEFAULT_READER_TOOLS = Object.keys(READER_TOOLS) as ReaderTool[];

export type HighlightSession = {
  bookId: string;
  marks: ReaderHighlight[];
  undoIds: string[];
};

export type HighlightDrag = {
  pointerId: number;
  page: number;
  pageBox: DOMRect;
  startX: number;
  startY: number;
};

export type ReaderToolbarOptions = {
  order: ReaderTool[];
  hidden: ReaderTool[];
  collapsed: boolean;
  navigationRight: boolean;
};

export const DEFAULT_TOOLBAR_OPTIONS: ReaderToolbarOptions = {
  order: DEFAULT_READER_TOOLS,
  hidden: [],
  collapsed: false,
  navigationRight: false,
};

export const BOOK_SYNC_CHANNEL = "atlantium:library-book-sync";

export type BookSyncMessage = {
  accountId: string;
  bookId: string;
  fields: string[];
};

export function isStorageQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "QuotaExceededError" ||
    candidate.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

export function formatMetadataSaveError(error: unknown): string {
  if (isStorageQuotaError(error)) {
    return "No hay espacio suficiente en este dispositivo para guardar notas, marcapáginas o progreso.";
  }
  return "No se pudieron guardar los cambios del PDF en el almacenamiento local.";
}

export function applyPendingHighlightOps(
  baseMarks: ReaderHighlight[],
  ops: HighlightChangeOp[],
): ReaderHighlight[] {
  let next = baseMarks;
  for (const op of ops) {
    if (op.type === "add") {
      if (!next.some((mark) => mark.id === op.mark.id)) {
        next = [...next, op.mark];
      }
    } else if (op.type === "remove") {
      next = next.filter((mark) => mark.id !== op.id);
    }
  }
  return next;
}

export function readToolbarOptions(): ReaderToolbarOptions {
  try {
    const saved = JSON.parse(localStorage.getItem(READER_TOOLBAR_KEY) ?? "null");
    if (!saved) return DEFAULT_TOOLBAR_OPTIONS;
    const isTool = (value: unknown): value is ReaderTool =>
      typeof value === "string" && Object.prototype.hasOwnProperty.call(READER_TOOLS, value);
    const order = Array.isArray(saved.order) ? saved.order.filter(isTool) : [];
    return {
      order: [...new Set<ReaderTool>([...order, ...DEFAULT_READER_TOOLS])],
      hidden: Array.isArray(saved.hidden) ? saved.hidden.filter(isTool) : [],
      collapsed: saved.collapsed === true,
      navigationRight: saved.navigationRight === true,
    };
  } catch {
    return DEFAULT_TOOLBAR_OPTIONS;
  }
}

export function clamp(value: number, max: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(Math.max(Math.trunc(value), 1), Math.max(1, max));
}

/** Normaliza una coordenada de la página al rango 0-1. */
export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function getRegionRect(drag: HighlightDrag, clientX: number, clientY: number): ReaderHighlightRect | null {
  const box = drag.pageBox;
  if (box.width < 2 || box.height < 2) return null;
  const x = clamp01((Math.min(clientX, drag.startX) - box.left) / box.width);
  const y = clamp01((Math.min(clientY, drag.startY) - box.top) / box.height);
  return {
    x,
    y,
    w: Math.min(Math.abs(clientX - drag.startX) / box.width, 1 - x),
    h: Math.min(Math.abs(clientY - drag.startY) / box.height, 1 - y),
  };
}

export function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character] ?? character,
  );
}

export function highlightText(text: string, query: string): string {
  const term = query.trim();
  if (!term) return escapeHtml(text);
  const safeTerm = escapeHtml(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return escapeHtml(text).replace(
    new RegExp(`(${safeTerm})`, "gi"),
    '<mark class="pdf-search-hit">$1</mark>',
  );
}

export function safeDownloadName(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\w.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "libro"
  );
}

async function resolveDestPage(
  pdf: PDFDocumentProxy,
  dest: unknown,
): Promise<number | null> {
  try {
    const explicit =
      typeof dest === "string" ? await pdf.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const reference = explicit[0];
    if (typeof reference === "number") {
      return clamp(reference + 1, pdf.numPages);
    }
    const index = await pdf.getPageIndex(
      reference as Parameters<PDFDocumentProxy["getPageIndex"]>[0],
    );
    return clamp(index + 1, pdf.numPages);
  } catch {
    return null;
  }
}

interface RawOutlineItem {
  title: string;
  dest?: unknown;
  items?: RawOutlineItem[];
}

async function mapOutline(
  pdf: PDFDocumentProxy,
  items: RawOutlineItem[],
  isCancelled: () => boolean,
): Promise<OutlineNode[]> {
  if (isCancelled()) return [];
  const nodes: OutlineNode[] = [];
  for (const item of items) {
    if (isCancelled()) return [];
    const page = await resolveDestPage(pdf, item.dest);
    if (isCancelled()) return [];
    const children = item.items?.length
      ? await mapOutline(pdf, item.items, isCancelled)
      : [];
    nodes.push({ title: item.title, page, children });
  }
  return nodes;
}

export async function buildOutline(
  pdf: PDFDocumentProxy,
  isCancelled: () => boolean,
): Promise<OutlineNode[]> {
  if (isCancelled()) return [];
  const outline = await pdf.getOutline();
  if (isCancelled() || !outline || outline.length === 0) return [];
  return mapOutline(pdf, outline as RawOutlineItem[], isCancelled);
}

export async function searchDocument(
  pdf: PDFDocumentProxy,
  rawQuery: string,
  token: SearchToken,
  onProgress: (searched: number) => void,
): Promise<SearchHit[]> {
  const query = rawQuery.trim().toLocaleLowerCase("es");
  if (!query) return [];

  const hits: SearchHit[] = [];
  const batchSize = 6;

  for (let start = 1; start <= pdf.numPages && hits.length < 120; start += batchSize) {
    if (token.cancelled) break;
    const pageNumbers = Array.from(
      { length: Math.min(batchSize, pdf.numPages - start + 1) },
      (_, index) => start + index,
    );
    const batch = await Promise.all(
      pageNumbers.map(async (pageNumber) => {
        const page = await pdf.getPage(pageNumber);
        try {
          const content = await page.getTextContent();
          const text = content.items
            .map((item) => ("str" in item ? item.str : ""))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          const lower = text.toLocaleLowerCase("es");
          let index = lower.indexOf(query);
          if (index < 0) return null;
          let count = 0;
          while (index >= 0) {
            count += 1;
            index = lower.indexOf(query, index + query.length);
          }
          const first = lower.indexOf(query);
          return {
            page: pageNumber,
            snippet: text.slice(
              Math.max(0, first - 55),
              Math.min(text.length, first + query.length + 95),
            ),
            count,
          } satisfies SearchHit;
        } finally {
          page.cleanup();
        }
      }),
    );
    for (const hit of batch) {
      if (hit) hits.push(hit);
      if (hits.length >= 120) break;
    }
    onProgress(Math.min(pdf.numPages, start + batchSize - 1));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return hits;
}

export function isRenderingCancelledError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { name?: unknown }).name === "RenderingCancelledException";
}
