"use client";

import localforage from "localforage";

import { tokenStore } from "@/lib/api";
import { CANVAS_DB_NAME } from "@/lib/canvas-store";
import { timetableCacheKey } from "@/lib/custom-timetable";
import { clearSessionCache } from "@/lib/local-cache";
import { clearAccountOutbox } from "@/lib/offline-outbox";
import { LIBRARY_DB_NAME } from "@/lib/local-library";
import { readerHighlightsStorageKey } from "@/lib/reader-highlights";
import { feedbackPromptStorageKey } from "@/lib/feedback-prompt";
import { clearTaskExclusions } from "@/lib/task-store";

const USER_CACHE_KEY = "autopilot_user";
const NOTEBOOK_DRAFT_DB = "academic-autopilot-notebook-drafts";
const PENDING_NOTEBOOKS_STORE = "pending";

function normalizeAccountId(accountId: string | null | undefined): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

async function indexedDbExists(name: string): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  if (typeof indexedDB.databases === "function") {
    try {
      const list = await indexedDB.databases();
      return list.some((entry) => entry.name === name);
    } catch {
      return true;
    }
  }
  return true;
}

async function removeScopedLocalforageKeys(
  dbName: string,
  storeName: string,
  prefix: string,
): Promise<void> {
  if (typeof window === "undefined") return;
  if (!(await indexedDbExists(dbName))) return;
  try {
    const store = localforage.createInstance({ name: dbName, storeName });
    const keys = await store.keys();
    for (const key of keys) {
      if (typeof key === "string" && key.startsWith(prefix)) {
        await store.removeItem(key);
      }
    }
  } catch {
    // Best-effort: continuamos limpiando el resto de almacenes de la cuenta.
  }
}

async function clearAccountNotebookDrafts(accountId: string): Promise<void> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") return;
  if (!(await indexedDbExists(NOTEBOOK_DRAFT_DB))) return;

  await new Promise<void>((resolve) => {
    try {
      const request = indexedDB.open(NOTEBOOK_DRAFT_DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(PENDING_NOTEBOOKS_STORE)) {
          request.result
            .createObjectStore(PENDING_NOTEBOOKS_STORE, {
              keyPath: ["accountId", "notebookId"],
            })
            .createIndex("account", "accountId");
        }
      };
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PENDING_NOTEBOOKS_STORE)) {
          db.close();
          resolve();
          return;
        }
        try {
          const tx = db.transaction(PENDING_NOTEBOOKS_STORE, "readwrite");
          const store = tx.objectStore(PENDING_NOTEBOOKS_STORE);
          const cursorRequest = store.indexNames.contains("account")
            ? store.index("account").openCursor(IDBKeyRange.only(accountId))
            : store.openCursor();
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result;
            if (!cursor) return;
            const value = cursor.value as { accountId?: unknown } | undefined;
            if (value?.accountId === accountId) {
              cursor.delete();
            }
            cursor.continue();
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      };
    } catch {
      resolve();
    }
  });
}

/**
 * Limpia en el navegador exclusivamente los datos locales del `accountId` borrado.
 *
 * Nunca toca particiones `v2` de otras cuentas ni los almacenes heredados `v1`
 * en cuarentena (`academic-autopilot`, `autopilot_reader_highlights_v1`,
 * `customTimetable`).
 */
export async function cleanupDeletedAccountLocalData(accountId: string): Promise<void> {
  const normalized = normalizeAccountId(accountId);
  if (normalized) {
    const prefix = `${encodeURIComponent(normalized)}::`;

    // 1. Biblioteca PDF v2 (solo claves del accountId borrado)
    await removeScopedLocalforageKeys(LIBRARY_DB_NAME, "library_books", prefix);
    await removeScopedLocalforageKeys(LIBRARY_DB_NAME, "library_files", prefix);

    // 2. Pizarras v2 (solo claves del accountId borrado)
    await removeScopedLocalforageKeys(CANVAS_DB_NAME, "infinite_canvas", prefix);

    // 3. Borradores de cuadernos del accountId (AUD-01) y cola offline
    await clearAccountNotebookDrafts(normalized);
    await clearAccountOutbox(normalized);

    // Claves exactas para no borrar otras cuentas, preferencias globales ni legados sin propietario.
    if (typeof window !== "undefined") {
      const keys = [
        `atlantium:workspace:v1:${normalized}`,
        readerHighlightsStorageKey(normalized),
        feedbackPromptStorageKey(normalized),
        timetableCacheKey(normalized),
        `autopilot:focus:prefs:v1:${normalized}`,
        `autopilot:focus:timer:v1:${normalized}`,
        `autopilot:gamification:${normalized}`,
        `atlantium:planner-view:${normalized}`,
        `atlantium:review-last-notebook:${normalized}`,
        `atlantium_studio_pending_op:${normalized}`,
      ];
      // Los borradores e importaciones de Office añaden el documento tras el ID.
      // Recoger las claves antes de borrar para no cambiar los índices durante el recorrido.
      try {
        const storage = window.localStorage;
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (
            key?.startsWith(`academic-office-draft:${normalized}:`) ||
            key?.startsWith(`academic-office-import:${normalized}:`)
          ) keys.push(key);
        }
      } catch {
        // Si el navegador impide enumerar, aún se pueden intentar las claves conocidas.
      }
      for (const key of keys) {
        try {
          if (key) window.localStorage.removeItem(key);
        } catch {
          // Un fallo de almacenamiento no debe impedir limpiar el resto ni cerrar sesión.
        }
      }
    }
  }

  // 5. Sesión y caché de respuestas
  // Otra pestaña puede haber iniciado una sesión durante la limpieza de IndexedDB.
  if (!tokenStore.get()) {
    if (normalized) await clearSessionCache(normalized);
    return;
  }
  try {
    tokenStore.clear();
  } catch {
    // Continuamos limpiando el resto de claves de sesión.
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(USER_CACHE_KEY);
    } catch {
      // Continuamos si localStorage está restringido.
    }
  }
  clearTaskExclusions();
  await clearSessionCache();
}
