import localforage from "localforage";
import type { PDFDocumentProxy } from "pdfjs-dist";

import {
  DEFAULT_LIBRARY_CATEGORY,
  normalizeCategory,
  type LibraryCategoryId,
} from "@/lib/library-categories";

// pdf.js se carga bajo demanda (solo al importar) para que el Dashboard pueda
// leer metadatos de la biblioteca sin incorporarlo a su arranque. El worker se
// sirve desde /public para funcionar sin CDN ni conexión.
async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  return pdfjs;
}

export interface LocalBook {
  id: string;
  title: string;
  author: string;
  fileName: string;
  pages: number;
  size: number;
  cover: string;
  addedAt: number;
  updatedAt: number;
  /** Última apertura correcta del PDF. Ausente en libros nunca abiertos o antiguos. */
  lastOpenedAt?: number;
  lastPage: number;
  zoom: number;
  notes: string;
  bookmarks: number[];
  /** Sección de la biblioteca: apuntes, libros del ciclo, lectura u otros. */
  category: LibraryCategoryId;
}

type StoredLocalBook = LocalBook & { accountId?: string };

export type ImportStage = "reading" | "cover" | "saving";

export interface LibraryWriteOptions {
  /** Debe devolver false si la sesión cambió antes de confirmar la escritura. */
  isCurrentAccount?: () => boolean;
}

export class LibrarySessionChangedError extends Error {
  constructor() {
    super("La sesión cambió antes de completar la operación en la biblioteca.");
    this.name = "LibrarySessionChangedError";
  }
}

/**
 * Almacén aislado por cuenta (AUD-04 fase A).
 *
 * Los registros previos sin propietario permanecen intactos en la base antigua
 * `academic-autopilot` (`library_books` y `library_files`): no se borran, no se
 * sobrescriben y nunca se asignan automáticamente al iniciar sesión.
 *
 * Recuperación segura futura: una herramienta opt-in en Ajustes o Biblioteca
 * podrá listar el recuento/metadatos de la base antigua bajo confirmación
 * explícita del usuario para copiar los elementos elegidos a `LIBRARY_DB_NAME`
 * bajo su `accountId` (y opcionalmente limpiar los ya recuperados) sin exponer
 * datos de otras cuentas de forma automática.
 */
export const LIBRARY_DB_NAME = "academic-autopilot-library-v2";
const booksStore = localforage.createInstance({
  name: LIBRARY_DB_NAME,
  storeName: "library_books",
});
const filesStore = localforage.createInstance({
  name: LIBRARY_DB_NAME,
  storeName: "library_files",
});

function normalizeAccountId(accountId: string | null | undefined): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function requireAccountId(accountId: string | null | undefined): string {
  const normalized = normalizeAccountId(accountId);
  if (!normalized) {
    throw new Error("Se requiere una cuenta autenticada para acceder a la biblioteca local.");
  }
  return normalized;
}

function accountKeyPrefix(accountId: string): string {
  return `${encodeURIComponent(accountId)}::`;
}

export function scopedLibraryKey(accountId: string, bookId: string): string {
  return `${accountKeyPrefix(accountId)}${bookId}`;
}

function isWriteAllowed(options?: LibraryWriteOptions): boolean {
  return options?.isCurrentAccount ? options.isCurrentAccount() : true;
}

function toPublicBook(value: StoredLocalBook): LocalBook {
  const { accountId: _ignored, ...book } = value;
  void _ignored;
  return { ...book, category: normalizeCategory(book.category) };
}

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `book-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function titleFromFileName(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
  return stem || "Documento sin título";
}

export function formatBytes(bytes: number): string {
  if (!bytes) return "0 B";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Porcentaje leído; la primera página es el estado inicial (0 %). */
export function progressPercent(book: Pick<LocalBook, "lastPage" | "pages">): number {
  const totalPages = Math.max(1, Math.trunc(Number(book.pages)) || 0);
  const currentPage = Math.min(
    totalPages,
    Math.max(1, Math.trunc(Number(book.lastPage)) || 1),
  );
  if (currentPage <= 1) return 0;
  return Math.min(100, Math.max(0, Math.round((currentPage / totalPages) * 100)));
}

async function renderCover(pdf: PDFDocumentProxy): Promise<string> {
  const page = await pdf.getPage(1);
  try {
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 320 / Math.max(1, base.width) });
    const dpr =
      typeof window === "undefined"
        ? 1
        : Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("El navegador no permite generar la portada.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({
      canvasContext: context,
      viewport,
      transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
    }).promise;
    return canvas.toDataURL("image/jpeg", 0.84);
  } finally {
    page.cleanup();
  }
}

/**
 * Lee un PDF local, extrae metadatos, genera su portada y guarda el archivo
 * binario y la ficha en IndexedDB aislados por cuenta. No se envía nada fuera
 * del navegador.
 */
export async function importPdf(
  accountId: string | null | undefined,
  file: File,
  onStage?: (stage: ImportStage) => void,
  category: LibraryCategoryId = DEFAULT_LIBRARY_CATEGORY,
  options?: LibraryWriteOptions,
): Promise<LocalBook> {
  const ownerId = requireAccountId(accountId);
  if (!isWriteAllowed(options)) {
    throw new LibrarySessionChangedError();
  }
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
    throw new Error("El archivo seleccionado no es un PDF.");
  }

  onStage?.("reading");
  const data = new Uint8Array(await file.arrayBuffer());
  if (!isWriteAllowed(options)) {
    throw new LibrarySessionChangedError();
  }
  // pdf.js transfiere el ArrayBuffer al worker y lo deja detached. Guardamos
  // una copia en un Blob antes de entregarle otra copia al documento.
  const storedFile = new Blob([data], { type: "application/pdf" });
  if (storedFile.size === 0) {
    throw new Error("El PDF está vacío o no se pudo leer.");
  }
  const pdfjs = await loadPdfjs();
  const loadingTask = pdfjs.getDocument({ data: data.slice() });
  const pdf = await loadingTask.promise;

  try {
    const metadata = await pdf.getMetadata().catch(() => null);
    const info = (metadata?.info ?? {}) as { Title?: unknown; Author?: unknown };
    const metaTitle = typeof info.Title === "string" ? info.Title.trim() : "";
    const metaAuthor = typeof info.Author === "string" ? info.Author.trim() : "";

    onStage?.("cover");
    const cover = await renderCover(pdf);
    if (!isWriteAllowed(options)) {
      throw new LibrarySessionChangedError();
    }
    const now = Date.now();
    const book: LocalBook = {
      id: newId(),
      title: metaTitle || titleFromFileName(file.name),
      author: metaAuthor || "Autor desconocido",
      fileName: file.name || "documento.pdf",
      pages: pdf.numPages,
      size: file.size,
      cover,
      addedAt: now,
      updatedAt: now,
      lastPage: 1,
      zoom: 100,
      notes: "",
      bookmarks: [],
      category: normalizeCategory(category),
    };

    const storageKey = scopedLibraryKey(ownerId, book.id);
    onStage?.("saving");
    if (!isWriteAllowed(options)) {
      throw new LibrarySessionChangedError();
    }
    await booksStore.setItem<StoredLocalBook>(storageKey, { ...book, accountId: ownerId });
    try {
      if (!isWriteAllowed(options)) {
        await booksStore.removeItem(storageKey);
        throw new LibrarySessionChangedError();
      }
      await filesStore.setItem(storageKey, storedFile);
      if (!isWriteAllowed(options)) {
        await Promise.all([booksStore.removeItem(storageKey), filesStore.removeItem(storageKey)]);
        throw new LibrarySessionChangedError();
      }
    } catch (error) {
      await booksStore.removeItem(storageKey).catch(() => undefined);
      throw error;
    }
    return book;
  } finally {
    await pdf.destroy().catch(() => undefined);
  }
}

export async function listBooks(accountId: string | null | undefined): Promise<LocalBook[]> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId) return [];
  const prefix = accountKeyPrefix(ownerId);
  const books: LocalBook[] = [];
  await booksStore.iterate<StoredLocalBook, void>((value, key) => {
    if (!key.startsWith(prefix) || !value) return;
    if (value.accountId && value.accountId !== ownerId) return;
    // Los PDFs importados antes de las secciones no tienen `category`.
    books.push(toPublicBook(value));
  });
  return books.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getBook(
  accountId: string | null | undefined,
  id: string,
): Promise<LocalBook | null> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id) return null;
  const value = await booksStore.getItem<StoredLocalBook>(scopedLibraryKey(ownerId, id));
  if (!value) return null;
  if (value.accountId && value.accountId !== ownerId) return null;
  return toPublicBook(value);
}

export async function getBookFile(
  accountId: string | null | undefined,
  id: string,
): Promise<Blob | null> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id) return null;
  const value = await filesStore.getItem<Blob>(scopedLibraryKey(ownerId, id));
  return value instanceof Blob ? value : null;
}

export async function updateBook(
  accountId: string | null | undefined,
  id: string,
  patch: Partial<Omit<LocalBook, "id" | "updatedAt">>,
  options?: LibraryWriteOptions,
): Promise<LocalBook | null> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id || !isWriteAllowed(options)) return null;
  const current = await getBook(ownerId, id);
  if (!current || !isWriteAllowed(options)) return null;
  const next: LocalBook = {
    ...current,
    ...patch,
    id,
    updatedAt: Date.now(),
  };
  await booksStore.setItem<StoredLocalBook>(scopedLibraryKey(ownerId, id), {
    ...next,
    accountId: ownerId,
  });
  return next;
}

/**
 * Cambia de sección sin tocar `updatedAt`: mover un PDF no debe reordenar la
 * biblioteca ni falsear el orden por última lectura.
 */
export async function updateBookCategory(
  accountId: string | null | undefined,
  id: string,
  category: LibraryCategoryId,
  options?: LibraryWriteOptions,
): Promise<LocalBook | null> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id || !isWriteAllowed(options)) return null;
  const current = await getBook(ownerId, id);
  if (!current || !isWriteAllowed(options)) return null;
  const next: LocalBook = { ...current, category: normalizeCategory(category), id };
  await booksStore.setItem<StoredLocalBook>(scopedLibraryKey(ownerId, id), {
    ...next,
    accountId: ownerId,
  });
  return next;
}

export async function deleteBook(
  accountId: string | null | undefined,
  id: string,
  options?: LibraryWriteOptions,
): Promise<void> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id || !isWriteAllowed(options)) return;
  const storageKey = scopedLibraryKey(ownerId, id);
  await Promise.all([booksStore.removeItem(storageKey), filesStore.removeItem(storageKey)]);
}

/**
 * Registra la última apertura correcta sin tocar `updatedAt` (que refleja
 * importación o edición, no lectura). No crea fichas si el libro ya no existe.
 */
export async function markBookOpened(
  accountId: string | null | undefined,
  id: string,
  options?: LibraryWriteOptions,
): Promise<void> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id || !isWriteAllowed(options)) return;
  const current = await getBook(ownerId, id);
  if (!current || !isWriteAllowed(options)) return;
  await booksStore.setItem<StoredLocalBook>(scopedLibraryKey(ownerId, id), {
    ...current,
    lastOpenedAt: Date.now(),
    accountId: ownerId,
  });
}

export interface ContinueReadingBook {
  id: string;
  title: string;
  lastPage: number;
  pages: number;
  percent: number;
}

/**
 * Último libro realmente leído cuyo archivo sigue disponible para la cuenta
 * activa. Los libros sin `lastOpenedAt` nunca se consideran leídos. `hasBooks`
 * permite distinguir biblioteca vacía de biblioteca sin lecturas.
 */
export async function getContinueReading(
  accountId: string | null | undefined,
): Promise<{
  book: ContinueReadingBook | null;
  hasBooks: boolean;
}> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId) return { book: null, hasBooks: false };
  const prefix = accountKeyPrefix(ownerId);
  const opened: LocalBook[] = [];
  let hasBooks = false;
  await booksStore.iterate<StoredLocalBook, void>((value, key) => {
    if (!key.startsWith(prefix) || !value) return;
    if (value.accountId && value.accountId !== ownerId) return;
    hasBooks = true;
    if (typeof value.lastOpenedAt === "number" && value.lastOpenedAt > 0) {
      opened.push(toPublicBook(value));
    }
  });
  if (opened.length === 0) return { book: null, hasBooks };
  opened.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0));
  const fileKeys = new Set(
    (await filesStore.keys()).filter((key) => key.startsWith(prefix)),
  );
  const found = opened.find((item) => fileKeys.has(scopedLibraryKey(ownerId, item.id)));
  if (!found) return { book: null, hasBooks };
  return {
    hasBooks,
    book: {
      id: found.id,
      title: found.title,
      lastPage: found.lastPage,
      pages: found.pages,
      percent: progressPercent(found),
    },
  };
}

/**
 * Comprueba de solo lectura si existen registros antiguos sin propietario en la
 * base previa `academic-autopilot` (`library_books` o `library_files`).
 * Devuelve solo un booleano sin leer ni exponer títulos, nombres ni contenido.
 */
export async function hasLegacyLibraryData(): Promise<boolean> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return false;
  }
  try {
    if (typeof indexedDB.databases === "function") {
      const databases = await indexedDB.databases();
      if (!databases.some((entry) => entry.name === "academic-autopilot")) {
        return false;
      }
    }
    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const request = indexedDB.open("academic-autopilot");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
    if (!db) return false;
    try {
      const stores = ["library_books", "library_files"].filter((name) =>
        db.objectStoreNames.contains(name),
      );
      if (stores.length === 0) return false;
      const tx = db.transaction(stores, "readonly");
      const counts = await Promise.all(
        stores.map(
          (storeName) =>
            new Promise<number>((resolve) => {
              const req = tx.objectStore(storeName).count();
              req.onsuccess = () => resolve(typeof req.result === "number" ? req.result : 0);
              req.onerror = () => resolve(0);
            }),
        ),
      );
      return counts.some((count) => count > 0);
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}
