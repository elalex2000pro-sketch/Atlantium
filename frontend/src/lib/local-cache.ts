// Cache local (IndexedDB) para que la app instalada siga teniendo tus datos a mano.
//
// No sustituye al servidor: guarda una copia de las respuestas que ya has
// consultado. La caché de respuestas se borra al cerrar sesión o desde Ajustes.
// Los borradores pendientes usan almacenamiento separado por cuenta.

const DB_NAME = "academic-autopilot-local";
const DB_VERSION = 1;
const RESPONSES = "responses";
const DRAFTS = "drafts"; // Registros antiguos sin cuenta identificable.
const NOTEBOOK_DRAFT_DB = "academic-autopilot-notebook-drafts";
const PENDING_NOTEBOOKS = "pending";

export const LOCAL_CACHE_EVENT = "autopilot-local-cache";

export interface CachedResponse<T = unknown> {
  path: string;
  accountId: string;
  data: T;
  savedAt: string;
}

export interface NotebookDraft {
  accountId: string;
  notebookId: string;
  version: string;
  baseUpdatedAt: string;
  title: string;
  color: string;
  content: string;
}

export type NotebookDraftContent = Pick<NotebookDraft, "title" | "color" | "content">;

export interface LocalCacheStats {
  entries: number;
  drafts: number;
  lastSavedAt: string | null;
  usageBytes: number | null;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;
let draftDbPromise: Promise<IDBDatabase | null> | null = null;
const pendingDrafts = new Map<string, { draft: NotebookDraft; persisted: boolean }>();
const persistedVersions = new Map<string, string>();

function openDraftDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!draftDbPromise) {
    draftDbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const request = indexedDB.open(NOTEBOOK_DRAFT_DB, 1);
        request.onupgradeneeded = () => {
          request.result.createObjectStore(PENDING_NOTEBOOKS, {
            keyPath: ["accountId", "notebookId"],
          }).createIndex("account", "accountId");
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    }).then((db) => {
      if (!db) draftDbPromise = null;
      return db;
    });
  }
  return draftDbPromise;
}

function draftKey(accountId: string, notebookId: string): string {
  return JSON.stringify([accountId, notebookId]);
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(RESPONSES)) {
          db.createObjectStore(RESPONSES, { keyPath: "path" });
        }
        if (!db.objectStoreNames.contains(DRAFTS)) {
          db.createObjectStore(DRAFTS, { keyPath: "id" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  }).then((db) => {
    if (!db) dbPromise = null;
    return db;
  });
  return dbPromise;
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function cacheApiResponse<T>(
  path: string,
  data: T,
  accountId: string,
  sessionIsCurrent: () => boolean,
): Promise<boolean> {
  const db = await openDatabase();
  if (!db || !accountId || !sessionIsCurrent()) return false;
  try {
    const tx = db.transaction(RESPONSES, "readwrite");
    tx.objectStore(RESPONSES).put({
      path,
      accountId,
      data,
      savedAt: new Date().toISOString(),
    } satisfies CachedResponse<T>);
    await transactionDone(tx);
    return sessionIsCurrent();
  } catch {
    return false;
  }
}

export async function readCachedApiResponse<T>(
  path: string,
  accountId: string,
): Promise<CachedResponse<T> | null> {
  const db = await openDatabase();
  if (!db) return null;
  try {
    const tx = db.transaction(RESPONSES, "readonly");
    const request = tx.objectStore(RESPONSES).get(path);
    const value = await new Promise<CachedResponse<T> | undefined>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as CachedResponse<T> | undefined);
      request.onerror = () => reject(request.error);
    });
    // Las respuestas antiguas sin propietario se renovarán al conectar.
    return accountId && value?.accountId === accountId ? value : null;
  } catch {
    return null;
  }
}

export function rememberNotebookDraft(
  accountId: string,
  notebookId: string,
  content: NotebookDraftContent,
  baseUpdatedAt: string,
): NotebookDraft {
  const draft: NotebookDraft = {
    ...content,
    accountId,
    notebookId,
    baseUpdatedAt,
    version: crypto.randomUUID(),
  };
  pendingDrafts.set(draftKey(accountId, notebookId), { draft, persisted: false });
  return draft;
}

export async function persistNotebookDraft(draft: NotebookDraft): Promise<boolean> {
  const key = draftKey(draft.accountId, draft.notebookId);
  const db = await openDraftDatabase();
  const pending = pendingDrafts.get(key);
  if (!db || pending?.draft !== draft) return false;
  if (pending.persisted) return true;
  try {
    const tx = db.transaction(PENDING_NOTEBOOKS, "readwrite");
    tx.objectStore(PENDING_NOTEBOOKS).put(draft);
    await transactionDone(tx);
    pending.persisted = true;
    persistedVersions.set(key, draft.version);
    return true;
  } catch {
    return false;
  }
}

export async function getNotebookDraft(accountId: string, notebookId: string) {
  const key = draftKey(accountId, notebookId);
  const db = await openDraftDatabase();
  const inMemory = pendingDrafts.get(key);
  if (inMemory) return inMemory;
  if (!db) return null;
  try {
    const tx = db.transaction(PENDING_NOTEBOOKS, "readonly");
    const request = tx.objectStore(PENDING_NOTEBOOKS).get([accountId, notebookId]);
    const draft = await new Promise<NotebookDraft | undefined>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as NotebookDraft | undefined);
      request.onerror = () => reject(request.error);
    });
    const latest = pendingDrafts.get(key);
    if (latest) return latest;
    if (!draft) return null;
    const saved = { draft, persisted: true };
    pendingDrafts.set(key, saved);
    persistedVersions.set(key, draft.version);
    return saved;
  } catch {
    return pendingDrafts.get(key) ?? null;
  }
}

export function isNotebookDraftPersisted(draft: NotebookDraft): boolean {
  return persistedVersions.get(draftKey(draft.accountId, draft.notebookId)) === draft.version;
}

export async function deleteNotebookDraft(
  accountId: string,
  notebookId: string,
  expectedVersion?: string,
): Promise<void> {
  const key = draftKey(accountId, notebookId);
  const pending = pendingDrafts.get(key);
  const isCurrent = !expectedVersion || pending?.draft.version === expectedVersion;
  const previous = isCurrent ? persistedVersions.get(key) : undefined;
  if (isCurrent) pendingDrafts.delete(key);

  const db = await openDraftDatabase();
  if (!db) return;
  try {
    const tx = db.transaction(PENDING_NOTEBOOKS, "readwrite");
    const store = tx.objectStore(PENDING_NOTEBOOKS);
    const storageKey = [accountId, notebookId];
    if (expectedVersion) {
      const current = store.get(storageKey);
      current.onsuccess = () => {
        const version = current.result?.version;
        if (version && (version === expectedVersion || version === previous)) store.delete(storageKey);
      };
    } else {
      store.delete(storageKey);
    }
    await transactionDone(tx);
    if (isCurrent && persistedVersions.get(key) === previous) persistedVersions.delete(key);
  } catch {
    // Conservamos la copia hasta el siguiente acceso.
  }
}

/**
 * Borra una respuesta cacheada concreta. Si se indica `accountId`, solo borra
 * la entrada cuando pertenece a esa cuenta para evitar afectar a otras sesiones.
 */
export async function deleteCachedApiResponse(path: string, accountId?: string): Promise<void> {
  const db = await openDatabase();
  if (!db) return;
  try {
    const tx = db.transaction(RESPONSES, "readwrite");
    const store = tx.objectStore(RESPONSES);
    if (accountId) {
      const request = store.get(path);
      request.onsuccess = () => {
        const value = request.result as CachedResponse | undefined;
        if (value?.accountId === accountId) store.delete(path);
      };
    } else {
      store.delete(path);
    }
    await transactionDone(tx);
  } catch {
    // La app sigue funcionando aunque IndexedDB no esté disponible.
  }
}

/**
 * Borra todas las respuestas cacheadas cuya ruta empiece por `prefix`.
 * Si se indica `accountId`, solo borra las entradas pertenecientes a esa cuenta.
 */
export async function deleteCachedApiResponsesByPrefix(
  prefix: string,
  accountId?: string,
): Promise<void> {
  const db = await openDatabase();
  if (!db) return;
  try {
    const tx = db.transaction(RESPONSES, "readwrite");
    const store = tx.objectStore(RESPONSES);
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const value = cursor.value as CachedResponse | undefined;
      const matchesAccount = !accountId || value?.accountId === accountId;
      if (String(cursor.key).startsWith(prefix) && matchesAccount) cursor.delete();
      cursor.continue();
    };
    await transactionDone(tx);
  } catch {
    // La app sigue funcionando aunque IndexedDB no esté disponible.
  }
}

// Se recorre solo al consultar Ajustes o gestionar la copia, nunca al arrancar.
// El cursor evita cargar a la vez el contenido de todos los cuadernos.
async function accountResponses(db: IDBDatabase, accountId: string, remove = false) {
  const tx = db.transaction(RESPONSES, remove ? "readwrite" : "readonly");
  let entries = 0;
  let lastSavedAt: string | null = null;
  const request = tx.objectStore(RESPONSES).openCursor();
  request.onsuccess = () => {
    const row = request.result;
    if (!row) return;
    const value: CachedResponse = row.value;
    if (value?.accountId === accountId) {
      entries++;
      if (value.savedAt && (!lastSavedAt || value.savedAt > lastSavedAt)) lastSavedAt = value.savedAt;
      if (remove) row.delete();
    }
    row.continue();
  };
  await transactionDone(tx);
  return { entries, lastSavedAt };
}

export async function clearSessionCache(accountId?: string): Promise<boolean> {
  try {
    const db = await openDatabase();
    if (!db) return false;
    if (accountId) {
      await accountResponses(db, accountId, true);
    } else {
      const tx = db.transaction(RESPONSES, "readwrite");
      tx.objectStore(RESPONSES).clear();
      await transactionDone(tx);
    }
    return true;
  } catch {
    // El cierre de sesión puede continuar aunque se deniegue la escritura.
    return false;
  } finally {
    try {
      // Sello global antiguo. La fecha actual se obtiene de las respuestas del titular.
      window.localStorage.removeItem("autopilot_local_backup_at");
    } catch {
      // localStorage puede estar restringido.
    }
  }
}

export async function getLocalCacheStats(accountId?: string): Promise<LocalCacheStats> {
  const empty: LocalCacheStats = {
    entries: 0,
    drafts: 0,
    lastSavedAt: null,
    usageBytes: null,
  };
  const db = await openDatabase();
  if (!accountId) return empty;

  try {
    const count = (request: IDBRequest<number>) => new Promise<number>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const { entries, lastSavedAt } = db
      ? await accountResponses(db, accountId)
      : empty;
    const draftDb = await openDraftDatabase();
    const draftCount = draftDb
      ? await count(draftDb.transaction(PENDING_NOTEBOOKS).objectStore(PENDING_NOTEBOOKS)
          .index("account").count(accountId))
      : 0;

    let usageBytes: number | null = null;
    if (navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate().catch(() => null);
      usageBytes = estimate?.usage ?? null;
    }
    return {
      entries,
      drafts: draftCount,
      lastSavedAt,
      usageBytes,
    };
  } catch {
    return empty;
  }
}

// Pide al navegador que no borre estos datos automaticamente cuando el disco
// esta lleno. Es especialmente util en la app instalada.
export async function requestPersistentLocalStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
