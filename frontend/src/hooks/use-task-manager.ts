"use client";

import { announceUndo } from "@/lib/workspace";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useAuth } from "@/components/auth-provider";
import { ApiError, OFFLINE_SYNCED_EVENT, api } from "@/lib/api";
import { awardTaskXp } from "@/lib/gamification";
import {
  hydrateQuery,
  readQuerySync,
  subscribeQueryCache,
  updateQueryCache,
} from "@/lib/query-cache";
import {
  TASK_EXCLUSIONS_EVENT,
  applyTaskExclusions,
  getTaskExclusions,
  markTaskCompleted,
  markTaskDeleted,
  partitionTasks,
  restoreTaskExclusion,
  type TaskExclusions,
} from "@/lib/task-store";
import type { Task } from "@/lib/types";
import { TASK_REMINDER_EVENT } from "@/lib/task-snooze";

const TASKS_PATH = "/api/v1/tasks";

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "No se pudieron actualizar las tareas.";
}

export interface UseTaskManagerOptions {
  /** Si es false, el consumidor llama a `refresh` dentro de su propia carga. */
  autoLoad?: boolean;
  /** Frecuencia con la que se recalcula que tareas han vencido. */
  clockIntervalMs?: number;
}

export interface TaskManager {
  /** Todas las tareas visibles tras aplicar las exclusiones locales. */
  tasks: Task[];
  activeTasks: Task[];
  overdueTasks: Task[];
  completedTasks: Task[];
  /** Entregas incluye tambien completadas, aunque esten excluidas de pendientes. */
  deliveryTasks: Task[];
  exclusions: TaskExclusions;
  loading: boolean;
  error: string | null;
  refresh: (options?: { silent?: boolean }) => Promise<Task[]>;
  includeCreatedTask: (saved: Task) => void;
  completeTask: (id: string) => Promise<void>;
  deleteTask: (id: string) => Promise<void>;
  declareDelivery: (id: string, body: { note?: string; url?: string }) => Promise<void>;
  undoDelivery: (id: string) => Promise<void>;
}

/**
 * Gestor unico del estado de tareas en el cliente.
 *
 * - Descarga la lista no archivada del backend.
 * - Hidrata en 0 ms desde caché L1/L2 (stale-while-revalidate).
 * - Aplica las exclusiones persistentes de localStorage.
 * - Separa activas, vencidas y completadas.
 * - Actualiza la UI de forma optimista y revierte si la API falla.
 * - Escucha cambios de otra pestaña o de otros componentes.
 */
export function useTaskManager({
  autoLoad = true,
  clockIntervalMs = 60_000,
}: UseTaskManagerOptions = {}): TaskManager {
  const { user } = useAuth();
  const [rawTasks, setRawTasks] = useState<Task[]>(() => readQuerySync<Task[]>(TASKS_PATH, user?.id) ?? []);
  const [exclusions, setExclusions] = useState<TaskExclusions>(() => getTaskExclusions());
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(() => !readQuerySync<Task[]>(TASKS_PATH, user?.id));
  const [error, setError] = useState<string | null>(null);

  const syncExclusions = useCallback(() => {
    setExclusions(getTaskExclusions());
  }, []);

  useEffect(() => {
    const handleChange = () => syncExclusions();
    window.addEventListener(TASK_EXCLUSIONS_EVENT, handleChange);
    window.addEventListener("storage", handleChange);
    return () => {
      window.removeEventListener(TASK_EXCLUSIONS_EVENT, handleChange);
      window.removeEventListener("storage", handleChange);
    };
  }, [syncExclusions]);

  useEffect(() => {
    if (!user?.id) {
      setRawTasks([]);
      setLoading(false);
      return;
    }
    const cachedSync = readQuerySync<Task[]>(TASKS_PATH, user.id);
    setRawTasks(cachedSync ?? []);
    if (cachedSync) setLoading(false);

    let cancelled = false;
    void hydrateQuery<Task[]>(TASKS_PATH, user.id).then((cached) => {
      if (cancelled || !cached) return;
      setRawTasks((current) => (current.length > 0 ? current : cached));
      setLoading(false);
    });
    const unsubscribe = subscribeQueryCache((path) => {
      if (path !== TASKS_PATH && path !== "*") return;
      const latest = readQuerySync<Task[]>(TASKS_PATH, user.id);
      if (latest) {
        setRawTasks(latest);
        setLoading(false);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [user?.id]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), clockIntervalMs);
    return () => clearInterval(timer);
  }, [clockIntervalMs]);

  const refresh = useCallback(async (options: { silent?: boolean } = {}) => {
    const hasLocal = Boolean(readQuerySync<Task[]>(TASKS_PATH, user?.id));
    if (!options.silent && !hasLocal) setLoading(true);
    setError(null);
    try {
      const fetched = await api.tasks();
      setRawTasks(fetched);
      // La copia offline puede venir de antes de completar/eliminar: se vuelve
      // a leer localStorage y se filtra en el render derivado.
      syncExclusions();
      setNow(Date.now());
      return fetched;
    } catch (cause) {
      const message = errorMessage(cause);
      setError(message);
      throw cause;
    } finally {
      setLoading(false);
    }
  }, [syncExclusions, user?.id]);

  useEffect(() => {
    if (!autoLoad) return;
    void refresh({ silent: true }).catch(() => undefined);
  }, [autoLoad, refresh]);

  useEffect(() => {
    const changed = () => { void refresh({ silent: true }).catch(() => undefined); };
    window.addEventListener(TASK_REMINDER_EVENT, changed);
    window.addEventListener(OFFLINE_SYNCED_EVENT, changed);
    window.addEventListener("atl-refresh", changed);
    return () => {
      window.removeEventListener(TASK_REMINDER_EVENT, changed);
      window.removeEventListener(OFFLINE_SYNCED_EVENT, changed);
      window.removeEventListener("atl-refresh", changed);
    };
  }, [refresh]);

  const tasks = useMemo(
    () => applyTaskExclusions(rawTasks, exclusions),
    [rawTasks, exclusions],
  );

  const partition = useMemo(() => partitionTasks(tasks, now), [tasks, now]);
  const deliveryTasks = useMemo(() => {
    const deleted = new Set(exclusions.deletedTaskIds);
    return rawTasks.filter((task) => !deleted.has(task.id) && task.status !== "archived" && !task.parent_task_id);
  }, [rawTasks, exclusions.deletedTaskIds]);

  const includeCreatedTask = useCallback((saved: Task) => {
    if (!user?.id || saved.user_id !== user.id) return;
    // El aviso en tiempo real puede haber traído ya una versión más reciente.
    setRawTasks((current) => current.some((task) => task.id === saved.id) ? current : [...current, saved]);
    updateQueryCache<Task[]>(
      TASKS_PATH,
      (current) => {
        const list = current ?? [];
        return list.some((task) => task.id === saved.id) ? list : [...list, saved];
      },
      user.id,
    );
  }, [user?.id]);

  const declareDelivery = useCallback(async (id: string, body: { note?: string; url?: string }) => {
    const saved = await api.declareTaskDelivery(id, body);
    setRawTasks((current) => current.map((task) => task.id === id ? saved : task));
    updateQueryCache<Task[]>(
      TASKS_PATH,
      (current) => (current ? current.map((task) => task.id === id ? saved : task) : current),
      user?.id,
    );
  }, [user?.id]);

  const undoDelivery = useCallback(async (id: string) => {
    const saved = await api.undoTaskDelivery(id);
    if (saved.status !== "completed") restoreTaskExclusion("completed", id);
    setExclusions(getTaskExclusions());
    setRawTasks((current) => current.map((task) => task.id === id ? saved : task));
    updateQueryCache<Task[]>(
      TASKS_PATH,
      (current) => (current ? current.map((task) => task.id === id ? saved : task) : current),
      user?.id,
    );
  }, [user?.id]);

  const completeTask = useCallback(async (id: string) => {
    const alreadyCompleted = getTaskExclusions().completedTaskIds.includes(id);
    // Persistencia inmediata: cualquier refresh posterior ya no la mostrara.
    markTaskCompleted(id);
    setExclusions(getTaskExclusions());
    try {
      const saved = await api.completeTask(id);
      setRawTasks((current) => current.map((task) => task.id === id ? saved : task));
      updateQueryCache<Task[]>(
        TASKS_PATH,
        (current) => (current ? current.map((task) => task.id === id ? saved : task) : current),
        user?.id,
      );
      if (!alreadyCompleted && user) awardTaskXp(user.id, id);
    } catch (cause) {
      if (!alreadyCompleted) {
        restoreTaskExclusion("completed", id);
        setExclusions(getTaskExclusions());
      }
      throw cause;
    }
  }, [user]);

  const deleteTask = useCallback(async (id: string) => {
    const alreadyDeleted = getTaskExclusions().deletedTaskIds.includes(id);
    markTaskDeleted(id);
    setExclusions(getTaskExclusions());
    try {
      await api.deleteTask(id);
      updateQueryCache<Task[]>(
        TASKS_PATH,
        (current) => (current ? current.filter((task) => task.id !== id) : current),
        user?.id,
      );
      if (user) announceUndo(String(user.id),[{kind:"task",id}]);
    } catch (cause) {
      if (!alreadyDeleted) {
        restoreTaskExclusion("deleted", id);
        setExclusions(getTaskExclusions());
      }
      throw cause;
    }
  }, [user]);

  return {
    tasks,
    activeTasks: partition.active,
    overdueTasks: partition.overdue,
    completedTasks: partition.completed,
    deliveryTasks,
    exclusions,
    loading,
    error,
    refresh,
    includeCreatedTask,
    completeTask,
    deleteTask,
    declareDelivery,
    undoDelivery,
  };
}
