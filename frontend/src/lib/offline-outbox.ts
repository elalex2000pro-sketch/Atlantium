// Cola persistente de mutaciones offline (outbox) aislada por cuenta.
//
// Cuando el usuario crea, edita, completa o elimina tareas, fechas, notas,
// asignaturas, bloques de estudio o sesiones de enfoque sin conexión (o con
// el backend temporalmente caído 502/503/504), la operación se aplica al
// instante en la caché local y se encola aquí. Al recuperar internet, se drena
// en orden FIFO y se reconcilian los IDs temporales (`offline-*`).

export const OFFLINE_OUTBOX_DB = "atlantium-offline-outbox";
export const OFFLINE_OUTBOX_STORE = "mutations";
export const OFFLINE_OUTBOX_EVENT = "atlantium:offline-outbox";
export const TEMP_ID_PREFIX = "offline-";

export type OutboxEntityKind =
  | "task"
  | "important_date"
  | "grade"
  | "course"
  | "schedule_block"
  | "focus_session";

export interface OutboxMutation {
  id: string;
  seq: number;
  accountId: string;
  kind: OutboxEntityKind;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  body?: string;
  tempId?: string;
  targetTempId?: string;
  createdAt: string;
  attempts: number;
}

export interface OfflineOutboxState {
  pendingCount: number;
  syncing: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface OutboxExecutorResult {
  ok: boolean;
  status: number;
  data?: unknown;
  retryable?: boolean;
  errorMessage?: string;
}

type OutboxExecutor = (mutation: OutboxMutation) => Promise<OutboxExecutorResult>;
type OnSyncedCallback = (accountId: string, syncedKinds: OutboxEntityKind[]) => void;

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoryFallback = new Map<string, OutboxMutation[]>();
let nextSeq = Date.now();

let executorFn: OutboxExecutor | null = null;
let onSyncedFn: OnSyncedCallback | null = null;
let activeAccountFn: () => string | null = () => null;
let isFlushing = false;
let lastSyncedAt: string | null = null;
let lastError: string | null = null;
let cachedPendingCounts = new Map<string, number>();
let listenersAttached = false;

export function isTempOfflineId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(TEMP_ID_PREFIX);
}

export function createTempOfflineId(): string {
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `${TEMP_ID_PREFIX}${random}`;
}

function openOutboxDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = indexedDB.open(OFFLINE_OUTBOX_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(OFFLINE_OUTBOX_STORE)) {
          const store = db.createObjectStore(OFFLINE_OUTBOX_STORE, { keyPath: "id" });
          store.createIndex("accountId", "accountId", { unique: false });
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

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function emitOutboxState(accountId?: string | null): void {
  if (typeof window === "undefined") return;
  const owner = accountId ?? activeAccountFn();
  const state = getOfflineOutboxSnapshot(owner);
  window.dispatchEvent(new CustomEvent(OFFLINE_OUTBOX_EVENT, { detail: state }));
}

export function getOfflineOutboxSnapshot(accountId?: string | null): OfflineOutboxState {
  const owner = accountId ?? activeAccountFn();
  return {
    pendingCount: owner ? (cachedPendingCounts.get(owner) ?? 0) : 0,
    syncing: isFlushing,
    lastSyncedAt,
    lastError,
  };
}

export async function listOutboxMutations(accountId: string): Promise<OutboxMutation[]> {
  if (!accountId) return [];
  const db = await openOutboxDb();
  if (!db) {
    const list = [...(memoryFallback.get(accountId) ?? [])].sort((a, b) => a.seq - b.seq);
    cachedPendingCounts.set(accountId, list.length);
    return list;
  }
  try {
    const tx = db.transaction(OFFLINE_OUTBOX_STORE, "readonly");
    const index = tx.objectStore(OFFLINE_OUTBOX_STORE).index("accountId");
    const req = index.getAll(IDBKeyRange.only(accountId));
    const items = await new Promise<OutboxMutation[]>((resolve, reject) => {
      req.onsuccess = () => resolve((req.result as OutboxMutation[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    items.sort((a, b) => a.seq - b.seq);
    cachedPendingCounts.set(accountId, items.length);
    return items;
  } catch {
    return [...(memoryFallback.get(accountId) ?? [])].sort((a, b) => a.seq - b.seq);
  }
}

async function saveMutation(mutation: OutboxMutation): Promise<void> {
  const db = await openOutboxDb();
  if (!db) {
    const list = memoryFallback.get(mutation.accountId) ?? [];
    const idx = list.findIndex((item) => item.id === mutation.id);
    if (idx >= 0) list[idx] = mutation;
    else list.push(mutation);
    memoryFallback.set(mutation.accountId, list);
    cachedPendingCounts.set(mutation.accountId, list.length);
    return;
  }
  const tx = db.transaction(OFFLINE_OUTBOX_STORE, "readwrite");
  tx.objectStore(OFFLINE_OUTBOX_STORE).put(mutation);
  await txDone(tx);
  const current = await listOutboxMutations(mutation.accountId);
  cachedPendingCounts.set(mutation.accountId, current.length);
}

async function deleteMutationById(accountId: string, id: string): Promise<void> {
  const db = await openOutboxDb();
  if (!db) {
    const list = (memoryFallback.get(accountId) ?? []).filter((item) => item.id !== id);
    memoryFallback.set(accountId, list);
    cachedPendingCounts.set(accountId, list.length);
    return;
  }
  const tx = db.transaction(OFFLINE_OUTBOX_STORE, "readwrite");
  tx.objectStore(OFFLINE_OUTBOX_STORE).delete(id);
  await txDone(tx);
  const current = await listOutboxMutations(accountId);
  cachedPendingCounts.set(accountId, current.length);
}

/**
 * Encola una mutación offline para la cuenta indicada.
 * Si se elimina una entidad que todavía solo existe como `tempId` en la cola,
 * se compactan/eliminan sus mutaciones pendientes para evitar crear y borrar
 * innecesariamente en el servidor.
 */
export async function enqueueOfflineMutation(
  input: Omit<OutboxMutation, "id" | "seq" | "createdAt" | "attempts">,
): Promise<OutboxMutation | null> {
  if (!input.accountId) return null;

  // Compactación: borrar una entidad creada offline que aún no se ha subido.
  if (input.method === "DELETE" && input.targetTempId && isTempOfflineId(input.targetTempId)) {
    const existing = await listOutboxMutations(input.accountId);
    const matching = existing.filter(
      (item) => item.tempId === input.targetTempId || item.targetTempId === input.targetTempId,
    );
    if (matching.length > 0) {
      for (const item of matching) {
        await deleteMutationById(input.accountId, item.id);
      }
      emitOutboxState(input.accountId);
      return null;
    }
  }

  const mutation: OutboxMutation = {
    ...input,
    id:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `mut-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    seq: ++nextSeq,
    createdAt: new Date().toISOString(),
    attempts: 0,
  };
  await saveMutation(mutation);
  lastError = null;
  emitOutboxState(input.accountId);
  return mutation;
}

export async function clearAccountOutbox(accountId: string): Promise<void> {
  if (!accountId) return;
  const items = await listOutboxMutations(accountId);
  for (const item of items) {
    await deleteMutationById(accountId, item.id);
  }
  memoryFallback.delete(accountId);
  cachedPendingCounts.set(accountId, 0);
  emitOutboxState(accountId);
}

function rewriteTempId(value: string, tempId: string, realId: string): string {
  return value.split(tempId).join(realId);
}

/**
 * Drena la cola FIFO de la cuenta activa cuando hay conexión.
 */
export async function flushOfflineOutbox(accountId?: string | null): Promise<{
  synced: number;
  remaining: number;
  error: string | null;
}> {
  const owner = accountId ?? activeAccountFn();
  if (!owner || !executorFn) {
    return { synced: 0, remaining: 0, error: null };
  }
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const items = await listOutboxMutations(owner);
    emitOutboxState(owner);
    return { synced: 0, remaining: items.length, error: null };
  }
  if (isFlushing) {
    const items = await listOutboxMutations(owner);
    return { synced: 0, remaining: items.length, error: lastError };
  }

  isFlushing = true;
  lastError = null;
  emitOutboxState(owner);

  const idMap = new Map<string, string>();
  const syncedKinds = new Set<OutboxEntityKind>();
  let synced = 0;

  try {
    const queue = await listOutboxMutations(owner);
    for (const rawItem of queue) {
      if (activeAccountFn() && activeAccountFn() !== owner) break;

      // Reescribe referencias a IDs temporales resueltos en iteraciones previas.
      let item = { ...rawItem };
      for (const [tempId, realId] of idMap.entries()) {
        if (item.path.includes(tempId)) {
          item.path = rewriteTempId(item.path, tempId, realId);
        }
        if (item.body && item.body.includes(tempId)) {
          item.body = rewriteTempId(item.body, tempId, realId);
        }
        if (item.targetTempId === tempId) {
          item.targetTempId = undefined;
        }
      }

      const result = await executorFn(item);
      if (result.ok) {
        if (item.tempId && result.data && typeof result.data === "object") {
          const realId = (result.data as { id?: unknown }).id;
          if (typeof realId === "string" && realId.trim()) {
            idMap.set(item.tempId, realId);
          }
        }
        await deleteMutationById(owner, item.id);
        syncedKinds.add(item.kind);
        synced++;
        continue;
      }

      if (result.status === 401) {
        lastError = "Inicia sesión de nuevo para sincronizar tus cambios pendientes.";
        break;
      }

      if (
        result.retryable ||
        result.status === 0 ||
        result.status === 408 ||
        result.status === 429 ||
        result.status >= 500
      ) {
        item.attempts += 1;
        await saveMutation(item);
        lastError = result.errorMessage || "Sin conexión estable; reintentaremos al reconectar.";
        break;
      }

      // Error definitivo del servidor (400/403/404/409/422): descartamos esta
      // mutación concreta para no bloquear el resto de la cola y avisamos.
      await deleteMutationById(owner, item.id);
      lastError = result.errorMessage || `Un cambio local no pudo sincronizarse (error ${result.status}).`;
    }

    if (synced > 0) {
      lastSyncedAt = new Date().toISOString();
      onSyncedFn?.(owner, Array.from(syncedKinds));
    }

    const remainingItems = await listOutboxMutations(owner);
    return {
      synced,
      remaining: remainingItems.length,
      error: lastError,
    };
  } finally {
    isFlushing = false;
    emitOutboxState(owner);
  }
}

export function configureOfflineOutbox(options: {
  getAccountId: () => string | null;
  executor: OutboxExecutor;
  onSynced?: OnSyncedCallback;
}): void {
  activeAccountFn = options.getAccountId;
  executorFn = options.executor;
  onSyncedFn = options.onSynced ?? null;

  const owner = activeAccountFn();
  if (owner) {
    void listOutboxMutations(owner).then(() => emitOutboxState(owner));
  }

  if (typeof window !== "undefined" && !listenersAttached) {
    listenersAttached = true;
    const triggerFlush = () => {
      const currentOwner = activeAccountFn();
      if (!currentOwner) return;
      void flushOfflineOutbox(currentOwner);
    };
    window.addEventListener("online", triggerFlush);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        triggerFlush();
      }
    });
  }
}
