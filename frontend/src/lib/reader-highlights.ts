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

export type HighlightStorageErrorCode =
  | "corrupted"
  | "quota"
  | "unavailable"
  | "invalid_input";

export interface SaveHighlightsResult {
  ok: boolean;
  errorCode?: HighlightStorageErrorCode;
  error?: string;
  marks?: ReaderHighlight[];
}

export interface LoadHighlightsResult {
  highlights: ReaderHighlight[];
  corrupted: boolean;
  errorCode?: HighlightStorageErrorCode;
  error?: string;
}

export type HighlightChangeOp =
  | { type: "add"; mark: ReaderHighlight }
  | { type: "remove"; id: string };

const STORAGE_KEY_PREFIX = "autopilot_reader_highlights_v2:";

const CORRUPTED_STORE_ERROR =
  "Los subrayados guardados en este dispositivo están dañados. No se sobrescribieron para evitar perder los de otros libros.";
const QUOTA_ERROR =
  "No hay espacio suficiente en el almacenamiento local para guardar los subrayados.";
const UNAVAILABLE_ERROR =
  "No se pudieron guardar los subrayados en el almacenamiento local.";

type HighlightStore = Record<string, ReaderHighlight[]>;

type ReadStoreResult =
  | { ok: true; store: HighlightStore }
  | { ok: false; errorCode: "corrupted" | "unavailable"; error: string };

function normalizeAccountId(accountId: string | null | undefined): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function readerHighlightsStorageKey(accountId: string): string {
  return `${STORAGE_KEY_PREFIX}${encodeURIComponent(accountId)}`;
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

function sanitizeHighlights(value: unknown): ReaderHighlight[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (mark): mark is ReaderHighlight =>
      Boolean(mark) &&
      typeof mark === "object" &&
      typeof (mark as ReaderHighlight).id === "string" &&
      Number.isFinite((mark as ReaderHighlight).page) &&
      Array.isArray((mark as ReaderHighlight).rects) &&
      (mark as ReaderHighlight).rects.length > 0,
  );
}

function readStoreStrict(accountId: string): ReadStoreResult {
  if (typeof window === "undefined") {
    return { ok: false, errorCode: "unavailable", error: UNAVAILABLE_ERROR };
  }
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(readerHighlightsStorageKey(accountId));
  } catch {
    return { ok: false, errorCode: "unavailable", error: UNAVAILABLE_ERROR };
  }
  if (raw === null || raw.trim() === "") {
    return { ok: true, store: {} };
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isPlainRecord(parsed)) {
      return { ok: false, errorCode: "corrupted", error: CORRUPTED_STORE_ERROR };
    }
    return { ok: true, store: parsed as HighlightStore };
  } catch {
    return { ok: false, errorCode: "corrupted", error: CORRUPTED_STORE_ERROR };
  }
}

function writeStoreStrict(accountId: string, store: HighlightStore): SaveHighlightsResult {
  if (typeof window === "undefined") {
    return { ok: false, errorCode: "unavailable", error: UNAVAILABLE_ERROR };
  }
  try {
    const key = readerHighlightsStorageKey(accountId);
    if (Object.keys(store).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(store));
    }
    return { ok: true };
  } catch (caught) {
    if (isQuotaExceededError(caught)) {
      return { ok: false, errorCode: "quota", error: QUOTA_ERROR };
    }
    return { ok: false, errorCode: "unavailable", error: UNAVAILABLE_ERROR };
  }
}

export function loadHighlightsWithStatus(
  accountId: string | null | undefined,
  bookId: string,
): LoadHighlightsResult {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !bookId) {
    return { highlights: [], corrupted: false };
  }
  const result = readStoreStrict(ownerId);
  if (!result.ok) {
    return {
      highlights: [],
      corrupted: result.errorCode === "corrupted",
      errorCode: result.errorCode,
      error: result.error,
    };
  }
  return {
    highlights: sanitizeHighlights(result.store[bookId]),
    corrupted: false,
  };
}

export function loadHighlights(
  accountId: string | null | undefined,
  bookId: string,
): ReaderHighlight[] {
  return loadHighlightsWithStatus(accountId, bookId).highlights;
}

export function saveHighlights(
  accountId: string | null | undefined,
  bookId: string,
  highlights: ReaderHighlight[],
): SaveHighlightsResult {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !bookId) {
    return {
      ok: false,
      errorCode: "invalid_input",
      error: "No se pudo identificar la cuenta o el libro para guardar los subrayados.",
    };
  }
  const existing = readStoreStrict(ownerId);
  if (!existing.ok) {
    // Nunca sobrescribir un almacenamiento corrupto: preserva los datos de otros libros.
    return {
      ok: false,
      errorCode: existing.errorCode,
      error: existing.error,
    };
  }
  const nextStore: HighlightStore = { ...existing.store };
  if (highlights.length > 0) nextStore[bookId] = highlights;
  else delete nextStore[bookId];
  const written = writeStoreStrict(ownerId, nextStore);
  if (!written.ok) return written;
  return { ok: true, marks: highlights };
}

/**
 * Aplica operaciones incrementales (añadir/eliminar subrayados) sobre la lectura
 * más reciente de `localStorage` para evitar que dos pestañas sobre el mismo
 * PDF sobrescriban mutuamente sus subrayados (AUD-07-04).
 */
export function applyHighlightChanges(
  accountId: string | null | undefined,
  bookId: string,
  ops: HighlightChangeOp[],
): SaveHighlightsResult {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !bookId) {
    return {
      ok: false,
      errorCode: "invalid_input",
      error: "No se pudo identificar la cuenta o el libro para guardar los subrayados.",
    };
  }
  const existing = readStoreStrict(ownerId);
  if (!existing.ok) {
    return {
      ok: false,
      errorCode: existing.errorCode,
      error: existing.error,
    };
  }
  let nextMarks = sanitizeHighlights(existing.store[bookId]);
  for (const op of ops) {
    if (op.type === "add") {
      if (!nextMarks.some((mark) => mark.id === op.mark.id)) {
        nextMarks = [...nextMarks, op.mark];
      }
    } else if (op.type === "remove") {
      nextMarks = nextMarks.filter((mark) => mark.id !== op.id);
    }
  }
  const nextStore: HighlightStore = { ...existing.store };
  if (nextMarks.length > 0) nextStore[bookId] = nextMarks;
  else delete nextStore[bookId];
  const written = writeStoreStrict(ownerId, nextStore);
  if (!written.ok) return written;
  return { ok: true, marks: nextMarks };
}

export function deleteHighlights(
  accountId: string | null | undefined,
  bookId: string,
): SaveHighlightsResult {
  return saveHighlights(accountId, bookId, []);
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
