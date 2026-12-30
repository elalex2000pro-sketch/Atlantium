import {
  api,
  apiRequest,
  sessionAccountId,
  tokenStore,
  STUDY_DATA_CHANGED,
} from "./api";
import {
  changeLocal,
  preferences,
  updatePreferences,
  itemKey,
  type Item,
} from "./workspace";
import { normalizeCategory } from "./library-categories";
import {
  updateBookCategory,
  deleteBook,
  getBook,
  getBookFile,
  listBooks,
  restoreBookFromBackup,
  LIBRARY_CATALOG_CHANGED,
} from "./local-library";
import { deleteHighlights } from "./reader-highlights";
import {
  deleteCanvasBoard,
  listCanvasBoards,
  loadCanvasBoard,
  saveCanvasBoard,
} from "./canvas-store";
import { restoreTaskExclusion } from "./task-store";
import { officeRequest } from "./office-storage";
import type { Task } from "./types";

export type Operation =
  | "open"
  | "favorite"
  | "unfavorite"
  | "trash"
  | "restore"
  | "purge"
  | "move"
  | "duplicate"
  | "date"
  | "category"
  | "course";
export function verifyOwner(owner: string) {
  if (sessionAccountId(tokenStore.get()) !== owner)
    throw Error("La sesión ha cambiado.");
}
async function duplicate(owner: string, item: Item) {
  const { kind, id } = item;
  const title = item.title.slice(0, 185) + " (copia)";
  switch (kind) {
    case "office":
      return officeRequest("/" + id + "/duplicate", "POST");
    case "note": {
      const original = await api.notebook(id, "no-store");
      verifyOwner(owner);
      return api.createNotebook({
        title,
        content: original.content,
        color: original.color,
      });
    }
    case "task": {
      const t = await apiRequest<Task>("/api/v1/tasks/" + id, {
        cache: "no-store",
      });
      verifyOwner(owner);
      return api.createTask({
        title,
        description: t.description || undefined,
        course_id: t.course_id || undefined,
        due_at: t.due_at || undefined,
        priority: t.priority,
        estimated_minutes: t.estimated_minutes,
      });
    }
    case "file": {
      const blob = await api.fileBlob(id);
      verifyOwner(owner);
      return api.uploadFile(
        new File([blob], "Copia - " + item.title, { type: blob.type }),
      );
    }
    case "board": {
      const board = await loadCanvasBoard(owner, id);
      verifyOwner(owner);
      if (!board) throw Error("No se encontró la pizarra");
      return saveCanvasBoard(owner, {
        ...board,
        id: crypto.randomUUID(),
        name: title,
      });
    }
    case "pdf": {
      const book = await getBook(owner, id);
      const file = await getBookFile(owner, id);
      verifyOwner(owner);
      if (!book || !file) throw Error("No se encontró el PDF");
      const now = Date.now();
      return restoreBookFromBackup(
        owner,
        {
          ...book,
          title,
          id: crypto.randomUUID(),
          addedAt: now,
          updatedAt: now,
        },
        file,
      );
    }
  }
}

export async function act(
  owner: string,
  item: Item,
  action: Operation,
  value?: string | null,
) {
  verifyOwner(owner);
  const { kind, id } = item;
  if (
    item.shared &&
    !["favorite", "unfavorite", "open", "duplicate"].includes(action)
  )
    throw Error("El material es compartido.");
  if (action === "duplicate") await duplicate(owner, item);
  else if (action === "category") {
    if (
      kind !== "pdf" ||
      !(await updateBookCategory(owner, id, normalizeCategory(value)))
    )
      throw Error("PDF no disponible.");
  } else if (action === "course") {
    if (!item.manual)
      throw Error("Solo se pueden reasignar tareas personales.");
    await api.updateTask(id, { course_id: value || null });
  } else if (action === "date") {
    if (kind !== "task" || !item.manual)
      throw Error("La fecha pertenece a la plataforma de origen.");
    await api.updateTask(id, { due_at: value ?? null });
  } else if (kind === "pdf" || kind === "board") {
    if (action === "purge") {
      if (!preferences(owner).materials?.[itemKey(item)]?.deleted)
        throw Error("Ya no está en la papelera");
      if (kind === "pdf") {
        await deleteBook(owner, id);
        deleteHighlights(owner, id);
      } else await deleteCanvasBoard(owner, id);
      const materials = preferences(owner).materials || {};
      delete materials[itemKey(item)];
      updatePreferences(owner, { materials });
    } else {
      const now = new Date().toISOString();
      changeLocal(
        owner,
        kind,
        id,
        action === "open"
          ? { opened: now }
          : action === "move"
            ? { folder: value || "" }
            : action === "trash"
              ? { deleted: now }
              : action === "restore"
                ? { deleted: null }
                : { favorite: action === "favorite" },
      );
    }
  } else {
    await apiRequest("/api/v1/workspace/" + kind + "/" + id, {
      method: "POST",
      body: JSON.stringify({ action, folder: value || "" }),
    });
    verifyOwner(owner);
    if (kind === "task" && action === "restore")
      restoreTaskExclusion("deleted", id);
  }
  if (action !== "open") {
    window.dispatchEvent(new Event(STUDY_DATA_CHANGED));
    if (kind === "pdf")
      window.dispatchEvent(new Event(LIBRARY_CATALOG_CHANGED));
  }
}

export async function cleanup(owner: string) {
  verifyOwner(owner);
  const materials = preferences(owner).materials || {};
  for (const [key, meta] of Object.entries(materials)) {
    if (!meta.deleted || Date.parse(meta.deleted) > Date.now() - 30 * 86400000)
      continue;
    const [kind, id] = key.split(":");
    if ((kind === "board" || kind === "pdf") && id)
      await act(owner, { kind, id, title: "" }, "purge");
  }
  await apiRequest("/api/v1/workspace/cleanup", { method: "POST" });
}

export async function catalog(owner: string) {
  verifyOwner(owner);
  const [server, books, boards] = await Promise.allSettled([
    apiRequest<Item[]>("/api/v1/workspace", { cache: "no-store" }),
    listBooks(owner, true),
    listCanvasBoards(owner, true),
  ]);
  verifyOwner(owner);
  const items = server.status === "fulfilled" ? server.value : [];
  const meta = preferences(owner).materials;
  if (books.status === "fulfilled")
    for (const book of books.value) {
      items.push({
        kind: "pdf",
        id: book.id,
        title: book.title,
        size: book.size,
        category: book.category,
        opened: book.lastOpenedAt
          ? new Date(book.lastOpenedAt).toISOString()
          : null,
        ...meta?.["pdf:" + book.id],
      });
    }
  if (boards.status === "fulfilled")
    for (const board of boards.value) {
      items.push({
        kind: "board",
        id: board.id,
        title: board.name,
        ...meta?.["board:" + board.id],
      });
    }
  return {
    items,
    partial: [server, books, boards].some((v) => v.status === "rejected"),
  };
}
