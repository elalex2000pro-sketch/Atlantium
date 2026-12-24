import { canNotifySystem, markNotified, showSystemNotification, wasNotified } from "./system-notifications";
import { isSnoozed } from "./task-snooze";
import { isTaskExpired } from "./task-store";
import type { Task } from "./types";

const DAY = 86_400_000;
const key = (userId: string) => `atlantium:new-tasks:v1:${userId}`;
const legacyKey = (userId: string) => `miiboo:new-tasks:v1:${userId}`;

function readStoredValue(storage: Storage, userId: string): string | null {
  const current = storage.getItem(key(userId));
  if (current !== null) return current;
  return storage.getItem(legacyKey(userId));
}

function writeStoredValue(storage: Storage, userId: string, value: string): void {
  storage.setItem(key(userId), value);
  storage.removeItem(legacyKey(userId));
}

export function taskAlertsEnabled(userId: string): boolean {
  try {
    return readStoredValue(window.localStorage, userId) !== "off";
  } catch {
    return false;
  }
}

export function setTaskAlertsEnabled(userId: string, enabled: boolean) {
  // Al reactivar, volver a tomar una referencia silenciosa.
  writeStoredValue(window.localStorage, userId, enabled ? "" : "off");
}

interface Snapshot {
  since: number;
  seen: Record<string, number>;
}

function readSnapshot(raw: string | null): Snapshot | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (Number.isFinite(data?.since) && data.seen && typeof data.seen === "object" &&
        !Array.isArray(data.seen) && Object.values(data.seen).every(Number.isFinite)) return data;
  } catch {
    // Una referencia dañada equivale a una primera carga.
  }
  return null;
}

// El centro y los recordatorios pueden recibir la misma lista a la vez.
// Serializar también entre pestañas, sin crear otra suscripción o sondeo.
export async function notifyNewTasks(userId: string, tasks: Task[], cancelled: () => boolean) {
  const name = key(userId);
  async function check() {
    if (cancelled()) return;
    const storage = window.localStorage;
    const raw = readStoredValue(storage, userId);
    if (raw === "off") return;
    const previous = readSnapshot(raw);
    const now = Date.now();
    // SQLite redondea a segundos. Admitir además un pequeño desfase del reloj.
    const since = previous?.since ?? now - 60_000;
    // Solo se conservan identificadores mientras puedan generar un aviso,
    // incluso si desaparecen temporalmente al leer una copia sin conexión.
    const seen = Object.fromEntries(Object.entries(previous?.seen ?? {})
      .filter(([, created]) => created >= now - DAY));
    const fresh: Task[] = [];
    for (const task of tasks) {
      const created = Date.parse(task.created_at);
      if (task.user_id !== userId || !Number.isFinite(created) || created < now - DAY ||
          Object.hasOwn(seen, task.id)) continue;
      seen[task.id] = created;
      if (!previous || created <= since || created > now + 60_000 || task.parent_task_id ||
          task.status === "completed" || task.status === "archived" ||
          (task.delivery_status && task.delivery_status !== "none") ||
          isTaskExpired(task, now) || isSnoozed(task, now) || wasNotified(`deadline:${task.id}`)) continue;
      fresh.push(task);
    }
    const next = JSON.stringify({ since, seen });
    if (next !== raw || storage.getItem(name) === null) writeStoredValue(storage, userId, next);
    if (!fresh.length || !canNotifySystem()) return;

    const first = fresh.reduce((a, b) => Date.parse(a.created_at) >= Date.parse(b.created_at) ? a : b);
    const shown = await showSystemNotification({
      title: fresh.length === 1 ? "Nueva tarea" : `${fresh.length} tareas nuevas`,
      body: fresh.length === 1 ? first.title : `Más reciente: ${first.title}`,
      tag: `task:${userId}:${first.id}`,
      url: `/planner?task=${encodeURIComponent(first.id)}`,
    });
    if (shown) {
      // Evitar un segundo aviso inmediato por entrega próxima.
      markNotified(fresh.map(task => `deadline:${task.id}`));
    } else if (storage.getItem(name) === next) {
      for (const task of fresh) delete seen[task.id];
      writeStoredValue(storage, userId, JSON.stringify({ since, seen }));
    }
  }

  try {
    if (navigator.locks) await navigator.locks.request(name, check);
    else await check();
  } catch {
    // El almacenamiento o los avisos bloqueados no deben impedir cargar el panel.
  }
}
