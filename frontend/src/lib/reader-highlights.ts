/**
 * Subrayados del lector de PDF aislados por cuenta (AUD-04 fase A).
 *
 * Cada subrayado guarda rectángulos normalizados (0-1) respecto a la caja de
 * su página, así el resaltado se dibuja igual con cualquier zoom o ancho. Se
 * guardan en `localStorage` bajo una clave por cuenta (`accountId`) y libro:
 * los PDF viven en IndexedDB y sus anotaciones no necesitan tocar el backend.
 *
 * Los subrayados antiguos sin propietario permanecen intactos en
 * `autopilot_reader_highlights_v1` (nunca se leen ni se asignan de forma
 * automática). Una futura recuperación segura podrá copiar solo las entradas
 * correspondientes a los libros que el usuario decida recuperar explícitamente.
 */
export interface ReaderHighlightRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ReaderHighlight {
  id: string;
  page: number;
  rects: ReaderHighlightRect[];
  createdAt: number;
}

const STORAGE_KEY_PREFIX = "autopilot_reader_highlights_v2:";

type HighlightStore = Record<string, ReaderHighlight[]>;

function normalizeAccountId(accountId: string | null | undefined): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function readerHighlightsStorageKey(accountId: string): string {
  return `${STORAGE_KEY_PREFIX}${encodeURIComponent(accountId)}`;
}

function readStore(accountId: string): HighlightStore {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(readerHighlightsStorageKey(accountId));
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as HighlightStore) : {};
  } catch {
    return {};
  }
}

function writeStore(accountId: string, store: HighlightStore): void {
  if (typeof window === "undefined") return;
  try {
    const key = readerHighlightsStorageKey(accountId);
    if (Object.keys(store).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(store));
    }
  } catch {
    // Sin espacio o en modo privado: el subrayado sigue visible en memoria.
  }
}

export function loadHighlights(
  accountId: string | null | undefined,
  bookId: string,
): ReaderHighlight[] {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !bookId) return [];
  const stored = readStore(ownerId)[bookId];
  if (!Array.isArray(stored)) return [];
  return stored.filter(
    (mark) =>
      mark &&
      typeof mark.id === "string" &&
      Number.isFinite(mark.page) &&
      Array.isArray(mark.rects) &&
      mark.rects.length > 0,
  );
}

export function saveHighlights(
  accountId: string | null | undefined,
  bookId: string,
  highlights: ReaderHighlight[],
): void {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !bookId) return;
  const store = readStore(ownerId);
  if (highlights.length > 0) store[bookId] = highlights;
  else delete store[bookId];
  writeStore(ownerId, store);
}

export function deleteHighlights(
  accountId: string | null | undefined,
  bookId: string,
): void {
  saveHighlights(accountId, bookId, []);
}

/**
 * Comprueba de solo lectura si existen subrayados antiguos sin propietario en
 * `autopilot_reader_highlights_v1`. Devuelve solo un booleano sin exponer datos.
 */
export function hasLegacyHighlights(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem("autopilot_reader_highlights_v1");
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return false;
    return Object.values(parsed as Record<string, unknown>).some(
      (value) => Array.isArray(value) && value.length > 0,
    );
  } catch {
    return false;
  }
}
