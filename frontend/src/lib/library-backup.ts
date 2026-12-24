import { normalizeCategory } from "@/lib/library-categories";
import {
  LibrarySessionChangedError,
  getBookFile,
  listBooks,
  restoreBookFromBackup,
  titleFromFileName,
  type LocalBook,
} from "@/lib/local-library";
import {
  loadHighlightsWithStatus,
  saveHighlights,
  type ReaderHighlight,
  type ReaderHighlightRect,
} from "@/lib/reader-highlights";

export const LIBRARY_BACKUP_FORMAT = "atlantium-library-backup" as const;
export const LEGACY_LIBRARY_BACKUP_FORMATS = ["miibo-library-backup"] as const;
export type SupportedLibraryBackupFormat =
  | typeof LIBRARY_BACKUP_FORMAT
  | (typeof LEGACY_LIBRARY_BACKUP_FORMATS)[number];
export const LIBRARY_BACKUP_VERSION = 1 as const;

export interface LibraryBackupManifestEntry {
  book: LocalBook;
  pdfPath: string;
  highlights: ReaderHighlight[];
}

export interface LibraryBackupManifest {
  format: SupportedLibraryBackupFormat;
  version: typeof LIBRARY_BACKUP_VERSION;
  exportedAt: string;
  books: LibraryBackupManifestEntry[];
}

export interface LibraryBackupOptions {
  /** Debe devolver false si cambió la sesión activa durante la operación. */
  isCurrentAccount?: () => boolean;
}

export interface ExportLibraryBackupResult {
  status: "exported" | "empty" | "aborted" | "error";
  exportedBooks: number;
  exportedHighlights: number;
  skippedMissingFiles: number;
  fileName?: string;
  error?: string;
}

export interface ImportLibraryBackupResult {
  status: "imported" | "already_present" | "invalid" | "quota" | "aborted" | "error";
  imported: number;
  alreadyPresent: number;
  skippedInvalid: number;
  highlightsRestored: number;
  highlightsFailed: number;
  error?: string;
}

function normalizeAccountId(accountId: string | null | undefined): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return (
    candidate.name === "QuotaExceededError" ||
    candidate.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    candidate.code === 22 ||
    candidate.code === 1014
  );
}

function safePdfArchiveSegment(bookId: string): string {
  const encoded = encodeURIComponent(bookId);
  return encoded.replace(/\.\./g, "_");
}

function isValidPdfPath(pdfPath: unknown): pdfPath is string {
  if (typeof pdfPath !== "string") return false;
  if (pdfPath !== pdfPath.trim()) return false;
  if (!pdfPath.startsWith("pdfs/")) return false;
  if (pdfPath.startsWith("/") || pdfPath.includes("\\") || pdfPath.includes("\0")) {
    return false;
  }
  const segments = pdfPath.split("/");
  if (segments.length < 2) return false;
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return false;
  }
  return pdfPath.toLowerCase().endsWith(".pdf");
}

function normalizeCover(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^data:image\/(?:jpeg|jpg|png|webp);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  return "";
}

function normalizeBookmarks(value: unknown, pages: number): number[] {
  if (!Array.isArray(value)) return [];
  const unique = new Set<number>();
  for (const item of value) {
    if (typeof item !== "number" || !Number.isFinite(item)) continue;
    const page = Math.trunc(item);
    if (page >= 1 && page <= pages) {
      unique.add(page);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

function normalizeBook(raw: unknown): LocalBook | null {
  if (!isPlainRecord(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id || id.length > 256) return null;

  const fileName =
    typeof raw.fileName === "string" && raw.fileName.trim().length > 0
      ? raw.fileName.trim()
      : "documento.pdf";
  const title =
    typeof raw.title === "string" && raw.title.trim().length > 0
      ? raw.title.trim()
      : titleFromFileName(fileName);
  const author =
    typeof raw.author === "string" && raw.author.trim().length > 0
      ? raw.author.trim()
      : "Autor desconocido";

  const rawPages = typeof raw.pages === "number" && Number.isFinite(raw.pages) ? Math.trunc(raw.pages) : 1;
  const pages = Math.max(1, rawPages);

  const rawSize = typeof raw.size === "number" && Number.isFinite(raw.size) ? Math.trunc(raw.size) : 0;
  const size = Math.max(0, rawSize);

  const now = Date.now();
  const addedAt =
    typeof raw.addedAt === "number" && Number.isFinite(raw.addedAt) && raw.addedAt > 0
      ? Math.trunc(raw.addedAt)
      : now;
  const updatedAt =
    typeof raw.updatedAt === "number" && Number.isFinite(raw.updatedAt) && raw.updatedAt > 0
      ? Math.trunc(raw.updatedAt)
      : addedAt;
  const lastOpenedAt =
    typeof raw.lastOpenedAt === "number" && Number.isFinite(raw.lastOpenedAt) && raw.lastOpenedAt > 0
      ? Math.trunc(raw.lastOpenedAt)
      : undefined;

  const rawLastPage =
    typeof raw.lastPage === "number" && Number.isFinite(raw.lastPage) ? Math.trunc(raw.lastPage) : 1;
  const lastPage = Math.min(pages, Math.max(1, rawLastPage));

  const rawZoom =
    typeof raw.zoom === "number" && Number.isFinite(raw.zoom) ? Math.round(raw.zoom) : 100;
  const zoom = Math.min(400, Math.max(25, rawZoom));

  const notes = typeof raw.notes === "string" ? raw.notes : "";
  const bookmarks = normalizeBookmarks(raw.bookmarks, pages);
  const category = normalizeCategory(raw.category);
  const cover = normalizeCover(raw.cover);

  const normalized: LocalBook = {
    id,
    title,
    author,
    fileName,
    pages,
    size,
    cover,
    addedAt,
    updatedAt,
    lastPage,
    zoom,
    notes,
    bookmarks,
    category,
  };
  if (lastOpenedAt !== undefined) {
    normalized.lastOpenedAt = lastOpenedAt;
  }
  return normalized;
}

function normalizeHighlightRect(raw: unknown): ReaderHighlightRect | null {
  if (!isPlainRecord(raw)) return null;
  const { x, y, w, h } = raw;
  if (
    typeof x !== "number" ||
    typeof y !== "number" ||
    typeof w !== "number" ||
    typeof h !== "number" ||
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h)
  ) {
    return null;
  }
  if (x < 0 || y < 0 || x > 1 || y > 1 || w <= 0 || h <= 0 || w > 1 || h > 1) {
    return null;
  }
  return { x, y, w, h };
}

function normalizeHighlights(raw: unknown, pages: number): ReaderHighlight[] {
  if (!Array.isArray(raw)) return [];
  const valid: ReaderHighlight[] = [];
  const seenIds = new Set<string>();
  const fallbackNow = Date.now();

  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id || seenIds.has(id)) continue;
    if (typeof item.page !== "number" || !Number.isFinite(item.page)) continue;
    const page = Math.trunc(item.page);
    if (page < 1 || page > pages) continue;
    if (!Array.isArray(item.rects) || item.rects.length === 0) continue;

    const rects = item.rects
      .map(normalizeHighlightRect)
      .filter((rect): rect is ReaderHighlightRect => rect !== null);
    if (rects.length === 0) continue;

    const createdAt =
      typeof item.createdAt === "number" && Number.isFinite(item.createdAt) && item.createdAt > 0
        ? Math.trunc(item.createdAt)
        : fallbackNow;

    seenIds.add(id);
    valid.push({ id, page, rects, createdAt });
  }

  return valid;
}

function triggerBlobDownload(blob: Blob, fileName: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("La descarga solo está disponible en el navegador.");
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

/**
 * Exporta en un archivo `.zip` todos los libros PDF locales (`v2`), metadatos
 * y subrayados (`v2`) pertenecientes exclusivamente a `accountId`.
 */
export async function exportLibraryBackup(
  accountId: string | null | undefined,
  options?: LibraryBackupOptions,
): Promise<ExportLibraryBackupResult> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId) {
    return {
      status: "error",
      exportedBooks: 0,
      exportedHighlights: 0,
      skippedMissingFiles: 0,
      error: "Necesitas una sesión activa para exportar tu biblioteca local.",
    };
  }

  const isActive = () => (options?.isCurrentAccount ? options.isCurrentAccount() : true);
  if (!isActive()) {
    return {
      status: "aborted",
      exportedBooks: 0,
      exportedHighlights: 0,
      skippedMissingFiles: 0,
    };
  }

  try {
    const books = await listBooks(ownerId);
    if (!isActive()) {
      return {
        status: "aborted",
        exportedBooks: 0,
        exportedHighlights: 0,
        skippedMissingFiles: 0,
      };
    }

    if (books.length === 0) {
      return {
        status: "empty",
        exportedBooks: 0,
        exportedHighlights: 0,
        skippedMissingFiles: 0,
      };
    }

    const { default: JSZip } = await import("jszip");
    if (!isActive()) {
      return {
        status: "aborted",
        exportedBooks: 0,
        exportedHighlights: 0,
        skippedMissingFiles: 0,
      };
    }

    const zip = new JSZip();
    const manifestBooks: LibraryBackupManifestEntry[] = [];
    let exportedHighlights = 0;
    let skippedMissingFiles = 0;

    for (const book of books) {
      if (!isActive()) {
        return {
          status: "aborted",
          exportedBooks: 0,
          exportedHighlights: 0,
          skippedMissingFiles,
        };
      }
      const pdfBlob = await getBookFile(ownerId, book.id);
      if (!isActive()) {
        return {
          status: "aborted",
          exportedBooks: 0,
          exportedHighlights: 0,
          skippedMissingFiles,
        };
      }
      if (!pdfBlob || pdfBlob.size === 0) {
        skippedMissingFiles += 1;
        continue;
      }

      const highlightsStatus = loadHighlightsWithStatus(ownerId, book.id);
      const highlights = highlightsStatus.highlights;
      exportedHighlights += highlights.length;

      const pdfPath = `pdfs/${safePdfArchiveSegment(book.id)}.pdf`;
      zip.file(pdfPath, pdfBlob, { compression: "STORE" });
      manifestBooks.push({
        book,
        pdfPath,
        highlights,
      });
    }

    if (manifestBooks.length === 0) {
      return {
        status: "empty",
        exportedBooks: 0,
        exportedHighlights: 0,
        skippedMissingFiles,
        error: "No se encontraron archivos PDF disponibles en este dispositivo para exportar.",
      };
    }

    const manifest: LibraryBackupManifest = {
      format: LIBRARY_BACKUP_FORMAT,
      version: LIBRARY_BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      books: manifestBooks,
    };
    zip.file("manifest.json", JSON.stringify(manifest, null, 2));

    const archiveBlob = await zip.generateAsync({ type: "blob" });
    if (!isActive()) {
      return {
        status: "aborted",
        exportedBooks: 0,
        exportedHighlights: 0,
        skippedMissingFiles,
      };
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    const fileName = `biblioteca-local-${dateStamp}.zip`;
    triggerBlobDownload(archiveBlob, fileName);

    return {
      status: "exported",
      exportedBooks: manifestBooks.length,
      exportedHighlights,
      skippedMissingFiles,
      fileName,
    };
  } catch (error) {
    if (error instanceof LibrarySessionChangedError) {
      return {
        status: "aborted",
        exportedBooks: 0,
        exportedHighlights: 0,
        skippedMissingFiles: 0,
      };
    }
    return {
      status: "error",
      exportedBooks: 0,
      exportedHighlights: 0,
      skippedMissingFiles: 0,
      error:
        error instanceof Error && error.message
          ? error.message
          : "No se pudo generar la copia de seguridad de tu biblioteca.",
    };
  }
}

/**
 * Valida e importa de forma idempotente y no destructiva una copia `.zip` de
 * Biblioteca local exclusivamente dentro de la partición `v2` de `accountId`.
 */
export async function importLibraryBackup(
  accountId: string | null | undefined,
  file: File,
  options?: LibraryBackupOptions,
): Promise<ImportLibraryBackupResult> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId) {
    return {
      status: "error",
      imported: 0,
      alreadyPresent: 0,
      skippedInvalid: 0,
      highlightsRestored: 0,
      highlightsFailed: 0,
      error: "Necesitas una sesión activa para restaurar una copia de seguridad.",
    };
  }

  const isActive = () => (options?.isCurrentAccount ? options.isCurrentAccount() : true);
  if (!isActive()) {
    return {
      status: "aborted",
      imported: 0,
      alreadyPresent: 0,
      skippedInvalid: 0,
      highlightsRestored: 0,
      highlightsFailed: 0,
    };
  }

  if (!file || file.size === 0) {
    return {
      status: "invalid",
      imported: 0,
      alreadyPresent: 0,
      skippedInvalid: 0,
      highlightsRestored: 0,
      highlightsFailed: 0,
      error: "El archivo seleccionado está vacío o no es un .zip válido.",
    };
  }

  let imported = 0;
  let alreadyPresent = 0;
  let skippedInvalid = 0;
  let highlightsRestored = 0;
  let highlightsFailed = 0;

  try {
    const { default: JSZip } = await import("jszip");
    if (!isActive()) {
      return {
        status: "aborted",
        imported,
        alreadyPresent,
        skippedInvalid,
        highlightsRestored,
        highlightsFailed,
      };
    }

    let zip: Awaited<ReturnType<typeof JSZip.loadAsync>>;
    try {
      zip = await JSZip.loadAsync(file);
    } catch {
      return {
        status: "invalid",
        imported: 0,
        alreadyPresent: 0,
        skippedInvalid: 0,
        highlightsRestored: 0,
        highlightsFailed: 0,
        error: "El archivo seleccionado no es un .zip válido o está dañado.",
      };
    }

    if (!isActive()) {
      return {
        status: "aborted",
        imported,
        alreadyPresent,
        skippedInvalid,
        highlightsRestored,
        highlightsFailed,
      };
    }

    const manifestFile = zip.file("manifest.json");
    if (!manifestFile || manifestFile.dir) {
      return {
        status: "invalid",
        imported: 0,
        alreadyPresent: 0,
        skippedInvalid: 0,
        highlightsRestored: 0,
        highlightsFailed: 0,
        error: "La copia de seguridad no contiene un manifest.json válido.",
      };
    }

    let parsedManifest: unknown;
    try {
      const rawManifestText = await manifestFile.async("string");
      parsedManifest = JSON.parse(rawManifestText);
    } catch {
      return {
        status: "invalid",
        imported: 0,
        alreadyPresent: 0,
        skippedInvalid: 0,
        highlightsRestored: 0,
        highlightsFailed: 0,
        error: "El archivo manifest.json de la copia de seguridad está dañado.",
      };
    }

    if (
      !isPlainRecord(parsedManifest) ||
      (parsedManifest.format !== LIBRARY_BACKUP_FORMAT &&
        !LEGACY_LIBRARY_BACKUP_FORMATS.includes(
          parsedManifest.format as (typeof LEGACY_LIBRARY_BACKUP_FORMATS)[number],
        )) ||
      parsedManifest.version !== LIBRARY_BACKUP_VERSION ||
      !Array.isArray(parsedManifest.books)
    ) {
      return {
        status: "invalid",
        imported: 0,
        alreadyPresent: 0,
        skippedInvalid: 0,
        highlightsRestored: 0,
        highlightsFailed: 0,
        error: "El formato o la versión de esta copia de seguridad no es compatible.",
      };
    }

    interface ValidatedEntry {
      book: LocalBook;
      pdfPath: string;
      highlights: ReaderHighlight[];
    }

    const validatedEntries: ValidatedEntry[] = [];
    for (const rawEntry of parsedManifest.books) {
      if (!isPlainRecord(rawEntry)) {
        skippedInvalid += 1;
        continue;
      }
      if (!isValidPdfPath(rawEntry.pdfPath)) {
        skippedInvalid += 1;
        continue;
      }
      const pdfZipEntry = zip.file(rawEntry.pdfPath);
      if (!pdfZipEntry || pdfZipEntry.dir) {
        skippedInvalid += 1;
        continue;
      }
      const book = normalizeBook(rawEntry.book);
      if (!book) {
        skippedInvalid += 1;
        continue;
      }
      const highlights = normalizeHighlights(rawEntry.highlights, book.pages);
      validatedEntries.push({
        book,
        pdfPath: rawEntry.pdfPath,
        highlights,
      });
    }

    if (parsedManifest.books.length > 0 && validatedEntries.length === 0) {
      return {
        status: "invalid",
        imported: 0,
        alreadyPresent: 0,
        skippedInvalid,
        highlightsRestored: 0,
        highlightsFailed: 0,
        error: "La copia de seguridad no contiene libros válidos ni archivos PDF utilizables.",
      };
    }

    const existingBooks = await listBooks(ownerId);
    if (!isActive()) {
      return {
        status: "aborted",
        imported,
        alreadyPresent,
        skippedInvalid,
        highlightsRestored,
        highlightsFailed,
      };
    }

    const existingIds = new Set(existingBooks.map((book) => book.id));

    for (const entry of validatedEntries) {
      if (!isActive()) {
        return {
          status: "aborted",
          imported,
          alreadyPresent,
          skippedInvalid,
          highlightsRestored,
          highlightsFailed,
        };
      }

      if (existingIds.has(entry.book.id)) {
        alreadyPresent += 1;
        continue;
      }

      const pdfZipEntry = zip.file(entry.pdfPath);
      if (!pdfZipEntry || pdfZipEntry.dir) {
        skippedInvalid += 1;
        continue;
      }

      const rawBlob = await pdfZipEntry.async("blob");
      if (!isActive()) {
        return {
          status: "aborted",
          imported,
          alreadyPresent,
          skippedInvalid,
          highlightsRestored,
          highlightsFailed,
        };
      }

      if (!(rawBlob instanceof Blob) || rawBlob.size === 0) {
        skippedInvalid += 1;
        continue;
      }

      const pdfBlob = rawBlob.slice(0, rawBlob.size, "application/pdf");
      const bookToStore: LocalBook = {
        ...entry.book,
        size: pdfBlob.size,
      };

      await restoreBookFromBackup(ownerId, bookToStore, pdfBlob, {
        isCurrentAccount: isActive,
      });

      existingIds.add(bookToStore.id);
      imported += 1;

      if (entry.highlights.length > 0) {
        if (!isActive()) {
          return {
            status: "aborted",
            imported,
            alreadyPresent,
            skippedInvalid,
            highlightsRestored,
            highlightsFailed,
          };
        }
        const saved = saveHighlights(ownerId, bookToStore.id, entry.highlights);
        if (saved.ok) {
          highlightsRestored += entry.highlights.length;
        } else if (saved.errorCode === "quota") {
          highlightsFailed += entry.highlights.length;
          return {
            status: "quota",
            imported,
            alreadyPresent,
            skippedInvalid,
            highlightsRestored,
            highlightsFailed,
            error:
              saved.error ??
              "No queda espacio suficiente en este dispositivo para restaurar más subrayados.",
          };
        } else {
          highlightsFailed += entry.highlights.length;
        }
      }
    }

    if (imported > 0) {
      return {
        status: "imported",
        imported,
        alreadyPresent,
        skippedInvalid,
        highlightsRestored,
        highlightsFailed,
      };
    }

    if (alreadyPresent > 0) {
      return {
        status: "already_present",
        imported,
        alreadyPresent,
        skippedInvalid,
        highlightsRestored,
        highlightsFailed,
      };
    }

    if (skippedInvalid > 0) {
      return {
        status: "invalid",
        imported,
        alreadyPresent,
        skippedInvalid,
        highlightsRestored,
        highlightsFailed,
        error: "No se pudo restaurar ningún libro válido de la copia de seguridad.",
      };
    }

    return {
      status: "already_present",
      imported: 0,
      alreadyPresent: 0,
      skippedInvalid: 0,
      highlightsRestored: 0,
      highlightsFailed: 0,
    };
  } catch (error) {
    if (error instanceof LibrarySessionChangedError) {
      return {
        status: "aborted",
        imported,
        alreadyPresent,
        skippedInvalid,
        highlightsRestored,
        highlightsFailed,
      };
    }
    if (isQuotaExceededError(error)) {
      return {
        status: "quota",
        imported,
        alreadyPresent,
        skippedInvalid,
        highlightsRestored,
        highlightsFailed,
        error:
          "No queda espacio suficiente en el almacenamiento local de este dispositivo para completar la restauración.",
      };
    }
    return {
      status: "error",
      imported,
      alreadyPresent,
      skippedInvalid,
      highlightsRestored,
      highlightsFailed,
      error:
        error instanceof Error && error.message
          ? error.message
          : "No se pudo restaurar la copia de seguridad de la biblioteca.",
    };
  }
}
