"use client";

import { ApiError, api, tokenStore } from "@/lib/api";
import {
  LEGACY_CUSTOM_TIMETABLE_KEY,
  hydrateTimetableCourses,
  saveTimetableCache,
  sortTimetableEntries,
  type TimetableWriteInput,
} from "@/lib/custom-timetable";
import type { TimetableEntry } from "@/lib/types";

/**
 * Gestión de datos locales antiguos sin propietario (AUD-04 fase D).
 *
 * - Detección estrictamente neutra: solo presencia y conteos agregados por
 *   categoría; nunca expone títulos, nombres de archivo, notas ni contenido.
 * - Recuperación selectiva e idempotente exclusiva para `customTimetable`,
 *   validando entrada por entrada contra `courses` y `timetable` reales del
 *   usuario autenticado y conservando `customTimetable` intacto.
 * - Cuarentena permanente por defecto para datos sin propietario demostrable,
 *   con borrado total ciego bajo confirmación explícita del usuario en Ajustes.
 */
export const LEGACY_IDB_NAME = "academic-autopilot";
export const LEGACY_LIBRARY_BOOKS_STORE = "library_books";
export const LEGACY_LIBRARY_FILES_STORE = "library_files";
export const LEGACY_CANVAS_STORE = "infinite_canvas";
export const LEGACY_CANVAS_INDEX_KEY = "autopilot:canvas:index";
export const LEGACY_HIGHLIGHTS_KEY = "autopilot_reader_highlights_v1";
export const LEGACY_DATA_CHANGED_EVENT = "atlantium:legacy-data-changed";

const LEGACY_IDB_STORES = [
  LEGACY_LIBRARY_BOOKS_STORE,
  LEGACY_LIBRARY_FILES_STORE,
  LEGACY_CANVAS_STORE,
] as const;

export interface LegacyDataSummary {
  hasAny: boolean;
  pdfs: number;
  highlights: number;
  canvasBoards: number;
  timetableEntries: number;
  hasLegacyTimetable: boolean;
  timetableCorrupt: boolean;
  highlightsCorrupt: boolean;
}

export interface LegacyTimetableRecoveryOptions {
  /** Debe devolver false si la sesión activa cambió o se cerró en vuelo. */
  isCurrentAccount?: () => boolean;
}

export interface LegacyTimetableRecoveryResult {
  status: "completed" | "empty" | "corrupt" | "aborted" | "error";
  totalRaw: number;
  recovered: number;
  alreadyPresent: number;
  unverifiedQuarantined: number;
  invalidSkipped: number;
  error?: string;
}

export interface LegacyPurgeResult {
  ok: boolean;
  cleared: {
    indexedDb: boolean;
    highlights: boolean;
    timetable: boolean;
  };
  error?: string;
}

interface ParsedLegacyTimetableCandidate {
  id: string | null;
  course_id: string | null;
  title: string | null;
  day_of_week: number;
  start_time: string;
  end_time: string;
  location: string | null;
}

const inFlightRecoveries = new Map<string, Promise<LegacyTimetableRecoveryResult>>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeAccountId(accountId: string | null | undefined): string | null {
  return cleanText(accountId);
}

function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

function normalizeTime(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const sliced = value.trim().slice(0, 5);
  return isTime(sliced) ? sliced : null;
}

function parseLegacyTimetableCandidate(value: unknown): ParsedLegacyTimetableCandidate | null {
  if (!isRecord(value)) return null;

  const day = value.day_of_week;
  if (typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6) {
    return null;
  }

  const start = normalizeTime(value.start_time);
  const end = normalizeTime(value.end_time);
  if (!start || !end || toMinutes(end) <= toMinutes(start)) {
    return null;
  }

  const rawTitle = cleanText(value.title);
  const rawLocation = cleanText(value.location);

  return {
    id: cleanText(value.id),
    course_id: cleanText(value.course_id),
    title: rawTitle ? rawTitle.slice(0, 300) : null,
    day_of_week: day,
    start_time: start,
    end_time: end,
    location: rawLocation ? rawLocation.slice(0, 200) : null,
  };
}

function timetableFingerprint(entry: {
  course_id: string | null;
  title: string | null;
  day_of_week: number;
  start_time: string;
  end_time: string;
  location: string | null;
}): string {
  const norm = (value: string | null | undefined) => (value ?? "").trim().toLowerCase();
  return JSON.stringify([
    entry.day_of_week,
    entry.start_time.slice(0, 5),
    entry.end_time.slice(0, 5),
    norm(entry.course_id),
    norm(entry.title),
    norm(entry.location),
  ]);
}

async function legacyIndexedDbExists(): Promise<boolean> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return false;
  }
  if (typeof indexedDB.databases === "function") {
    try {
      const databases = await indexedDB.databases();
      return databases.some((entry) => entry.name === LEGACY_IDB_NAME);
    } catch {
      // Fallback: intentamos abrir sin crear base nueva.
    }
  }
  return true;
}

/**
 * Abre la base antigua `academic-autopilot` únicamente si ya existe.
 * Si no existe, aborta `onupgradeneeded` para evitar crear una base vacía.
 */
async function openExistingLegacyDb(): Promise<IDBDatabase | null> {
  if (!(await legacyIndexedDbExists())) return null;
  return new Promise<IDBDatabase | null>((resolve) => {
    try {
      let abortedUpgrade = false;
      const request = indexedDB.open(LEGACY_IDB_NAME);
      request.onupgradeneeded = () => {
        abortedUpgrade = true;
        try {
          request.transaction?.abort();
        } catch {
          // Nada que abortar.
        }
      };
      request.onsuccess = () => {
        if (abortedUpgrade) {
          request.result.close();
          resolve(null);
          return;
        }
        resolve(request.result);
      };
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLegacyHighlightsSummary(): { count: number; corrupt: boolean } {
  if (typeof window === "undefined") return { count: 0, corrupt: false };
  try {
    const raw = window.localStorage.getItem(LEGACY_HIGHLIGHTS_KEY);
    if (raw === null) return { count: 0, corrupt: false };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return { count: 0, corrupt: true };
    }
    let count = 0;
    for (const value of Object.values(parsed)) {
      if (Array.isArray(value)) {
        count += value.length;
      }
    }
    return { count, corrupt: false };
  } catch {
    return { count: 0, corrupt: true };
  }
}

function readLegacyTimetableSummary(): {
  count: number;
  hasLegacyTimetable: boolean;
  corrupt: boolean;
} {
  if (typeof window === "undefined") {
    return { count: 0, hasLegacyTimetable: false, corrupt: false };
  }
  try {
    const raw = window.localStorage.getItem(LEGACY_CUSTOM_TIMETABLE_KEY);
    if (raw === null) {
      return { count: 0, hasLegacyTimetable: false, corrupt: false };
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { count: 0, hasLegacyTimetable: true, corrupt: true };
    }
    return {
      count: parsed.length,
      hasLegacyTimetable: parsed.length > 0,
      corrupt: false,
    };
  } catch {
    return { count: 0, hasLegacyTimetable: true, corrupt: true };
  }
}

async function readLegacyIndexedDbCounts(): Promise<{ pdfs: number; canvasBoards: number }> {
  const db = await openExistingLegacyDb();
  if (!db) return { pdfs: 0, canvasBoards: 0 };

  try {
    const presentStores = LEGACY_IDB_STORES.filter((storeName) =>
      db.objectStoreNames.contains(storeName),
    );
    if (presentStores.length === 0) {
      return { pdfs: 0, canvasBoards: 0 };
    }

    const tx = db.transaction(presentStores, "readonly");

    const countStore = (storeName: string): Promise<number> => {
      if (!presentStores.includes(storeName as (typeof LEGACY_IDB_STORES)[number])) {
        return Promise.resolve(0);
      }
      return new Promise<number>((resolve) => {
        try {
          const req = tx.objectStore(storeName).count();
          req.onsuccess = () => resolve(typeof req.result === "number" ? req.result : 0);
          req.onerror = () => resolve(0);
        } catch {
          resolve(0);
        }
      });
    };

    const countCanvasBoards = (): Promise<number> => {
      if (!presentStores.includes(LEGACY_CANVAS_STORE)) {
        return Promise.resolve(0);
      }
      return new Promise<number>((resolve) => {
        try {
          const objectStore = tx.objectStore(LEGACY_CANVAS_STORE);
          const keysReq = objectStore.getAllKeys();
          keysReq.onsuccess = () => {
            const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
            const boardKeys = keys.filter((key) => String(key) !== LEGACY_CANVAS_INDEX_KEY);
            if (boardKeys.length > 0) {
              resolve(boardKeys.length);
              return;
            }
            if (!keys.some((key) => String(key) === LEGACY_CANVAS_INDEX_KEY)) {
              resolve(0);
              return;
            }
            // Solo consultamos la longitud del índice sin leer ni exponer nombres.
            const idxReq = objectStore.get(LEGACY_CANVAS_INDEX_KEY);
            idxReq.onsuccess = () => {
              resolve(Array.isArray(idxReq.result) ? idxReq.result.length : 0);
            };
            idxReq.onerror = () => resolve(0);
          };
          keysReq.onerror = () => resolve(0);
        } catch {
          resolve(0);
        }
      });
    };

    const [booksCount, filesCount, canvasBoards] = await Promise.all([
      countStore(LEGACY_LIBRARY_BOOKS_STORE),
      countStore(LEGACY_LIBRARY_FILES_STORE),
      countCanvasBoards(),
    ]);

    return {
      pdfs: Math.max(booksCount, filesCount),
      canvasBoards,
    };
  } catch {
    return { pdfs: 0, canvasBoards: 0 };
  } finally {
    db.close();
  }
}

/**
 * Lectura neutra y agregada de los almacenes locales heredados.
 * Devuelve únicamente presencia y conteos; nunca expone títulos ni contenido.
 */
export async function getLegacyDataSummary(): Promise<LegacyDataSummary> {
  if (typeof window === "undefined") {
    return {
      hasAny: false,
      pdfs: 0,
      highlights: 0,
      canvasBoards: 0,
      timetableEntries: 0,
      hasLegacyTimetable: false,
      timetableCorrupt: false,
      highlightsCorrupt: false,
    };
  }

  const [{ pdfs, canvasBoards }, highlightsInfo, timetableInfo] = await Promise.all([
    readLegacyIndexedDbCounts(),
    Promise.resolve(readLegacyHighlightsSummary()),
    Promise.resolve(readLegacyTimetableSummary()),
  ]);

  const hasAny =
    pdfs > 0 ||
    highlightsInfo.count > 0 ||
    highlightsInfo.corrupt ||
    canvasBoards > 0 ||
    timetableInfo.hasLegacyTimetable;

  return {
    hasAny,
    pdfs,
    highlights: highlightsInfo.count,
    canvasBoards,
    timetableEntries: timetableInfo.count,
    hasLegacyTimetable: timetableInfo.hasLegacyTimetable,
    timetableCorrupt: timetableInfo.corrupt,
    highlightsCorrupt: highlightsInfo.corrupt,
  };
}

async function runVerifiedLegacyTimetableRecovery(
  ownerId: string,
  options?: LegacyTimetableRecoveryOptions,
): Promise<LegacyTimetableRecoveryResult> {
  const initialToken = tokenStore.get();
  const isSessionActive = (): boolean => {
    if (options?.isCurrentAccount && !options.isCurrentAccount()) return false;
    if (!initialToken || tokenStore.get() !== initialToken) return false;
    return true;
  };

  if (!isSessionActive()) {
    return {
      status: "aborted",
      totalRaw: 0,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
    };
  }

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(LEGACY_CUSTOM_TIMETABLE_KEY);
  } catch {
    return {
      status: "error",
      totalRaw: 0,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
      error: "No se pudo leer el almacenamiento local de este dispositivo.",
    };
  }

  if (raw === null) {
    return {
      status: "empty",
      totalRaw: 0,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      status: "corrupt",
      totalRaw: 0,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
      error: "Los datos del horario antiguo no tienen un formato válido. No se ha modificado ni borrado nada.",
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      status: "corrupt",
      totalRaw: 0,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
      error: "Los datos del horario antiguo no tienen un formato válido. No se ha modificado ni borrado nada.",
    };
  }

  if (parsed.length === 0) {
    return {
      status: "empty",
      totalRaw: 0,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
    };
  }

  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return {
      status: "error",
      totalRaw: parsed.length,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
      error: "Sin conexión a internet. Conéctate para verificar y recuperar tus horarios.",
    };
  }

  let alreadyPresent = 0;
  let unverifiedQuarantined = 0;
  let invalidSkipped = 0;
  const createdEntries: TimetableEntry[] = [];

  try {
    const [profile, courses, serverTimetable] = await Promise.all([
      api.me({ cache: "no-store" }),
      api.courses({ cache: "no-store" }),
      api.timetable(),
    ]);

    if (!isSessionActive() || profile.id !== ownerId) {
      return {
        status: "aborted",
        totalRaw: parsed.length,
        recovered: 0,
        alreadyPresent: 0,
        unverifiedQuarantined: 0,
        invalidSkipped: 0,
      };
    }

    const serverEntryIds = new Set(serverTimetable.map((entry) => entry.id.trim().toLowerCase()));
    const ownedCourseIds = new Map<string, string>();
    for (const course of courses) {
      ownedCourseIds.set(course.id.trim().toLowerCase(), course.id);
    }

    const existingFingerprints = new Set(
      serverTimetable.map((entry) => timetableFingerprint(entry)),
    );

    const toCreate: TimetableWriteInput[] = [];

    for (const rawItem of parsed) {
      const candidate = parseLegacyTimetableCandidate(rawItem);
      if (!candidate) {
        invalidSkipped += 1;
        continue;
      }

      const normalizedId = candidate.id?.toLowerCase() ?? null;
      if (normalizedId && serverEntryIds.has(normalizedId)) {
        // La franja ya existe en el servidor: nunca sobrescribir ni duplicar.
        alreadyPresent += 1;
        continue;
      }

      const canonicalCourseId = candidate.course_id
        ? ownedCourseIds.get(candidate.course_id.toLowerCase()) ?? null
        : null;

      if (!canonicalCourseId) {
        // Sin propiedad demostrable en esta cuenta: permanece en cuarentena.
        unverifiedQuarantined += 1;
        continue;
      }

      const payload: TimetableWriteInput = {
        course_id: canonicalCourseId,
        title: candidate.title,
        day_of_week: candidate.day_of_week,
        start_time: candidate.start_time,
        end_time: candidate.end_time,
        location: candidate.location,
      };

      const fingerprint = timetableFingerprint(payload);
      if (existingFingerprints.has(fingerprint)) {
        alreadyPresent += 1;
        continue;
      }

      existingFingerprints.add(fingerprint);
      toCreate.push(payload);
    }

    for (const payload of toCreate) {
      if (!isSessionActive()) {
        return {
          status: "aborted",
          totalRaw: parsed.length,
          recovered: createdEntries.length,
          alreadyPresent,
          unverifiedQuarantined,
          invalidSkipped,
        };
      }
      const created = await api.createTimetableEntry(payload);
      createdEntries.push(created);
    }

    if (!isSessionActive()) {
      return {
        status: "aborted",
        totalRaw: parsed.length,
        recovered: createdEntries.length,
        alreadyPresent,
        unverifiedQuarantined,
        invalidSkipped,
      };
    }

    if (createdEntries.length > 0) {
      const latestTimetable = await api
        .timetable()
        .catch(() => [...serverTimetable, ...createdEntries]);
      if (!isSessionActive()) {
        return {
          status: "aborted",
          totalRaw: parsed.length,
          recovered: createdEntries.length,
          alreadyPresent,
          unverifiedQuarantined,
          invalidSkipped,
        };
      }
      const merged = sortTimetableEntries(
        hydrateTimetableCourses(latestTimetable, courses),
      );
      saveTimetableCache(ownerId, merged, true);
    }

    return {
      status: "completed",
      totalRaw: parsed.length,
      recovered: createdEntries.length,
      alreadyPresent,
      unverifiedQuarantined,
      invalidSkipped,
    };
  } catch (error) {
    if (!isSessionActive()) {
      return {
        status: "aborted",
        totalRaw: parsed.length,
        recovered: createdEntries.length,
        alreadyPresent,
        unverifiedQuarantined,
        invalidSkipped,
      };
    }
    const message =
      error instanceof ApiError || error instanceof Error
        ? error.message
        : "No se pudo completar la recuperación del horario.";
    return {
      status: "error",
      totalRaw: parsed.length,
      recovered: createdEntries.length,
      alreadyPresent,
      unverifiedQuarantined,
      invalidSkipped,
      error: message,
    };
  }
}

/**
 * Recupera de forma selectiva e idempotente las entradas de `customTimetable`
 * cuya propiedad quede demostrada por el backend para `accountId`.
 * Conserva `customTimetable` intacto en todo momento.
 */
export async function recoverVerifiedLegacyTimetable(
  accountId: string | null | undefined,
  options?: LegacyTimetableRecoveryOptions,
): Promise<LegacyTimetableRecoveryResult> {
  if (typeof window === "undefined") {
    return {
      status: "aborted",
      totalRaw: 0,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
    };
  }

  const ownerId = normalizeAccountId(accountId);
  if (!ownerId) {
    return {
      status: "aborted",
      totalRaw: 0,
      recovered: 0,
      alreadyPresent: 0,
      unverifiedQuarantined: 0,
      invalidSkipped: 0,
    };
  }

  const existing = inFlightRecoveries.get(ownerId);
  if (existing) return existing;

  const task = runVerifiedLegacyTimetableRecovery(ownerId, options).finally(() => {
    if (inFlightRecoveries.get(ownerId) === task) {
      inFlightRecoveries.delete(ownerId);
    }
  });
  inFlightRecoveries.set(ownerId, task);
  return task;
}

async function clearLegacyIndexedDb(): Promise<boolean> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return true;
  }

  const db = await openExistingLegacyDb();
  if (!db) return true;

  let onlyLegacyStores = true;
  try {
    const allStoreNames = Array.from(db.objectStoreNames);
    const presentLegacyStores = LEGACY_IDB_STORES.filter((storeName) =>
      db.objectStoreNames.contains(storeName),
    );
    onlyLegacyStores = allStoreNames.every((name) =>
      (LEGACY_IDB_STORES as readonly string[]).includes(name),
    );

    if (presentLegacyStores.length > 0) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(presentLegacyStores, "readwrite");
        for (const storeName of presentLegacyStores) {
          tx.objectStore(storeName).clear();
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Error al vaciar los almacenes antiguos."));
        tx.onabort = () => reject(tx.error ?? new Error("Borrado de almacenes antiguos abortado."));
      });
    }
  } finally {
    db.close();
  }

  // Si la base antigua no contiene otros object stores ajenos, eliminamos la base vacía.
  if (onlyLegacyStores) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = window.setTimeout(done, 1500);
      try {
        const deleteReq = indexedDB.deleteDatabase(LEGACY_IDB_NAME);
        deleteReq.onsuccess = () => {
          window.clearTimeout(timer);
          done();
        };
        deleteReq.onerror = () => {
          window.clearTimeout(timer);
          done();
        };
        deleteReq.onblocked = () => {
          // Los object stores ya se han vaciado; no bloqueamos la UI.
          window.clearTimeout(timer);
          done();
        };
      } catch {
        window.clearTimeout(timer);
        done();
      }
    });
  }

  return true;
}

/**
 * Borrado total ciego de los almacenes locales antiguos (IndexedDB heredado de
 * biblioteca y pizarras, `autopilot_reader_highlights_v1` y `customTimetable`).
 *
 * Nunca toca almacenes nuevos (`v2`), caché local actual ni datos del servidor.
 */
export async function purgeAllLegacyData(): Promise<LegacyPurgeResult> {
  if (typeof window === "undefined") {
    return {
      ok: false,
      cleared: { indexedDb: false, highlights: false, timetable: false },
      error: "El almacenamiento local no está disponible en este entorno.",
    };
  }

  let indexedDbCleared = false;
  let highlightsCleared = false;
  let timetableCleared = false;
  let lastError: string | undefined;

  try {
    indexedDbCleared = await clearLegacyIndexedDb();
  } catch (error) {
    lastError =
      error instanceof Error
        ? error.message
        : "No se pudieron eliminar los datos antiguos de IndexedDB.";
  }

  try {
    window.localStorage.removeItem(LEGACY_HIGHLIGHTS_KEY);
    highlightsCleared = true;
  } catch {
    lastError = lastError ?? "No se pudieron eliminar los subrayados antiguos.";
  }

  try {
    window.localStorage.removeItem(LEGACY_CUSTOM_TIMETABLE_KEY);
    timetableCleared = true;
  } catch {
    lastError = lastError ?? "No se pudo eliminar el horario local antiguo.";
  }

  window.dispatchEvent(new Event(LEGACY_DATA_CHANGED_EVENT));

  const ok = indexedDbCleared && highlightsCleared && timetableCleared;
  return {
    ok,
    cleared: {
      indexedDb: indexedDbCleared,
      highlights: highlightsCleared,
      timetable: timetableCleared,
    },
    ...(lastError ? { error: lastError } : {}),
  };
}
