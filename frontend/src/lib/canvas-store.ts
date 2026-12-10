"use client";

import localforage from "localforage";
import type { Edge, Node } from "@xyflow/react";

const INDEX_KEY = "autopilot:canvas:index";
const BOARD_PREFIX = "autopilot:canvas:board:";
const LEGACY_DB_NAME = "academic-autopilot";
const LEGACY_STORE_NAME = "infinite_canvas";

/**
 * Almacén de pizarras locales aislado por cuenta (AUD-04 fase B).
 *
 * Los registros previos sin propietario permanecen intactos en la base antigua
 * `academic-autopilot` (`infinite_canvas`): no se borran, no se sobrescriben y
 * nunca se asignan automáticamente al iniciar sesión.
 */
export const CANVAS_DB_NAME = "academic-autopilot-canvas-v2";

const store = localforage.createInstance({
  name: CANVAS_DB_NAME,
  storeName: LEGACY_STORE_NAME,
});

export type CanvasNode = Node<Record<string, unknown>>;

export interface CanvasBoardMeta {
  id: string;
  name: string;
  updatedAt: number;
  nodeCount: number;
}

export interface CanvasBoard {
  id: string;
  name: string;
  updatedAt: number;
  nodes: CanvasNode[];
  edges: Edge[];
}

type StoredCanvasBoard = CanvasBoard & { accountId?: string };

export interface CanvasWriteOptions {
  /** Debe devolver false si la sesión cambió antes de confirmar la escritura. */
  isCurrentAccount?: () => boolean;
}

export class CanvasSessionChangedError extends Error {
  constructor() {
    super("La sesión cambió antes de completar la operación en las pizarras.");
    this.name = "CanvasSessionChangedError";
  }
}

const accountWriteQueues = new Map<string, Promise<unknown>>();

function normalizeAccountId(accountId: string | null | undefined): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function requireAccountId(accountId: string | null | undefined): string {
  const normalized = normalizeAccountId(accountId);
  if (!normalized) {
    throw new Error("Se requiere una cuenta autenticada para acceder a las pizarras locales.");
  }
  return normalized;
}

function accountKeyPrefix(accountId: string): string {
  return `${encodeURIComponent(accountId)}::`;
}

export function scopedCanvasIndexKey(accountId: string): string {
  return `${accountKeyPrefix(accountId)}${INDEX_KEY}`;
}

export function scopedCanvasBoardKey(accountId: string, id: string): string {
  return `${accountKeyPrefix(accountId)}${BOARD_PREFIX}${id}`;
}

function isWriteAllowed(options?: CanvasWriteOptions): boolean {
  return options?.isCurrentAccount ? options.isCurrentAccount() : true;
}

function enqueueAccountWrite<T>(ownerId: string, task: () => Promise<T>): Promise<T> {
  const previous = accountWriteQueues.get(ownerId) ?? Promise.resolve();
  const next = previous.then(task, task);
  const tracked = next
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      if (accountWriteQueues.get(ownerId) === tracked) {
        accountWriteQueues.delete(ownerId);
      }
    });
  accountWriteQueues.set(ownerId, tracked);
  return next;
}

function toPublicBoard(value: StoredCanvasBoard): CanvasBoard {
  const { accountId: _ignored, ...board } = value;
  void _ignored;
  return {
    ...board,
    nodes: Array.isArray(board.nodes) ? board.nodes : [],
    edges: Array.isArray(board.edges) ? board.edges : [],
  };
}

async function readIndex(ownerId: string): Promise<CanvasBoardMeta[]> {
  const stored = await store.getItem<CanvasBoardMeta[]>(scopedCanvasIndexKey(ownerId));
  if (!Array.isArray(stored)) return [];
  return stored
    .filter((item) => item && typeof item.id === "string")
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

async function writeIndex(ownerId: string, meta: CanvasBoardMeta): Promise<void> {
  const current = await readIndex(ownerId);
  const next = [meta, ...current.filter((item) => item.id !== meta.id)]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 120);
  await store.setItem(scopedCanvasIndexKey(ownerId), next);
}

function starterBoard(name: string): CanvasBoard {
  return {
    id: crypto.randomUUID(),
    name,
    updatedAt: Date.now(),
    nodes: [
      {
        id: crypto.randomUUID(),
        type: "note",
        position: { x: 120, y: 120 },
        data: {
          label:
            "Pizarra infinita\n\nArrastra para mover · rueda para zoom\nAñade notas e imágenes y conecta las ideas.",
        },
        style: { width: 270 },
      },
    ],
    edges: [],
  };
}

async function runAtomicCanvasTransaction(
  mutate: (
    objectStore: IDBObjectStore,
    abortWith: (reason: unknown) => void,
  ) => void,
): Promise<boolean> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return false;
  }
  await store.ready();
  if (store.driver() !== localforage.INDEXEDDB) {
    return false;
  }
  const db = await new Promise<IDBDatabase | null>((resolve) => {
    const request = indexedDB.open(CANVAS_DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  if (!db) return false;
  try {
    if (!db.objectStoreNames.contains(LEGACY_STORE_NAME)) {
      return false;
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const tx = db.transaction([LEGACY_STORE_NAME], "readwrite");
      const objectStore = tx.objectStore(LEGACY_STORE_NAME);
      const fail = (reason: unknown) => {
        if (settled) return;
        settled = true;
        reject(reason instanceof Error ? reason : new Error(String(reason ?? "Error en IndexedDB.")));
      };
      const abortWith = (reason: unknown) => {
        try {
          tx.abort();
        } catch {
          // La transacción ya puede estar abortada o cerrada.
        }
        fail(reason);
      };
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      tx.onerror = () => fail(tx.error ?? new Error("Error al escribir en IndexedDB."));
      tx.onabort = () => fail(tx.error ?? new Error("Transacción de IndexedDB abortada."));
      try {
        mutate(objectStore, abortWith);
      } catch (err) {
        abortWith(err);
      }
    });
    return true;
  } finally {
    db.close();
  }
}

async function saveBoardAtomically(
  ownerId: string,
  snapshot: StoredCanvasBoard,
): Promise<boolean> {
  const boardKey = scopedCanvasBoardKey(ownerId, snapshot.id);
  const indexKey = scopedCanvasIndexKey(ownerId);
  const meta: CanvasBoardMeta = {
    id: snapshot.id,
    name: snapshot.name,
    updatedAt: snapshot.updatedAt,
    nodeCount: snapshot.nodes.length,
  };
  return runAtomicCanvasTransaction((objectStore, abortWith) => {
    const putBoardReq = objectStore.put(snapshot, boardKey);
    putBoardReq.onerror = () => abortWith(putBoardReq.error ?? new Error("Error al guardar la pizarra."));
    const getReq = objectStore.get(indexKey);
    getReq.onsuccess = () => {
      try {
        const current = Array.isArray(getReq.result)
          ? (getReq.result as CanvasBoardMeta[]).filter(
              (item) => item && typeof item.id === "string",
            )
          : [];
        const next = [meta, ...current.filter((item) => item.id !== meta.id)]
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 120);
        const putIndexReq = objectStore.put(next, indexKey);
        putIndexReq.onerror = () =>
          abortWith(putIndexReq.error ?? new Error("Error al actualizar el índice."));
      } catch (err) {
        abortWith(err);
      }
    };
    getReq.onerror = () => abortWith(getReq.error ?? new Error("Error al leer el índice."));
  });
}

async function deleteBoardAtomically(ownerId: string, id: string): Promise<boolean> {
  const boardKey = scopedCanvasBoardKey(ownerId, id);
  const indexKey = scopedCanvasIndexKey(ownerId);
  return runAtomicCanvasTransaction((objectStore, abortWith) => {
    const deleteReq = objectStore.delete(boardKey);
    deleteReq.onerror = () => abortWith(deleteReq.error ?? new Error("Error al eliminar la pizarra."));
    const getReq = objectStore.get(indexKey);
    getReq.onsuccess = () => {
      try {
        const current = Array.isArray(getReq.result)
          ? (getReq.result as CanvasBoardMeta[]).filter(
              (item) => item && typeof item.id === "string",
            )
          : [];
        const next = current.filter((item) => item.id !== id);
        const putIndexReq = objectStore.put(next, indexKey);
        putIndexReq.onerror = () =>
          abortWith(putIndexReq.error ?? new Error("Error al actualizar el índice."));
      } catch (err) {
        abortWith(err);
      }
    };
    getReq.onerror = () => abortWith(getReq.error ?? new Error("Error al leer el índice."));
  });
}

export async function listCanvasBoards(
  accountId: string | null | undefined,
): Promise<CanvasBoardMeta[]> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId) return [];
  return readIndex(ownerId);
}

export async function createCanvasBoard(
  accountId: string | null | undefined,
  name = "Pizarra sin título",
  options?: CanvasWriteOptions,
): Promise<CanvasBoard> {
  const ownerId = requireAccountId(accountId);
  return enqueueAccountWrite(ownerId, async () => {
    if (!isWriteAllowed(options)) {
      throw new CanvasSessionChangedError();
    }
    const board = starterBoard(name);
    const stored: StoredCanvasBoard = { ...board, accountId: ownerId };
    const savedAtomically = await saveBoardAtomically(ownerId, stored);
    if (!savedAtomically) {
      const key = scopedCanvasBoardKey(ownerId, board.id);
      await store.setItem(key, stored);
      try {
        await writeIndex(ownerId, {
          id: board.id,
          name: board.name,
          updatedAt: board.updatedAt,
          nodeCount: board.nodes.length,
        });
      } catch (err) {
        try {
          await store.removeItem(key);
        } catch {
          // Mejor esfuerzo para evitar huérfanos en drivers alternativos.
        }
        throw err;
      }
    }
    return board;
  });
}

export async function loadCanvasBoard(
  accountId: string | null | undefined,
  id: string,
): Promise<CanvasBoard | null> {
  const ownerId = normalizeAccountId(accountId);
  if (!ownerId || !id) return null;
  const board = await store.getItem<StoredCanvasBoard>(scopedCanvasBoardKey(ownerId, id));
  if (!board || typeof board.id !== "string") return null;
  if (board.accountId && board.accountId !== ownerId) return null;
  return toPublicBoard(board);
}

export async function saveCanvasBoard(
  accountId: string | null | undefined,
  board: CanvasBoard,
  options?: CanvasWriteOptions,
): Promise<void> {
  const ownerId = requireAccountId(accountId);
  return enqueueAccountWrite(ownerId, async () => {
    if (!isWriteAllowed(options)) {
      throw new CanvasSessionChangedError();
    }
    const snapshot: StoredCanvasBoard = {
      ...board,
      name: board.name.trim() || "Pizarra sin título",
      updatedAt: Date.now(),
      nodes: Array.isArray(board.nodes) ? board.nodes : [],
      edges: Array.isArray(board.edges) ? board.edges : [],
      accountId: ownerId,
    };
    const savedAtomically = await saveBoardAtomically(ownerId, snapshot);
    if (!savedAtomically) {
      await store.setItem(scopedCanvasBoardKey(ownerId, snapshot.id), snapshot);
      await writeIndex(ownerId, {
        id: snapshot.id,
        name: snapshot.name,
        updatedAt: snapshot.updatedAt,
        nodeCount: snapshot.nodes.length,
      });
    }
  });
}

export async function deleteCanvasBoard(
  accountId: string | null | undefined,
  id: string,
  options?: CanvasWriteOptions,
): Promise<void> {
  const ownerId = requireAccountId(accountId);
  if (!id) return;
  return enqueueAccountWrite(ownerId, async () => {
    if (!isWriteAllowed(options)) {
      throw new CanvasSessionChangedError();
    }
    const deletedAtomically = await deleteBoardAtomically(ownerId, id);
    if (!deletedAtomically) {
      const current = await readIndex(ownerId);
      await store.setItem(
        scopedCanvasIndexKey(ownerId),
        current.filter((item) => item.id !== id),
      );
      await store.removeItem(scopedCanvasBoardKey(ownerId, id));
    }
  });
}

/**
 * Comprueba de solo lectura si existen pizarras antiguas sin propietario en la
 * base previa `academic-autopilot` (`infinite_canvas`).
 * Devuelve solo un booleano sin leer ni exponer títulos, nodos ni contenido.
 */
export async function hasLegacyCanvasData(): Promise<boolean> {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return false;
  }
  try {
    if (typeof indexedDB.databases === "function") {
      const databases = await indexedDB.databases();
      if (!databases.some((entry) => entry.name === LEGACY_DB_NAME)) {
        return false;
      }
    }
    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const request = indexedDB.open(LEGACY_DB_NAME);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
    if (!db) return false;
    try {
      if (!db.objectStoreNames.contains(LEGACY_STORE_NAME)) {
        return false;
      }
      const tx = db.transaction([LEGACY_STORE_NAME], "readonly");
      const count = await new Promise<number>((resolve) => {
        const req = tx.objectStore(LEGACY_STORE_NAME).count();
        req.onsuccess = () => resolve(typeof req.result === "number" ? req.result : 0);
        req.onerror = () => resolve(0);
      });
      return count > 0;
    } finally {
      db.close();
    }
  } catch {
    return false;
  }
}
