import { preferences } from "./workspace";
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
export const LIBRARY_CATALOG_CHANGED = "atlantium:library-catalog-changed";

function notifyCatalogChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LIBRARY_CATALOG_CHANGED));
}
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
  // pdf.js transfiere el ArrayBuffer al worker y lo deja detached. Usamos una
  // porción del File original para persistir en IndexedDB sin duplicar el
  // Uint8Array en memoria.
  const storedFile = file.slice(0, file.size, "application/pdf");
  if (storedFile.size === 0) {
    throw new Error("El PDF está vacío o no se pudo leer.");
  }
  const data = new Uint8Array(await file.arrayBuffer());
  if (!isWriteAllowed(options)) {
    throw new LibrarySessionChangedError();
  }
  if (data.byteLength === 0) {
    throw new Error("El PDF está vacío o no se pudo leer.");
  }
  const pdfjs = await loadPdfjs();
  if (!isWriteAllowed(options)) {
    throw new LibrarySessionChangedError();
  }
  const loadingTask = pdfjs.getDocument({ data });
  let pdf: PDFDocumentProxy | null = null;

  try {
    pdf = await loadingTask.promise;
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
    notifyCatalogChanged();
    return book;
  } finally {
    if (pdf) {
      await pdf.destroy().catch(() => undefined);
    } else {
      await loadingTask.destroy().catch(() => undefined);
    }
  }
}

/**
 * Restaura una ficha `LocalBook` y su `Blob` PDF en la partición `v2` de
 * `accountId`. Valida `isWriteAllowed` antes y después de cada escritura y
 * revierte la ficha si falla el guardado del archivo o cambia la sesión.
 */
export async function restoreBookFromBackup(
  accountId: string | null | undefined,
  book: LocalBook,
  pdfBlob: Blob,
  options?: LibraryWriteOptions,
): Promise<LocalBook> {
  const ownerId = requireAccountId(accountId);
  if (!isWriteAllowed(options)) {
    throw new LibrarySessionChangedError();
  }
  if (!book.id || !book.id.trim()) {
    throw new Error("El libro de la copia de seguridad no tiene un identificador válido.");
  }
  if (!(pdfBlob instanceof Blob) || pdfBlob.size === 0) {
    throw new Error("El archivo PDF de la copia de seguridad está vacío o no es válido.");
  }

  const normalizedBook: LocalBook = {
    ...book,
    category: normalizeCategory(book.category),
  };
  const storageKey = scopedLibraryKey(ownerId, normalizedBook.id);

  await booksStore.setItem<StoredLocalBook>(storageKey, {
    ...normalizedBook,
    accountId: ownerId,
  });
  try {
    if (!isWriteAllowed(options)) {
      await booksStore.removeItem(storageKey);
      throw new LibrarySessionChangedError();
    }
    const storedBlob =
      pdfBlob.type === "application/pdf"
        ? pdfBlob
        : pdfBlob.slice(0, pdfBlob.size, "application/pdf");
    await filesStore.setItem(storageKey, storedBlob);
    if (!isWriteAllowed(options)) {
      await Promise.all([
        booksStore.removeItem(storageKey),
        filesStore.removeItem(storageKey),
      ]);
      throw new LibrarySessionChangedError();
    }
  } catch (error) {
    await booksStore.removeItem(storageKey).catch(() => undefined);
    throw error;
  }

  notifyCatalogChanged();
  return normalizedBook;
}

export async function listBooks(accountId: string | null | undefined, includeTrash = false): Promise<LocalBook[]> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId) return [];
  const prefix = accountKeyPrefix(ownerId);
  const books: LocalBook[] = [];
  const hidden = includeTrash ? undefined : preferences(ownerId).materials;
  await booksStore.iterate<StoredLocalBook, void>((value, key) => {
    if (!key.startsWith(prefix) || !value) return;
    if (hidden?.["pdf:" + value.id]?.deleted) return;
    if (value.accountId && value.accountId !== ownerId) return;
    // Los PDFs importados antes de las secciones no tienen `category`.
    books.push(toPublicBook(value));
  });
  return books.sort((a, b) => b.updatedAt - a.updatedAt);
}

const BOOKS_STORE_NAME = "library_books";

let cachedLibraryDb: IDBDatabase | null = null;
let openingLibraryDb: Promise<IDBDatabase> | null = null;

function detachCachedLibraryDb(db?: IDBDatabase) {
  if (!db || cachedLibraryDb === db) {
    cachedLibraryDb = null;
  }
}

async function openLibraryIdb(): Promise<IDBDatabase> {
  if (
    cachedLibraryDb &&
    cachedLibraryDb.objectStoreNames.contains(BOOKS_STORE_NAME)
  ) {
    return cachedLibraryDb;
  }
  if (openingLibraryDb) return openingLibraryDb;

  openingLibraryDb = (async () => {
    await booksStore.ready();
    if (booksStore.driver() !== localforage.INDEXEDDB) {
      throw new Error("IndexedDB no está disponible para la biblioteca local.");
    }
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(LIBRARY_DB_NAME);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(
          request.error ??
            new Error("No se pudo abrir IndexedDB para la biblioteca local."),
        );
      request.onblocked = () =>
        reject(new Error("IndexedDB está bloqueado por otra pestaña."));
    });
    if (!db.objectStoreNames.contains(BOOKS_STORE_NAME)) {
      db.close();
      throw new Error("El almacén de libros de IndexedDB no está disponible.");
    }
    db.onversionchange = () => {
      detachCachedLibraryDb(db);
      db.close();
    };
    db.onclose = () => {
      detachCachedLibraryDb(db);
    };
    cachedLibraryDb = db;
    return db;
  })().finally(() => {
    openingLibraryDb = null;
  });

  return openingLibraryDb;
}

function warmLibraryIdb(): void {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return;
  if (booksStore.driver() !== localforage.INDEXEDDB) return;
  void openLibraryIdb().catch(() => undefined);
}

function executeAtomicBookTransaction(
  db: IDBDatabase,
  ownerId: string,
  id: string,
  transform: (current: LocalBook) => LocalBook | null,
  options?: LibraryWriteOptions,
): Promise<LocalBook | null> {
  const storageKey = scopedLibraryKey(ownerId, id);
  const tx = db.transaction([BOOKS_STORE_NAME], "readwrite");
  const objectStore = tx.objectStore(BOOKS_STORE_NAME);

  return new Promise<LocalBook | null>((resolve, reject) => {
    let settled = false;
    let updatedBook: LocalBook | null = null;
    const fail = (reason: unknown) => {
      if (settled) return;
      settled = true;
      reject(
        reason instanceof Error
          ? reason
          : new Error(String(reason ?? "Error al guardar los cambios en IndexedDB.")),
      );
    };
    const abortWith = (reason: unknown) => {
      try {
        tx.abort();
      } catch {
        // La transacción ya pudo quedar abortada o cerrada.
      }
      fail(reason);
    };

    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve(updatedBook);
    };
    tx.onerror = () =>
      fail(tx.error ?? new Error("Error al guardar los cambios en IndexedDB."));
    tx.onabort = () =>
      fail(tx.error ?? new Error("Transacción de IndexedDB abortada."));

    try {
      const getReq = objectStore.get(storageKey);
      getReq.onerror = () =>
        abortWith(getReq.error ?? new Error("No se pudo leer el libro en IndexedDB."));
      getReq.onsuccess = () => {
        try {
          if (!isWriteAllowed(options)) {
            updatedBook = null;
            return;
          }
          const raw = getReq.result as StoredLocalBook | undefined;
          if (!raw) {
            updatedBook = null;
            return;
          }
          if (raw.accountId && raw.accountId !== ownerId) {
            updatedBook = null;
            return;
          }
          const current = toPublicBook(raw);
          const next = transform(current);
          if (!next) {
            updatedBook = null;
            return;
          }
          updatedBook = next;
          const putReq = objectStore.put(
            { ...next, accountId: ownerId } satisfies StoredLocalBook,
            storageKey,
          );
          putReq.onerror = () =>
            abortWith(
              putReq.error ??
                new Error("No se pudieron guardar los cambios en IndexedDB."),
            );
        } catch (err) {
          abortWith(err);
        }
      };
    } catch (err) {
      abortWith(err);
    }
  });
}

async function mutateBookViaLocalforage(
  ownerId: string,
  id: string,
  transform: (current: LocalBook) => LocalBook | null,
  options?: LibraryWriteOptions,
): Promise<LocalBook | null> {
  const current = await getBook(ownerId, id);
  if (!current || !isWriteAllowed(options)) return null;
  const next = transform(current);
  if (!next || !isWriteAllowed(options)) return null;
  await booksStore.setItem<StoredLocalBook>(scopedLibraryKey(ownerId, id), {
    ...next,
    accountId: ownerId,
  });
  return next;
}

/**
 * Ejecuta lectura + mezcla de parche + escritura en una única transacción
 * `readwrite` de IndexedDB para evitar sobrescrituras entre pestañas (AUD-07-04)
 * y poder iniciar el volcado de inmediato al cerrar o recargar (AUD-07-03).
 */
function mutateBookAtomically(
  accountId: string | null | undefined,
  id: string,
  transform: (current: LocalBook) => LocalBook | null,
  options?: LibraryWriteOptions,
): Promise<LocalBook | null> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id || !isWriteAllowed(options)) {
    return Promise.resolve(null);
  }
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return mutateBookViaLocalforage(ownerId, id, transform, options);
  }

  if (
    cachedLibraryDb &&
    cachedLibraryDb.objectStoreNames.contains(BOOKS_STORE_NAME)
  ) {
    try {
      return executeAtomicBookTransaction(
        cachedLibraryDb,
        ownerId,
        id,
        transform,
        options,
      );
    } catch (err) {
      const isClosedDb =
        err instanceof DOMException && err.name === "InvalidStateError";
      if (!isClosedDb) {
        return Promise.reject(
          err instanceof Error ? err : new Error(String(err)),
        );
      }
      detachCachedLibraryDb();
    }
  }

  return (async () => {
    await booksStore.ready();
    if (booksStore.driver() !== localforage.INDEXEDDB) {
      return mutateBookViaLocalforage(ownerId, id, transform, options);
    }
    const db = await openLibraryIdb();
    return executeAtomicBookTransaction(db, ownerId, id, transform, options);
  })();
}

export async function getBook(
  accountId: string | null | undefined,
  id: string,
): Promise<LocalBook | null> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id || preferences(ownerId).materials?.["pdf:" + id]?.deleted) return null;
  const value = await booksStore.getItem<StoredLocalBook>(scopedLibraryKey(ownerId, id));
  if (!value) return null;
  if (value.accountId && value.accountId !== ownerId) return null;
  warmLibraryIdb();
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

export function updateBook(
  accountId: string | null | undefined,
  id: string,
  patch: Partial<Omit<LocalBook, "id" | "updatedAt">>,
  options?: LibraryWriteOptions,
): Promise<LocalBook | null> {
  return mutateBookAtomically(
    accountId,
    id,
    (current) => ({
      ...current,
      ...patch,
      id,
      updatedAt: Date.now(),
    }),
    options,
  );
}

/**
 * Cambia de sección sin tocar `updatedAt`: mover un PDF no debe reordenar la
 * biblioteca ni falsear el orden por última lectura.
 */
export function updateBookCategory(
  accountId: string | null | undefined,
  id: string,
  category: LibraryCategoryId,
  options?: LibraryWriteOptions,
): Promise<LocalBook | null> {
  const normalized = normalizeCategory(category);
  return mutateBookAtomically(
    accountId,
    id,
    (current) => ({ ...current, category: normalized, id }),
    options,
  );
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
  notifyCatalogChanged();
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
  await mutateBookAtomically(
    accountId,
    id,
    (current) => ({
      ...current,
      lastOpenedAt: Date.now(),
    }),
    options,
  );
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
  const hidden = preferences(ownerId).materials;
  await booksStore.iterate<StoredLocalBook, void>((value, key) => {
    if (!key.startsWith(prefix) || !value) return;
    if (hidden?.["pdf:" + value.id]?.deleted) return;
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
