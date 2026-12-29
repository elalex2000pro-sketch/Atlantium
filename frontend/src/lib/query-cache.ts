// Caché de lecturas L1 (memoria síncrona, 0 ms) + L2 (IndexedDB en local-cache.ts).
//
// Permite pintar vistas de forma instantánea al navegar entre apartados o al
// abrir la app sin conexión, mientras revalida en segundo plano y deduplica
// peticiones GET concurrentes al mismo endpoint.
//
// Todas las entradas están aisladas estrictamente por `accountId`.

import {
  cacheApiResponse,
  deleteCachedApiResponse,
  deleteCachedApiResponsesByPrefix,
  readCachedApiResponse,
} from "@/lib/local-cache";

export interface QueryCacheEntry<T = unknown> {
  data: T;
  updatedAt: number;
  stale: boolean;
}

type QueryListener = (path: string) => void;

// L1: accountId -> (path -> entry)
const memoryCache = new Map<string, Map<string, QueryCacheEntry>>();
// Peticiones GET en vuelo deduplicadas: `${accountId}::${path}` -> Promise
const inFlightRequests = new Map<string, Promise<unknown>>();
// Suscriptores a cambios de caché (optimistas, respuestas frescas o invalidaciones)
const listeners = new Set<QueryListener>();

let activeAccountResolver: () => string | null = () => null;
let sessionValidator: (accountId: string) => boolean = () => true;

export function configureQueryCacheSession(options: {
  getAccountId: () => string | null;
  isAccountCurrent: (accountId: string) => boolean;
}): void {
  activeAccountResolver = options.getAccountId;
  sessionValidator = options.isAccountCurrent;
}

function accountBucket(accountId: string, create = false): Map<string, QueryCacheEntry> | null {
  let bucket = memoryCache.get(accountId);
  if (!bucket && create) {
    bucket = new Map<string, QueryCacheEntry>();
    memoryCache.set(accountId, bucket);
  }
  return bucket ?? null;
}

function notify(path: string): void {
  for (const listener of listeners) {
    try {
      listener(path);
    } catch {
      // Un fallo en un suscriptor no debe interrumpir al resto.
    }
  }
}

export function subscribeQueryCache(listener: QueryListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Lectura síncrona desde L1 (0 ms). Devuelve `null` si no existe o no hay sesión.
 */
export function readQuerySync<T>(path: string, accountId?: string | null): T | null {
  const owner = accountId ?? activeAccountResolver();
  if (!owner) return null;
  const entry = accountBucket(owner)?.get(path);
  return entry ? (entry.data as T) : null;
}

export function readQueryMeta(
  path: string,
  accountId?: string | null,
): { updatedAt: number; stale: boolean } | null {
  const owner = accountId ?? activeAccountResolver();
  if (!owner) return null;
  const entry = accountBucket(owner)?.get(path);
  return entry ? { updatedAt: entry.updatedAt, stale: entry.stale } : null;
}

/**
 * Guarda una respuesta en L1 inmediatamente y la persiste en L2 (IndexedDB) si
 * `persist` es true.
 */
export function writeQueryCache<T>(
  path: string,
  data: T,
  accountId?: string | null,
  options: { persist?: boolean; stale?: boolean; updatedAt?: number } = {},
): void {
  const owner = accountId ?? activeAccountResolver();
  if (!owner || !sessionValidator(owner)) return;
  const bucket = accountBucket(owner, true)!;
  bucket.set(path, {
    data,
    updatedAt: options.updatedAt ?? Date.now(),
    stale: options.stale ?? false,
  });
  notify(path);

  if (options.persist !== false) {
    void cacheApiResponse(path, data, owner, () => sessionValidator(owner));
  }
}

/**
 * Actualiza una entrada en caché de forma optimista (L1 + L2) usando una
 * función de transformación sobre el valor actual.
 */
export function updateQueryCache<T>(
  path: string,
  updater: (current: T | null) => T | null,
  accountId?: string | null,
): T | null {
  const owner = accountId ?? activeAccountResolver();
  if (!owner || !sessionValidator(owner)) return null;
  const current = readQuerySync<T>(path, owner);
  const next = updater(current);
  if (next === null) {
    accountBucket(owner)?.delete(path);
    void deleteCachedApiResponse(path, owner);
    notify(path);
    return null;
  }
  writeQueryCache(path, next, owner, { persist: true, stale: false });
  return next;
}

/**
 * Hidrata una ruta desde L1 o, si no está en memoria (arranque en frío), desde
 * L2 (IndexedDB). No hace peticiones de red.
 */
export async function hydrateQuery<T>(
  path: string,
  accountId?: string | null,
): Promise<T | null> {
  const owner = accountId ?? activeAccountResolver();
  if (!owner || !sessionValidator(owner)) return null;
  const bucket = accountBucket(owner);
  if (bucket?.has(path)) return bucket.get(path)!.data as T;

  const cached = await readCachedApiResponse<T>(path, owner);
  if (!cached || !sessionValidator(owner)) return null;

  // Si mientras esperábamos a IndexedDB ya llegó un valor más fresco a L1, lo conservamos.
  const latestBucket = accountBucket(owner);
  if (latestBucket?.has(path)) return latestBucket.get(path)!.data as T;

  const savedAt = Date.parse(cached.savedAt);
  writeQueryCache(path, cached.data, owner, {
    persist: false,
    stale: true,
    updatedAt: Number.isFinite(savedAt) ? savedAt : Date.now(),
  });
  return cached.data;
}

/**
 * Deduplica peticiones GET concurrentes al mismo `(accountId, path)`.
 */
export function dedupeQueryRequest<T>(
  accountId: string,
  path: string,
  fetcher: () => Promise<T>,
): Promise<T> {
  const key = `${accountId}::${path}`;
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;

  const promise = fetcher().finally(() => {
    if (inFlightRequests.get(key) === promise) {
      inFlightRequests.delete(key);
    }
  });
  inFlightRequests.set(key, promise);
  return promise;
}

/**
 * Marca entradas como obsoletas (`stale: true`) para que la siguiente lectura
 * revalide en segundo plano. Si `drop` es true, también borra L1 y L2.
 */
export function invalidateQueryPrefix(
  prefix: string,
  options: { accountId?: string | null; drop?: boolean } = {},
): void {
  const owner = options.accountId ?? activeAccountResolver();
  if (!owner) return;
  const bucket = accountBucket(owner);
  if (bucket) {
    for (const [key, entry] of bucket.entries()) {
      if (key.startsWith(prefix)) {
        if (options.drop) {
          bucket.delete(key);
        } else {
          entry.stale = true;
        }
        notify(key);
      }
    }
  }
  if (options.drop) {
    void deleteCachedApiResponsesByPrefix(prefix, owner);
  }
}

/**
 * Elimina completamente la caché L1 de una cuenta (o de todas si no se indica).
 * Se llama al cerrar sesión o al detectar un cambio de cuenta.
 */
export function clearMemoryQueryCache(accountId?: string | null): void {
  if (accountId) {
    memoryCache.delete(accountId);
    const prefix = `${accountId}::`;
    for (const key of inFlightRequests.keys()) {
      if (key.startsWith(prefix)) inFlightRequests.delete(key);
    }
  } else {
    memoryCache.clear();
    inFlightRequests.clear();
  }
  notify("*");
}
