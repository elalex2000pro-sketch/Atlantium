export type StorageKind = "local" | "session";

function getStorage(kind: StorageKind): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return kind === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

export function readStorageString(
  key: string,
  kind: StorageKind = "local",
): string | null {
  const storage = getStorage(kind);
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorageString(
  key: string,
  value: string,
  kind: StorageKind = "local",
): boolean {
  const storage = getStorage(kind);
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStorageKey(key: string, kind: StorageKind = "local"): void {
  const storage = getStorage(kind);
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    // El almacenamiento puede estar bloqueado o no disponible.
  }
}

export function readStorageJson<T>(
  key: string,
  fallback: T,
  kind: StorageKind = "local",
): T {
  const raw = readStorageString(key, kind);
  if (raw === null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStorageJson(
  key: string,
  value: unknown,
  kind: StorageKind = "local",
): boolean {
  try {
    return writeStorageString(key, JSON.stringify(value), kind);
  } catch {
    return false;
  }
}
