// Cliente HTTP tipado para la API de Atlantium.
import type {
  AccountDataSummary,
  AiOutput,
  AssistantMessage,
  Book,
  BookDetail,
  BookMessage,
  BookSection,
  ChatResponse,
  ClassAssignment,
  ClassDetail,
  ClassPermission,
  ClassEvent,
  ClassMessage,
  ClassMessageSearchCursor,
  ClassMessageSearchPage,
  Course,
  DailyAgenda,
  DocumentFile,
  StorageUsage,
  Flashcard,
  FlashcardStats,
  FlashcardsGenerated,
  FocusSession,
  FocusStats,
  Grade,
  GradeSummary,
  ImportantDate,
  Integration,
  Notebook,
  NotebookChatMessage,
  NotebookSource,
  OptimizedPlan,
  PendingAction,
  Provider,
  ManualQuizWrite,
  Quiz,
  QuizQuestion,
  QuizResult,
  ScheduleBlock,
  SharedClass,
  SyncLog,
  SyncResult,
  Task,
  TaskPriority,
  TaskStatus,
  TimetableEntry,
  TimetableEntrySnapshot,
  TimetableImportResult,
  UploadSession,
  User,
} from "@/lib/types";
import {
  clearClassLocalCache,
  filterDeletedClasses,
  markClassDeleted,
  notifyClassDeleted,
  unmarkClassDeleted,
} from "@/lib/class-cache";
import { normalizeDocumentFilename, normalizeFilename } from "@/lib/filename";
import {
  LOCAL_CACHE_EVENT,
  cacheApiResponse,
  deleteCachedApiResponse,
  readCachedApiResponse,
} from "@/lib/local-cache";
import {
  clearMemoryQueryCache,
  configureQueryCacheSession,
  dedupeQueryRequest,
  invalidateQueryPrefix,
  updateQueryCache,
  writeQueryCache,
} from "@/lib/query-cache";
import {
  configureOfflineOutbox,
  createTempOfflineId,
  enqueueOfflineMutation,
  flushOfflineOutbox,
  isTempOfflineId,
  type OutboxEntityKind,
} from "@/lib/offline-outbox";

const TOKEN_KEY = "autopilot_token";
const TOKEN_CHANGED_EVENT = "atlantium:token-changed";
export const OFFLINE_SYNCED_EVENT = "atlantium:offline-synced";

// Resuelve la base de la API en tiempo de ejecucion:
// - Desplegada (Vercel, Render, Caddy...): MISMO origen (rutas relativas). El
//   servidor reenvia /api/* al backend real (rewrites de Next en Vercel y
//   Render; Caddy en docker), asi el navegador nunca habla directamente con
//   otro dominio y no puede fallar por CORS ni por conexiones cruzadas.
// - Sirviendo en el puerto 3000 (dev) se apunta al backend en :8000 del mismo host.
function resolveApiBase(): string {
  if (typeof window !== "undefined") {
    const { protocol, hostname, port } = window.location;
    if (port === "3000") {
      return `${protocol}//${hostname}:8000`;
    }
    return "";
  }
  const configured = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "";
  return configured || "http://localhost:8000";
}

// Base de la API (para peticiones que no pasan por `request`, como la subida
// por trozos con XMLHttpRequest).
export function apiBase(): string {
  return resolveApiBase();
}

// URL del WebSocket de sincronizacion en tiempo real. Se conecta DIRECTO al
// backend (NEXT_PUBLIC_API_URL) cuando esta configurado, porque los proxies
// HTTP no garantizan el reenvio de conexiones WebSocket de larga duracion;
// sin URL configurada se usa el mismo origen (dev/Caddy).
export function realtimeUrl(): string {
  if (typeof window === "undefined") return "";
  const configured = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "";
  const base =
    configured &&
    !configured.includes("localhost") &&
    !configured.includes("127.0.0.1")
      ? configured
      : resolveApiBase();
  const origin = (base || window.location.origin).replace(/^http/, "ws");
  return `${origin}/api/v1/ws`;
}

// El servidor valida el JWT. Aquí solo usamos el identificador para separar
// datos locales. Una pestaña ya abierta no debe adoptar otra cuenta en caliente.
export function sessionAccountId(token: string | null): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const { sub } = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof sub === "string" && sub.trim() ? sub : null;
  } catch {
    return null;
  }
}

let tabAccountId: string | null = null;

function storedToken() {
  try {
    return typeof window === "undefined" ? null : window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export const tokenStore = {
  // Solo al arrancar o al autenticarse explícitamente en esta pestaña.
  bindTab() {
    tabAccountId = sessionAccountId(storedToken());
  },
  localAccountId() {
    return tabAccountId ?? sessionAccountId(tokenStore.get());
  },
  get(): string | null {
    const token = storedToken();
    return tabAccountId && sessionAccountId(token) !== tabAccountId ? null : token;
  },
  set(token: string) {
    const previous = tabAccountId ?? sessionAccountId(storedToken());
    const next = sessionAccountId(token);
    if (previous && previous !== next) clearMemoryQueryCache(previous);
    window.localStorage.setItem(TOKEN_KEY, token);
    tabAccountId = next;
    window.dispatchEvent(new Event(TOKEN_CHANGED_EVENT));
  },
  clear() {
    if (tabAccountId && !tokenStore.get()) return;
    clearMemoryQueryCache();
    window.localStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent(new Event(TOKEN_CHANGED_EVENT));
  },
  subscribe(listener: () => void): () => void {
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea === window.localStorage && (event.key === TOKEN_KEY || event.key === null)) {
        listener();
      }
    };
    window.addEventListener(TOKEN_CHANGED_EVENT, listener);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(TOKEN_CHANGED_EVENT, listener);
      window.removeEventListener("storage", onStorage);
    };
  },
};

if (typeof configureQueryCacheSession === "function") {
  configureQueryCacheSession({
    getAccountId: () => tokenStore.localAccountId(),
    isAccountCurrent: (accountId) => {
      const current = tokenStore.get();
      return Boolean(current && sessionAccountId(current) === accountId);
    },
  });
}

export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Descarga autenticada de cualquier archivo generado por el backend.
async function downloadAuthenticated(path: string, filename: string, errorMessage: string) {
  const token = tokenStore.get();
  let response: Response;
  try {
    response = await fetch(`${resolveApiBase()}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
  } catch {
    throw new ApiError(0, "No se pudo iniciar la descarga. Comprueba tu conexión.");
  }
  if (!response.ok) {
    const messages: Record<number, string> = {
      401: "Vuelve a iniciar sesión para descargar el archivo.",
      403: "No tienes permiso para descargar el archivo.",
      404: "El archivo ya no está disponible.",
      502: "El almacenamiento no está disponible temporalmente. Vuelve a intentarlo.",
      503: "El almacenamiento no está disponible temporalmente. Vuelve a intentarlo.",
      504: "Se agotó el tiempo de descarga. Vuelve a intentarlo.",
    };
    throw new ApiError(response.status, messages[response.status] ?? errorMessage);
  }
  // Estas descargas siempre piden el archivo completo, sin rangos.
  const incomplete = "Descarga incompleta. Vuelve a intentarlo.";
  if (response.status === 206) throw new ApiError(206, incomplete);
  const blob = await response.blob().catch(() => {
    throw new ApiError(0, "Se interrumpió la descarga. Comprueba tu conexión.");
  });
  const length = response.headers.get("Content-Length");
  const encoding = response.headers.get("Content-Encoding");
  if (length !== null && (!encoding || encoding === "identity") && blob.size !== Number(length)) {
    throw new ApiError(0, incomplete);
  }

  if (token !== tokenStore.get()) throw new ApiError(0, "La sesión ha cambiado. Repite la descarga.");
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  try {
    anchor.href = url;
    anchor.download = filename;
    window.document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    // Permitir al navegador iniciar la descarga antes de liberar la URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

// Solo la actualización explícita de la copia necesita confirmar la escritura.
// Las lecturas habituales siguen sirviendo datos aunque no haya espacio local.
type ReadOptions = Pick<RequestInit, "cache" | "signal"> & { requireLocalCopy?: boolean };

function mutationInvalidationPrefix(path: string): string | null {
  const clean = path.split("?")[0] ?? path;
  const match = clean.match(/^(\/api\/v1\/[^/]+)/);
  return match ? match[1] : null;
}

async function request<T>(
  path: string,
  { requireLocalCopy, ...options }: RequestInit & ReadOptions = {},
): Promise<T> {
  const token = tokenStore.get();
  const method = (options.method ?? "GET").toUpperCase();
  // Los recibos y la presencia requieren datos vivos. Una respuesta guardada
  // tampoco puede confirmar que se haya enviado una mutación sin conexión.
  const cacheOwner = method === "GET" && options.cache !== "no-store" &&
    !path.startsWith("/api/v1/chat/") && !path.includes("/assignments")
    ? sessionAccountId(token)
    : null;
  const sessionIsCurrent = () => tokenStore.get() === token;

  const execute = async (): Promise<T> => {
    async function fallback() {
      if (requireLocalCopy || !cacheOwner || !sessionIsCurrent()) return null;
      const cached = await readCachedApiResponse<T>(path, cacheOwner);
      if (!cached || !sessionIsCurrent()) return null;
      writeQueryCache(path, cached.data, cacheOwner, {
        persist: false,
        stale: true,
        updatedAt: Date.parse(cached.savedAt) || Date.now(),
      });
      window.dispatchEvent(
        new CustomEvent(LOCAL_CACHE_EVENT, { detail: { path, savedAt: cached.savedAt } }),
      );
      return cached;
    }
    const headers = new Headers(options.headers);
    if (!(options.body instanceof FormData)) {
      headers.set("Content-Type", "application/json");
    }
    if (token) headers.set("Authorization", `Bearer ${token}`);

    let response: Response;
    try {
      response = await fetch(`${resolveApiBase()}${path}`, { ...options, headers });
    } catch {
      const cached = await fallback();
      if (cached) return cached.data;
      throw new ApiError(
        0,
        "No se pudo contactar con el servidor. Conéctate una vez para guardar una copia local.",
      );
    }

    if (response.status === 204 && !requireLocalCopy) {
      if (method !== "GET") {
        const prefix = mutationInvalidationPrefix(path);
        if (prefix) invalidateQueryPrefix(prefix);
      }
      return undefined as T;
    }

    const text = await response.text();
    let data: unknown = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        // Respuesta no JSON (p. ej. un error 500 en texto plano): se maneja abajo.
        data = null;
      }
    }

    if (!response.ok) {
      // El servidor puede estar despertando (Render) o caido: si ya hay copia
      // local, es mejor mostrar los datos guardados que una pantalla de error.
      if ([502, 503, 504].includes(response.status)) {
        const cached = await fallback();
        if (cached) return cached.data;
      }
      const structuredCode = extractErrorCode(data);
      throw new ApiError(response.status, extractErrorMessage(response.status, data), structuredCode);
    }

    if (cacheOwner && data !== null && sessionIsCurrent()) {
      writeQueryCache(path, data, cacheOwner, { persist: false, stale: false });
    }
    const saved = cacheOwner && data !== null && sessionIsCurrent() &&
      await cacheApiResponse(path, data, cacheOwner, sessionIsCurrent);
    if (requireLocalCopy && !saved) throw new ApiError(0, "No se pudo guardar la copia en el navegador.");
    if (method === "GET" && !sessionIsCurrent()) throw new ApiError(0, "La sesión ha cambiado.");

    if (method !== "GET") {
      const prefix = mutationInvalidationPrefix(path);
      if (prefix) invalidateQueryPrefix(prefix);
    }
    return data as T;
  };

  if (cacheOwner && !requireLocalCopy && !options.signal) {
    return dedupeQueryRequest(cacheOwner, path, execute);
  }
  return execute();
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & ReadOptions = {},
): Promise<T> {
  return request<T>(path, options);
}

const OUTBOX_KIND_PREFIXES: Record<OutboxEntityKind, string[]> = {
  task: ["/api/v1/tasks", "/api/v1/schedule/today"],
  important_date: ["/api/v1/important-dates"],
  grade: ["/api/v1/grades"],
  course: ["/api/v1/courses"],
  schedule_block: ["/api/v1/schedule"],
  focus_session: ["/api/v1/focus"],
};

if (typeof configureOfflineOutbox === "function") {
  configureOfflineOutbox({
    getAccountId: () => tokenStore.localAccountId(),
    executor: async (mutation) => {
      const token = tokenStore.get();
      if (!token || sessionAccountId(token) !== mutation.accountId) {
        return { ok: false, status: 401, retryable: false, errorMessage: "Sesión no activa." };
      }
      const headers = new Headers({ "Content-Type": "application/json", Authorization: `Bearer ${token}` });
      let response: Response;
      try {
        response = await fetch(`${resolveApiBase()}${mutation.path}`, {
          method: mutation.method,
          headers,
          body: mutation.body,
        });
      } catch {
        return { ok: false, status: 0, retryable: true };
      }
      if (response.status === 204) {
        return { ok: true, status: 204 };
      }
      const text = await response.text();
      let data: unknown = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }
      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          retryable: [502, 503, 504].includes(response.status),
          errorMessage: extractErrorMessage(response.status, data),
        };
      }
      return { ok: true, status: response.status, data };
    },
    onSynced: (accountId, syncedKinds) => {
      for (const kind of syncedKinds) {
        for (const prefix of OUTBOX_KIND_PREFIXES[kind] ?? []) {
          invalidateQueryPrefix(prefix, { accountId });
        }
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(OFFLINE_SYNCED_EVENT, { detail: { accountId, syncedKinds } }));
      }
    },
  });
}

function isOfflineTransportFailure(error: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  if (error instanceof ApiError) {
    return error.status === 0;
  }
  return false;
}

async function mutateOfflineCapable<T>(config: {
  kind: OutboxEntityKind;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  path: string;
  body?: unknown;
  targetId?: string;
  buildOptimistic: (accountId: string, tempId?: string) => T;
  applyToCache: (accountId: string, optimistic: T) => void;
}): Promise<T> {
  const accountId = tokenStore.localAccountId();
  const serializedBody = config.body !== undefined ? JSON.stringify(config.body) : undefined;
  const forceQueue = Boolean(config.targetId && isTempOfflineId(config.targetId));

  if (!forceQueue) {
    try {
      return await request<T>(config.path, {
        method: config.method,
        ...(serializedBody !== undefined ? { body: serializedBody } : {}),
      });
    } catch (error) {
      if (!accountId || !isOfflineTransportFailure(error)) {
        throw error;
      }
    }
  }

  if (!accountId) {
    throw new ApiError(0, "No se pudo contactar con el servidor.");
  }

  const tempId = config.method === "POST" ? createTempOfflineId() : undefined;
  const optimistic = config.buildOptimistic(accountId, tempId);
  config.applyToCache(accountId, optimistic);

  await enqueueOfflineMutation({
    accountId,
    kind: config.kind,
    method: config.method,
    path: config.path,
    ...(serializedBody !== undefined ? { body: serializedBody } : {}),
    ...(tempId ? { tempId } : {}),
    ...(config.targetId && isTempOfflineId(config.targetId) ? { targetTempId: config.targetId } : {}),
  });

  return optimistic;
}

export { flushOfflineOutbox };

function extractErrorCode(data: unknown): string | undefined {
  const body = (data ?? {}) as { detail?: unknown };
  if (body.detail && typeof body.detail === "object" && !Array.isArray(body.detail)) {
    const code = (body.detail as { code?: unknown }).code;
    if (typeof code === "string" && code.trim()) return code;
  }
  return undefined;
}

// Mensaje legible para errores de la API sin romperse con cuerpos no JSON ni
// con los arrays de validacion de FastAPI.
function extractErrorMessage(status: number, data: unknown): string {
  const body = (data ?? {}) as { detail?: unknown; message?: unknown };
  const detail = body.detail ?? body.message;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const structured = detail as { message?: unknown; reason?: unknown; code?: unknown };
    if (typeof structured.message === "string" && structured.message.trim()) return structured.message;
    if (typeof structured.reason === "string" && structured.reason.trim()) return structured.reason;
  }
  if (Array.isArray(detail)) {
    const first = detail[0] as { msg?: unknown } | undefined;
    if (first && typeof first.msg === "string" && first.msg.trim()) return first.msg;
  }
  if (status >= 500) {
    return "Error interno del servidor. Intentalo de nuevo en unos segundos.";
  }
  return `Error ${status}`;
}

export const api = {
  // --- Auth ---
  register: (body: {
    email: string;
    password: string;
    full_name?: string;
    timezone?: string;
    recovery_question?: string;
    recovery_answer?: string;
  }) =>
    request<{ access_token: string }>("/api/v1/auth/register", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  login: (body: { email: string; password: string }) =>
    request<{ access_token: string }>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  me: (options?: ReadOptions) => request<User>("/api/v1/auth/me", options),
  recoveryQuestion: (email: string) =>
    request<{ available: boolean; question: string | null }>(
      "/api/v1/auth/recovery/question",
      { method: "POST", body: JSON.stringify({ email }) },
    ),
  resetPassword: (body: { email: string; answer: string; new_password: string }) =>
    request<{ access_token: string }>("/api/v1/auth/recovery/reset", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateAccount: (body: { full_name: string; timezone: string }) =>
    request<User>("/api/v1/auth/me", { method: "PATCH", body: JSON.stringify(body) }),
  changeAccountPassword: (body: { current_password: string; new_password: string }) =>
    request<{ access_token: string }>("/api/v1/auth/password", { method: "PUT", body: JSON.stringify(body) }),
  deleteAccount: (body: { password: string; confirmation: string }) =>
    request<{ deleted: boolean }>("/api/v1/auth/me", {
      method: "DELETE",
      body: JSON.stringify(body),
    }),
  setRecovery: (body: { question: string; answer: string }) =>
    request<User>("/api/v1/auth/recovery", {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  // Tick azul del chat: acredita la cuenta con un correo institucional.
  requestVerification: (institutional_email: string) =>
    request<User>("/api/v1/auth/verification", {
      method: "POST",
      body: JSON.stringify({ institutional_email }),
    }),

  // --- Integraciones ---
  integrations: () => request<Integration[]>("/api/v1/integrations"),
  connectMoodle: (body: { base_url: string; token: string }) =>
    request<Integration>("/api/v1/integrations/moodle", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  googleAuthorizeUrl: () =>
    request<{ authorization_url: string }>("/api/v1/integrations/google/authorize-url"),
  connectGoogle: (body: { code: string; state?: string }) =>
    request<Integration>("/api/v1/integrations/google", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  disconnect: (id: string) =>
    request<void>(`/api/v1/integrations/${id}`, { method: "DELETE" }),
  importIcal: (body: { url?: string; ics_content?: string }) =>
    request<{
      imported: number;
      already_present: number;
      skipped_past: number;
      total_found: number;
    }>("/api/v1/integrations/ical/import", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // --- Sync ---
  triggerSync: (provider: Provider = "all") =>
    request<SyncResult[]>("/api/v1/sync", {
      method: "POST",
      body: JSON.stringify({ provider }),
    }),
  syncStatus: (options?: ReadOptions) => request<SyncLog[]>("/api/v1/sync/status", options),
  syncLogs: (limit = 20) => request<SyncLog[]>(`/api/v1/sync/logs?limit=${limit}`),

  // --- Cursos y tareas ---
  courses: (options?: ReadOptions & { includeArchived?: boolean }) =>
    request<Course[]>(
      options?.includeArchived ? "/api/v1/courses?include_archived=true" : "/api/v1/courses",
      options,
    ),
  createCourse: (body: { name: string; code?: string; color?: string; teacher?: string | null }) =>
    mutateOfflineCapable<Course>({
      kind: "course",
      method: "POST",
      path: "/api/v1/courses",
      body,
      buildOptimistic: (_accountId, tempId) => ({
        id: tempId ?? createTempOfflineId(),
        source: "manual",
        external_id: tempId ?? "",
        name: body.name,
        code: body.code ?? null,
        color: body.color ?? null,
        teacher: body.teacher ?? null,
        archived_at: null,
      }),
      applyToCache: (accountId, created) => {
        updateQueryCache<Course[]>(
          "/api/v1/courses",
          (current) => [...(current ?? []), created],
          accountId,
        );
      },
    }),
  updateCourse: (
    id: string,
    body: { name?: string; code?: string; color?: string; teacher?: string | null },
  ) =>
    mutateOfflineCapable<Course>({
      kind: "course",
      method: "PATCH",
      path: `/api/v1/courses/${id}`,
      body,
      targetId: id,
      buildOptimistic: (accountId) => {
        const existing = updateQueryCache<Course[]>("/api/v1/courses", (c) => c, accountId)?.find((c) => c.id === id);
        return {
          id,
          source: existing?.source ?? "manual",
          external_id: existing?.external_id ?? id,
          name: body.name ?? existing?.name ?? "",
          code: body.code !== undefined ? body.code : (existing?.code ?? null),
          color: body.color !== undefined ? body.color : (existing?.color ?? null),
          teacher: body.teacher !== undefined ? body.teacher : (existing?.teacher ?? null),
          archived_at: existing?.archived_at ?? null,
        };
      },
      applyToCache: (accountId, updated) => {
        updateQueryCache<Course[]>(
          "/api/v1/courses",
          (current) => (current ? current.map((item) => (item.id === id ? updated : item)) : [updated]),
          accountId,
        );
      },
    }),
  deleteCourse: (id: string) =>
    request<void>(`/api/v1/courses/${id}`, { method: "DELETE" }),
  restoreCourse: (id: string) =>
    request<Course>(`/api/v1/courses/${id}/restore`, { method: "POST" }),

  // --- Notas ---
  grades: (courseId?: string, options?: ReadOptions) =>
    request<Grade[]>(`/api/v1/grades${courseId ? `?course_id=${courseId}` : ""}`, options),
  gradeSummary: (options?: ReadOptions) => request<GradeSummary>("/api/v1/grades/summary", options),
  createGrade: (body: {
    trimester?: number | null;
    unit?: string | null;
    title: string;
    course_id?: string | null;
    score?: number | null;
    max_score?: number;
    weight?: number | null;
    graded_at?: string | null;
    notes?: string | null;
    is_exam?: boolean;
  }) =>
    mutateOfflineCapable<Grade>({
      kind: "grade",
      method: "POST",
      path: "/api/v1/grades",
      body,
      buildOptimistic: (_accountId, tempId) => {
        const nowIso = new Date().toISOString();
        const maxScore = body.max_score ?? 10;
        const percentage =
          typeof body.score === "number" && maxScore > 0 ? (body.score / maxScore) * 100 : null;
        return {
          id: tempId ?? createTempOfflineId(),
          course_id: body.course_id ?? null,
          title: body.title,
          score: body.score ?? null,
          max_score: maxScore,
          weight: body.weight ?? null,
          graded_at: body.graded_at ?? null,
          notes: body.notes ?? null,
          is_exam: body.is_exam ?? false,
          trimester: body.trimester ?? null,
          unit: body.unit ?? null,
          percentage,
          created_at: nowIso,
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, created) => {
        updateQueryCache<Grade[]>(
          "/api/v1/grades",
          (current) => [created, ...(current ?? [])],
          accountId,
        );
      },
    }),
  updateGrade: (
    id: string,
    body: {
      trimester?: number | null;
      unit?: string | null;
      title?: string;
      course_id?: string | null;
      score?: number | null;
      max_score?: number;
      weight?: number | null;
      graded_at?: string | null;
      notes?: string | null;
      is_exam?: boolean;
    },
  ) =>
    mutateOfflineCapable<Grade>({
      kind: "grade",
      method: "PATCH",
      path: `/api/v1/grades/${id}`,
      body,
      targetId: id,
      buildOptimistic: (accountId) => {
        const nowIso = new Date().toISOString();
        const existing = updateQueryCache<Grade[]>("/api/v1/grades", (c) => c, accountId)?.find((g) => g.id === id);
        const score = body.score !== undefined ? body.score : (existing?.score ?? null);
        const maxScore = body.max_score ?? existing?.max_score ?? 10;
        const percentage = typeof score === "number" && maxScore > 0 ? (score / maxScore) * 100 : null;
        return {
          id,
          course_id: body.course_id !== undefined ? body.course_id : (existing?.course_id ?? null),
          title: body.title ?? existing?.title ?? "",
          score,
          max_score: maxScore,
          weight: body.weight !== undefined ? body.weight : (existing?.weight ?? null),
          graded_at: body.graded_at !== undefined ? body.graded_at : (existing?.graded_at ?? null),
          notes: body.notes !== undefined ? body.notes : (existing?.notes ?? null),
          is_exam: body.is_exam ?? existing?.is_exam ?? false,
          trimester: body.trimester !== undefined ? body.trimester : (existing?.trimester ?? null),
          unit: body.unit !== undefined ? body.unit : (existing?.unit ?? null),
          percentage,
          created_at: existing?.created_at ?? nowIso,
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, updated) => {
        updateQueryCache<Grade[]>(
          "/api/v1/grades",
          (current) => (current ? current.map((item) => (item.id === id ? updated : item)) : [updated]),
          accountId,
        );
      },
    }),
  deleteGrade: (id: string) =>
    mutateOfflineCapable<void>({
      kind: "grade",
      method: "DELETE",
      path: `/api/v1/grades/${id}`,
      targetId: id,
      buildOptimistic: () => undefined,
      applyToCache: (accountId) => {
        updateQueryCache<Grade[]>(
          "/api/v1/grades",
          (current) => (current ? current.filter((item) => item.id !== id) : current),
          accountId,
        );
      },
    }),

  // --- Fechas importantes del calendario ---
  importantDates: (options?: ReadOptions) => request<ImportantDate[]>("/api/v1/important-dates", options),
  createImportantDate: (body: { title: string; date: string; notes?: string | null }) =>
    mutateOfflineCapable<ImportantDate>({
      kind: "important_date",
      method: "POST",
      path: "/api/v1/important-dates",
      body,
      buildOptimistic: (_accountId, tempId) => {
        const nowIso = new Date().toISOString();
        return {
          id: tempId ?? createTempOfflineId(),
          title: body.title,
          date: body.date,
          notes: body.notes ?? null,
          created_at: nowIso,
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, created) => {
        updateQueryCache<ImportantDate[]>(
          "/api/v1/important-dates",
          (current) => [...(current ?? []), created],
          accountId,
        );
      },
    }),
  updateImportantDate: (
    id: string,
    body: { title?: string; date?: string; notes?: string | null },
  ) =>
    mutateOfflineCapable<ImportantDate>({
      kind: "important_date",
      method: "PATCH",
      path: `/api/v1/important-dates/${id}`,
      body,
      targetId: id,
      buildOptimistic: (accountId) => {
        const nowIso = new Date().toISOString();
        const existing = updateQueryCache<ImportantDate[]>("/api/v1/important-dates", (c) => c, accountId)?.find((d) => d.id === id);
        return {
          id,
          title: body.title ?? existing?.title ?? "",
          date: body.date ?? existing?.date ?? nowIso.slice(0, 10),
          notes: body.notes !== undefined ? body.notes : (existing?.notes ?? null),
          created_at: existing?.created_at ?? nowIso,
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, updated) => {
        updateQueryCache<ImportantDate[]>(
          "/api/v1/important-dates",
          (current) => (current ? current.map((item) => (item.id === id ? updated : item)) : [updated]),
          accountId,
        );
      },
    }),
  deleteImportantDate: (id: string) =>
    mutateOfflineCapable<void>({
      kind: "important_date",
      method: "DELETE",
      path: `/api/v1/important-dates/${id}`,
      targetId: id,
      buildOptimistic: () => undefined,
      applyToCache: (accountId) => {
        updateQueryCache<ImportantDate[]>(
          "/api/v1/important-dates",
          (current) => (current ? current.filter((item) => item.id !== id) : current),
          accountId,
        );
      },
    }),

  // --- Horario ---
  timetable: () => request<TimetableEntry[]>("/api/v1/timetable", { cache: "no-store" }),
  createTimetableEntry: (body: {
    day_of_week: number;
    start_time: string;
    end_time: string;
    title?: string | null;
    course_id?: string | null;
    location?: string | null;
  }) =>
    request<TimetableEntry>("/api/v1/timetable", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateTimetableEntry: (
    id: string,
    body: {
      day_of_week?: number;
      start_time?: string;
      end_time?: string;
      title?: string | null;
      course_id?: string | null;
      location?: string | null;
      expected_updated_at?: string | null;
    },
  ) =>
    request<TimetableEntry>(`/api/v1/timetable/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  replaceTimetable: (
    entries: Array<{
      day_of_week: number;
      start_time: string;
      end_time: string;
      title?: string | null;
      course_id?: string | null;
      location?: string | null;
    }>,
    expectedEntries?: TimetableEntrySnapshot[],
  ) =>
    request<TimetableEntry[]>("/api/v1/timetable", {
      method: "PUT",
      body: JSON.stringify({
        entries,
        ...(expectedEntries !== undefined ? { expected_entries: expectedEntries } : {}),
      }),
    }),
  deleteTimetableEntry: (id: string, expectedUpdatedAt?: string | null) => {
    const query = expectedUpdatedAt
      ? `?expected_updated_at=${encodeURIComponent(expectedUpdatedAt)}`
      : "";
    return request<void>(`/api/v1/timetable/${id}${query}`, { method: "DELETE" });
  },
  tasks: (params?: { status?: string; course_id?: string }, options?: ReadOptions) => {
    const query = new URLSearchParams(params as Record<string, string>).toString();
    return request<Task[]>(`/api/v1/tasks${query ? `?${query}` : ""}`, options);
  },
  optimizedPlan: (options?: ReadOptions) => request<OptimizedPlan>("/api/v1/tasks/optimized", options),
  overduePrompts: () => request<{ tasks: Task[]; remaining: number }>("/api/v1/tasks/overdue-prompts", { method: "POST" }),
  snoozeTask: (id: string, until: string | null) => request<Task>(`/api/v1/tasks/${id}/snooze`, { method: "PUT", body: JSON.stringify({ until }) }),
  replan: () => request<OptimizedPlan>("/api/v1/tasks/replan", { method: "POST" }),
  completeTask: (id: string) =>
    mutateOfflineCapable<Task>({
      kind: "task",
      method: "POST",
      path: `/api/v1/tasks/${id}/complete`,
      targetId: id,
      buildOptimistic: (accountId) => {
        const nowIso = new Date().toISOString();
        const existing = updateQueryCache<Task[]>("/api/v1/tasks", (c) => c, accountId)?.find((t) => t.id === id);
        return {
          ...(existing ?? {
            id,
            user_id: accountId,
            course_id: null,
            source: "manual" as const,
            external_id: id,
            title: "",
            description: null,
            due_at: null,
            estimated_minutes: 30,
            priority: "short_task" as const,
            target_start_at: null,
            target_end_at: null,
            parent_task_id: null,
            created_at: nowIso,
          }),
          status: "completed",
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, updated) => {
        updateQueryCache<Task[]>(
          "/api/v1/tasks",
          (current) => (current ? current.map((item) => (item.id === id ? updated : item)) : [updated]),
          accountId,
        );
      },
    }),
  declareTaskDelivery: (id: string, body: { note?: string; url?: string }) =>
    mutateOfflineCapable<Task>({
      kind: "task",
      method: "POST",
      path: `/api/v1/tasks/${id}/delivery`,
      body,
      targetId: id,
      buildOptimistic: (accountId) => {
        const nowIso = new Date().toISOString();
        const existing = updateQueryCache<Task[]>("/api/v1/tasks", (c) => c, accountId)?.find((t) => t.id === id);
        return {
          ...(existing ?? {
            id,
            user_id: accountId,
            course_id: null,
            source: "manual" as const,
            external_id: id,
            title: "",
            description: null,
            due_at: null,
            estimated_minutes: 30,
            priority: "short_task" as const,
            status: "completed" as const,
            target_start_at: null,
            target_end_at: null,
            parent_task_id: null,
            created_at: nowIso,
          }),
          status: "completed",
          delivery_status: "declared",
          delivered_at: nowIso,
          delivery_note: body.note ?? null,
          delivery_url: body.url ?? null,
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, updated) => {
        updateQueryCache<Task[]>(
          "/api/v1/tasks",
          (current) => (current ? current.map((item) => (item.id === id ? updated : item)) : [updated]),
          accountId,
        );
      },
    }),
  undoTaskDelivery: (id: string) =>
    mutateOfflineCapable<Task>({
      kind: "task",
      method: "DELETE",
      path: `/api/v1/tasks/${id}/delivery`,
      targetId: id,
      buildOptimistic: (accountId) => {
        const nowIso = new Date().toISOString();
        const existing = updateQueryCache<Task[]>("/api/v1/tasks", (c) => c, accountId)?.find((t) => t.id === id);
        return {
          ...(existing ?? {
            id,
            user_id: accountId,
            course_id: null,
            source: "manual" as const,
            external_id: id,
            title: "",
            description: null,
            due_at: null,
            estimated_minutes: 30,
            priority: "short_task" as const,
            target_start_at: null,
            target_end_at: null,
            parent_task_id: null,
            created_at: nowIso,
          }),
          status: "pending",
          delivery_status: "none",
          delivered_at: null,
          delivery_note: null,
          delivery_url: null,
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, updated) => {
        updateQueryCache<Task[]>(
          "/api/v1/tasks",
          (current) => (current ? current.map((item) => (item.id === id ? updated : item)) : [updated]),
          accountId,
        );
      },
    }),
  deleteTask: (id: string) =>
    mutateOfflineCapable<void>({
      kind: "task",
      method: "DELETE",
      path: `/api/v1/tasks/${id}`,
      targetId: id,
      buildOptimistic: () => undefined,
      applyToCache: (accountId) => {
        updateQueryCache<Task[]>(
          "/api/v1/tasks",
          (current) => (current ? current.filter((item) => item.id !== id) : current),
          accountId,
        );
      },
    }),
  createTask: (body: {
    title: string;
    description?: string;
    due_at?: string;
    estimated_minutes?: number;
    course_id?: string;
    priority?: TaskPriority;
  }) =>
    mutateOfflineCapable<Task>({
      kind: "task",
      method: "POST",
      path: "/api/v1/tasks",
      body,
      buildOptimistic: (accountId, tempId) => {
        const nowIso = new Date().toISOString();
        const id = tempId ?? createTempOfflineId();
        return {
          id,
          user_id: accountId,
          course_id: body.course_id ?? null,
          source: "manual",
          external_id: id,
          title: body.title,
          description: body.description ?? null,
          due_at: body.due_at ?? null,
          estimated_minutes: body.estimated_minutes ?? 30,
          priority: body.priority ?? "short_task",
          status: "pending",
          delivery_status: "none",
          target_start_at: null,
          target_end_at: null,
          parent_task_id: null,
          created_at: nowIso,
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, created) => {
        updateQueryCache<Task[]>(
          "/api/v1/tasks",
          (current) => [...(current ?? []), created],
          accountId,
        );
      },
    }),
  updateTask: (
    id: string,
    body: {
      title?: string;
      description?: string | null;
      due_at?: string | null;
      estimated_minutes?: number;
      course_id?: string | null;
      status?: TaskStatus;
      priority?: TaskPriority;
    },
  ) =>
    mutateOfflineCapable<Task>({
      kind: "task",
      method: "PATCH",
      path: `/api/v1/tasks/${id}`,
      body,
      targetId: id,
      buildOptimistic: (accountId) => {
        const nowIso = new Date().toISOString();
        const existing = updateQueryCache<Task[]>("/api/v1/tasks", (c) => c, accountId)?.find((t) => t.id === id);
        return {
          id,
          user_id: existing?.user_id ?? accountId,
          course_id: body.course_id !== undefined ? body.course_id : (existing?.course_id ?? null),
          source: existing?.source ?? "manual",
          external_id: existing?.external_id ?? id,
          title: body.title ?? existing?.title ?? "",
          description: body.description !== undefined ? body.description : (existing?.description ?? null),
          due_at: body.due_at !== undefined ? body.due_at : (existing?.due_at ?? null),
          estimated_minutes: body.estimated_minutes ?? existing?.estimated_minutes ?? 30,
          priority: body.priority ?? existing?.priority ?? "short_task",
          status: body.status ?? existing?.status ?? "pending",
          delivery_status: existing?.delivery_status,
          target_start_at: existing?.target_start_at ?? null,
          target_end_at: existing?.target_end_at ?? null,
          parent_task_id: existing?.parent_task_id ?? null,
          created_at: existing?.created_at ?? nowIso,
          updated_at: nowIso,
        };
      },
      applyToCache: (accountId, updated) => {
        updateQueryCache<Task[]>(
          "/api/v1/tasks",
          (current) => (current ? current.map((item) => (item.id === id ? updated : item)) : [updated]),
          accountId,
        );
      },
    }),

  // --- Agenda y disponibilidad ---
  today: (options?: ReadOptions) => request<DailyAgenda>("/api/v1/schedule/today", options),
  day: (date: string) => request<DailyAgenda>(`/api/v1/schedule/day?date=${date}`),
  scheduleBlocks: (options?: ReadOptions) => request<ScheduleBlock[]>("/api/v1/schedule/blocks", options),
  createBlock: (body: Omit<ScheduleBlock, "id">) =>
    mutateOfflineCapable<ScheduleBlock>({
      kind: "schedule_block",
      method: "POST",
      path: "/api/v1/schedule/blocks",
      body,
      buildOptimistic: (_accountId, tempId) => ({
        id: tempId ?? createTempOfflineId(),
        ...body,
      }),
      applyToCache: (accountId, created) => {
        updateQueryCache<ScheduleBlock[]>(
          "/api/v1/schedule/blocks",
          (current) => [...(current ?? []), created],
          accountId,
        );
      },
    }),
  deleteBlock: (id: string) =>
    mutateOfflineCapable<void>({
      kind: "schedule_block",
      method: "DELETE",
      path: `/api/v1/schedule/blocks/${id}`,
      targetId: id,
      buildOptimistic: () => undefined,
      applyToCache: (accountId) => {
        updateQueryCache<ScheduleBlock[]>(
          "/api/v1/schedule/blocks",
          (current) => (current ? current.filter((item) => item.id !== id) : current),
          accountId,
        );
      },
    }),

  // --- Asistente de IA ---
  confirmAction: (proposalId: string, approve: boolean) =>
    request<ChatResponse>("/api/v1/assistant/confirm", {
      method: "POST",
      body: JSON.stringify({ proposal_id: proposalId, approve }),
    }),
  assistantOperation: (requestId: string, documentId?: string | null) => {
    const query = documentId ? `?document_id=${encodeURIComponent(documentId)}` : "";
    return request<ChatResponse>(`/api/v1/assistant/operations/${encodeURIComponent(requestId)}${query}`, { cache: "no-store" });
  },
  assistantProposal: (proposalId: string, documentId?: string | null) => {
    const query = documentId ? `?document_id=${encodeURIComponent(documentId)}` : "";
    return request<import("@/lib/types").ProposalStatus>(
      `/api/v1/assistant/proposals/${encodeURIComponent(proposalId)}${query}`, { cache: "no-store" },
    );
  },
  assistantExport: () => request<AssistantMessage[]>("/api/v1/assistant/messages/export", { cache: "no-store" }),

  // --- Archivos (documentos por asignatura) ---
  files: async (courseId?: string, classId?: string, options?: ReadOptions) => {
    const params = new URLSearchParams();
    if (courseId) params.set("course_id", courseId);
    if (classId) params.set("class_id", classId);
    const query = params.toString();
    const documents = await request<DocumentFile[]>(
      `/api/v1/files${query ? `?${query}` : ""}`,
      options,
    );
    return documents.map(normalizeDocumentFilename);
  },
  uploadFile: async (file: File, courseId?: string | null) => {
    const form = new FormData();
    form.append("file", file);
    if (courseId) form.append("course_id", courseId);
    const document = await request<DocumentFile>("/api/v1/files", {
      method: "POST",
      body: form,
    });
    return normalizeDocumentFilename(document);
  },
  // Datos vivos del servidor: nunca se sirven desde la caché sin conexión.
  storageUsage: () => request<StorageUsage>("/api/v1/files/usage", { cache: "no-store" }),
  deleteFile: (id: string) =>
    request<void>(`/api/v1/files/${id}`, { method: "DELETE" }),
  // Descarga autenticada en memoria. Se usa para renderizar PDFs en canvas.
  fileBlob: async (id: string): Promise<Blob> => {
    const token = tokenStore.get();
    const response = await fetch(`${resolveApiBase()}/api/v1/files/${id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!response.ok) throw new ApiError(response.status, "No se pudo cargar el archivo");
    return response.blob();
  },
  // Devuelve una URL temporal (blob) para mostrar una imagen con autenticacion.
  fileObjectUrl: async (id: string): Promise<string> => {
    const blob = await api.fileBlob(id);
    return URL.createObjectURL(blob);
  },
  downloadFile: (id: string, filename: string) =>
    downloadAuthenticated(
      `/api/v1/files/${id}/download`,
      normalizeFilename(filename),
      "No se pudo descargar el archivo",
    ),

  // --- Cuadernos de notas ---
  notebookMessages: (id: string) => request<NotebookChatMessage[]>(`/api/v1/notebooks/${id}/messages`),
  notebook: (id: string, cache?: RequestCache) => request<Notebook>(`/api/v1/notebooks/${id}`, { cache }),
  notebooks: (options?: ReadOptions) => request<Notebook[]>("/api/v1/notebooks", options),
  createNotebook: (body: { title?: string; color?: string; content?: string }) =>
    request<Notebook>("/api/v1/notebooks", { method: "POST", body: JSON.stringify(body) }),
  updateNotebook: (
    id: string,
    body: { title?: string; color?: string; content?: string },
  ) => request<Notebook>(`/api/v1/notebooks/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteNotebook: (id: string) =>
    request<void>(`/api/v1/notebooks/${id}`, { method: "DELETE" }),
  downloadNotebookWord: (id: string, filename: string) =>
    downloadAuthenticated(
      `/api/v1/notebooks/${id}/word`,
      filename.endsWith(".docx") ? filename : `${filename}.docx`,
      "No se pudo exportar el cuaderno a Word",
    ),
  downloadStudioWord: (id: string, filename: string) =>
    downloadAuthenticated(
      `/api/v1/studio/outputs/${id}/word`,
      filename.endsWith(".docx") ? filename : `${filename}.docx`,
      "No se pudo exportar a Word",
    ),
  exportDataSummary: () =>
    request<AccountDataSummary>("/api/v1/exports/summary", { cache: "no-store" }),
  exportAccountJson: () =>
    downloadAuthenticated(
      "/api/v1/exports/account.json",
      "atlantium-mis-datos.json",
      "No se pudo exportar la copia completa en JSON",
    ),
  exportTasksExcel: () =>
    downloadAuthenticated(
      "/api/v1/exports/tasks.xlsx",
      "tareas-atlantium.xlsx",
      "No se pudo exportar las tareas a Excel",
    ),
  exportNotebooksExcel: () =>
    downloadAuthenticated(
      "/api/v1/exports/notebooks.xlsx",
      "cuadernos-atlantium.xlsx",
      "No se pudo exportar los cuadernos a Excel",
    ),
  shareNotebook: (id: string, body: { class_id: string; permission: "read" | "edit" }) =>
    request<Notebook>(`/api/v1/notebooks/${id}/share`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  unshareNotebook: (id: string) =>
    request<Notebook>(`/api/v1/notebooks/${id}/share`, { method: "DELETE" }),
  classNotebooks: (id: string, options?: ReadOptions) =>
    request<Notebook[]>(`/api/v1/classes/${id}/notebooks`, options),
  notebookSources: (id: string) =>
    request<NotebookSource[]>(`/api/v1/notebooks/${id}/sources`),
  addNotebookSource: (id: string, body: { book_id?: string; document_id?: string }) =>
    request<NotebookSource>(`/api/v1/notebooks/${id}/sources`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  removeNotebookSource: (id: string, sourceId: string) =>
    request<void>(`/api/v1/notebooks/${id}/sources/${sourceId}`, { method: "DELETE" }),

  // --- Repaso: flashcards y examenes ---
  flashcards: (params?: { due_only?: boolean; notebook_id?: string }, options?: { cache: "no-store" }) => {
    const query = new URLSearchParams();
    if (params?.due_only) query.set("due_only", "true");
    if (params?.notebook_id) query.set("notebook_id", params.notebook_id);
    return request<Flashcard[]>(`/api/v1/flashcards${query.size ? `?${query}` : ""}`, options);
  },
  createFlashcard: (body: { front: string; back: string; notebook_id?: string | null }) =>
    request<Flashcard>("/api/v1/flashcards", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  importFlashcards: (flashcards: { front: string; back: string; notebook_id: string | null }[]) =>
    request<FlashcardsGenerated>("/api/v1/flashcards/bulk", {
      method: "POST",
      body: JSON.stringify({ flashcards }),
      redirect: "error",
      signal: AbortSignal.timeout(45_000),
    }),
  updateFlashcard: (id: string, body: { front?: string; back?: string }) =>
    request<Flashcard>(`/api/v1/flashcards/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteFlashcard: (id: string) =>
    request<void>(`/api/v1/flashcards/${id}`, { method: "DELETE" }),
  generateFlashcards: (notebookId: string) =>
    request<FlashcardsGenerated>("/api/v1/flashcards/generate", {
      method: "POST",
      body: JSON.stringify({ notebook_id: notebookId }),
    }),
  reviewFlashcard: (id: string, quality: number) =>
    request<{ card: Flashcard; next_due: string; interval_days: number }>(
      `/api/v1/flashcards/${id}/review`,
      { method: "POST", body: JSON.stringify({ quality }) },
    ),
  flashcardStats: (options?: ReadOptions) => request<FlashcardStats>("/api/v1/flashcards/stats", options),
  quizzes: (options?: ReadOptions) => request<Quiz[]>("/api/v1/quizzes", options),
  generateQuiz: (notebookId: string) =>
    request<Quiz>("/api/v1/quizzes/generate", {
      method: "POST",
      body: JSON.stringify({ notebook_id: notebookId }),
    }),
  createManualQuiz: (body: ManualQuizWrite) =>
    request<Quiz>("/api/v1/quizzes", { method: "POST", body: JSON.stringify(body) }),
  updateManualQuiz: (id: string, body: ManualQuizWrite) =>
    request<Quiz>(`/api/v1/quizzes/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  submitQuiz: (id: string, answers: number[], expectedQuestions?: QuizQuestion[]) =>
    request<QuizResult>(`/api/v1/quizzes/${id}/submit`, {
      method: "POST",
      body: JSON.stringify({ answers, expected_questions: expectedQuestions }),
    }),
  deleteQuiz: (id: string) =>
    request<void>(`/api/v1/quizzes/${id}`, { method: "DELETE" }),

  // --- Enfoque (Pomodoro) ---
  focusStats: (options?: ReadOptions) => request<FocusStats>("/api/v1/focus/stats", options),
  focusSessions: (limit = 20, options?: ReadOptions) =>
    request<FocusSession[]>(`/api/v1/focus/sessions?limit=${limit}`, options),
  logFocusSession: (minutes: number, kind: "focus" | "break" = "focus", clientSessionId?: string, signal?: AbortSignal) =>
    request<FocusSession>("/api/v1/focus/sessions", {
      method: "POST",
      body: JSON.stringify({ minutes, kind, client_session_id: clientSessionId }),
      signal,
    }),

  // --- Importar horario y transcribir ---
  importTimetable: (
    documentId: string,
    replace = false,
    expectedEntries?: TimetableEntrySnapshot[],
  ) =>
    request<TimetableImportResult>("/api/v1/timetable/import", {
      method: "POST",
      body: JSON.stringify({
        document_id: documentId,
        replace,
        ...(replace && expectedEntries !== undefined
          ? { expected_entries: expectedEntries }
          : {}),
      }),
    }),

  // --- Subidas por trozos (archivos grandes, reanudables) ---
  createUpload: (body: {
    filename: string;
    size_bytes: number;
    content_type?: string;
    course_id?: string | null;
    class_id?: string | null;
  }) =>
    request<UploadSession>("/api/v1/files/uploads", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  uploadStatus: (id: string) => request<UploadSession>(`/api/v1/files/uploads/${id}`),
  completeUpload: async (id: string) => {
    const document = await request<DocumentFile>(
      `/api/v1/files/uploads/${id}/complete`,
      { method: "POST" },
    );
    return normalizeDocumentFilename(document);
  },
  abortUpload: (id: string) =>
    request<void>(`/api/v1/files/uploads/${id}`, { method: "DELETE" }),

  // --- Clases compartidas (codigo, chat, calendario y archivos) ---
  classes: async (options?: ReadOptions) => filterDeletedClasses(await request<SharedClass[]>("/api/v1/classes", options)),
  createClass: async (body: { name: string; description?: string }) => {
    const created = await request<SharedClass>("/api/v1/classes", {
      method: "POST",
      body: JSON.stringify(body),
    });
    unmarkClassDeleted(created.id);
    return created;
  },
  joinClass: async (code: string) => {
    const joined = await request<SharedClass>("/api/v1/classes/join", {
      method: "POST",
      body: JSON.stringify({ code }),
    });
    unmarkClassDeleted(joined.id);
    await deleteCachedApiResponse("/api/v1/classes");
    return joined;
  },
  classDetail: (id: string, options?: ReadOptions) => request<ClassDetail>(`/api/v1/classes/${id}`, options),
  updateClass: (id: string, body: { name?: string; description?: string | null }) =>
    request<SharedClass>(`/api/v1/classes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  regenerateClassCode: (id: string) =>
    request<SharedClass>(`/api/v1/classes/${id}/regenerate-code`, { method: "POST" }),
  deleteClass: async (id: string) => {
    await request<void>(`/api/v1/classes/${id}`, { method: "DELETE" });
    // Persistimos el borrado y limpiamos la copia local antes de navegar:
    // así el listado no puede resucitar la clase desde IndexedDB.
    markClassDeleted(id);
    await clearClassLocalCache(id);
    notifyClassDeleted(id);
  },
  setClassPermission: (id: string, userId: string, permission: ClassPermission, enabled: boolean) =>
    request<ClassDetail>(`/api/v1/classes/${id}/members/${userId}/permissions`, {
      method: "PATCH",
      body: JSON.stringify({ permission, enabled }),
    }),
  expelClassMember: (id: string, userId: string) =>
    request<ClassDetail>(`/api/v1/classes/${id}/members/${userId}`, { method: "DELETE" }),
  leaveClass: async (id: string) => {
    await request<void>(`/api/v1/classes/${id}/leave`, { method: "POST" });
    markClassDeleted(id);
    await clearClassLocalCache(id);
    notifyClassDeleted(id);
  },
  classMessages: (id: string, limit = 100, options?: ReadOptions) =>
    request<ClassMessage[]>(`/api/v1/classes/${id}/messages?limit=${limit}`, options),
  searchClassMessages: (
    id: string,
    query: string,
    cursor: ClassMessageSearchCursor | null,
    signal: AbortSignal,
  ) => {
    const params = new URLSearchParams({ q: query });
    if (cursor) {
      params.set("before", cursor.created_at);
      params.set("before_id", cursor.id);
    }
    return request<ClassMessageSearchPage>(`/api/v1/classes/${id}/messages/search?${params}`, {
      cache: "no-store",
      signal,
    });
  },
  sendClassMessage: (id: string, body: { content: string; kind?: "message" | "announcement"; parent_id?: string }) =>
    request<ClassMessage>(`/api/v1/classes/${id}/messages`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateClassMessage: (id: string, messageId: string, body: { pinned: boolean }) =>
    request<ClassMessage>(`/api/v1/classes/${id}/messages/${messageId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteClassMessage: (id: string, messageId: string) =>
    request<void>(`/api/v1/classes/${id}/messages/${messageId}`, { method: "DELETE" }),
  classEvents: (id: string, options?: ReadOptions) => request<ClassEvent[]>(`/api/v1/classes/${id}/events`, options),
  createClassEvent: (
    id: string,
    body: {
      title: string;
      start_at: string;
      end_at?: string | null;
      description?: string | null;
      location?: string | null;
      all_day?: boolean;
      is_exam?: boolean;
    },
  ) =>
    request<ClassEvent>(`/api/v1/classes/${id}/events`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateClassEvent: (
    id: string,
    eventId: string,
    body: {
      title?: string;
      start_at?: string;
      end_at?: string | null;
      description?: string | null;
      location?: string | null;
      all_day?: boolean;
      is_exam?: boolean;
    },
  ) =>
    request<ClassEvent>(`/api/v1/classes/${id}/events/${eventId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteClassEvent: (id: string, eventId: string) =>
    request<void>(`/api/v1/classes/${id}/events/${eventId}`, { method: "DELETE" }),
  classFiles: (id: string, options?: ReadOptions) => request<DocumentFile[]>(`/api/v1/files?class_id=${id}`, options),

  // --- Trabajo de clase (tareas y entregas) ---
  classAssignments: (id: string) =>
    request<ClassAssignment[]>(`/api/v1/classes/${id}/assignments`),
  createClassAssignment: (
    id: string,
    body: { title: string; description?: string | null; due_at?: string | null },
  ) =>
    request<ClassAssignment>(`/api/v1/classes/${id}/assignments`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateClassAssignment: (
    id: string,
    assignmentId: string,
    body: { title?: string; description?: string | null; due_at?: string | null },
  ) =>
    request<ClassAssignment>(`/api/v1/classes/${id}/assignments/${assignmentId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteClassAssignment: (id: string, assignmentId: string) =>
    request<void>(`/api/v1/classes/${id}/assignments/${assignmentId}`, {
      method: "DELETE",
    }),
  setAssignmentCompletion: (id: string, assignmentId: string, completed: boolean) =>
    request<ClassAssignment>(`/api/v1/classes/${id}/assignments/${assignmentId}/completion`, {
      method: "PUT",
      body: JSON.stringify({ completed }),
    }),

  // --- Biblioteca de libros completos ---
  books: (options?: ReadOptions) => request<Book[]>("/api/v1/books", options),
  book: (id: string) => request<BookDetail>(`/api/v1/books/${id}`),
  importBook: (body: {
    document_id: string;
    title?: string | null;
    author?: string | null;
    course_id?: string | null;
  }) =>
    request<Book>("/api/v1/books/import", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateBook: (
    id: string,
    body: { title?: string; author?: string | null; cover_color?: string; course_id?: string | null },
  ) =>
    request<Book>(`/api/v1/books/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteBook: (id: string) => request<void>(`/api/v1/books/${id}`, { method: "DELETE" }),
  reprocessBook: (id: string) =>
    request<Book>(`/api/v1/books/${id}/reprocess`, { method: "POST" }),
  bookSection: (id: string, index: number) =>
    request<BookSection>(`/api/v1/books/${id}/sections/${index}`),
  updateBookProgress: (id: string, body: { section_index: number; percent?: number }) =>
    request<Book>(`/api/v1/books/${id}/progress`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  bookMessages: (id: string) => request<BookMessage[]>(`/api/v1/books/${id}/messages`),
  // --- Materiales históricos ---
  studioOutputs: () => request<AiOutput[]>("/api/v1/studio/outputs", { cache: "no-store" }),

  // --- Reportes de fallos y sugerencias ---
  submitFeedback: (body: {
    category: "bug" | "suggestion" | "other";
    message: string;
    route?: string | null;
    app_version?: string | null;
    platform?: "web" | "desktop";
  }) =>
    request<{
      id: string;
      category: "bug" | "suggestion" | "other";
      message: string;
      route: string | null;
      app_version: string | null;
      platform: "web" | "desktop";
      created_at: string;
    }>("/api/v1/feedback", {
      method: "POST",
      body: JSON.stringify(body),
    }),
};


// --- Chat en directo -------------------------------------------------------
import type {
  ChatConversation as ChatConversationModel,
  ChatMessage as ChatMessageModel,
  ChatSearchConversation,
  ChatSearchMessage,
  ChatSearchPage,
  ChatUser as ChatUserModel,
  UsernameAvailability,
} from "@/lib/types";

export const chatApi = {
  presence: (conversationId: string) =>
    request<ChatUserModel[]>(`/api/v1/chat/conversations/${conversationId}/presence`),
  markAllDelivered: () =>
    request<void>("/api/v1/chat/delivered", { method: "POST" }),
  conversations: (signal?: AbortSignal, include?: string) =>
    request<ChatConversationModel[]>(
      `/api/v1/chat/conversations${include ? `?include=${encodeURIComponent(include)}` : ""}`,
      { signal },
    ),
  conversation: (id: string, signal?: AbortSignal) =>
    request<ChatConversationModel>(`/api/v1/chat/conversations/${id}`, { signal }),
  hiddenConversations: (signal?: AbortSignal) =>
    request<ChatConversationModel[]>("/api/v1/chat/conversations?hidden=true", { signal }),
  setHidden: (id: string, hidden: boolean) =>
    request<void>(`/api/v1/chat/conversations/${id}/hidden`, {
      method: hidden ? "PUT" : "DELETE",
    }),
  searchConversations: (q: string, cursor: string | null, signal: AbortSignal) => {
    const params = new URLSearchParams({ q });
    if (cursor) params.set("cursor", cursor);
    return request<ChatSearchPage<ChatSearchConversation>>(
      `/api/v1/chat/search/conversations?${params}`, { signal },
    );
  },
  searchMessages: (
    q: string, conversationId: string | undefined, cursor: string | null, signal: AbortSignal,
  ) => {
    const params = new URLSearchParams({ q });
    if (conversationId) params.set("conversation_id", conversationId);
    if (cursor) params.set("cursor", cursor);
    return request<ChatSearchPage<ChatSearchMessage>>(
      `/api/v1/chat/search/messages?${params}`, { signal },
    );
  },
  messageContext: (conversationId: string, messageId: string, signal: AbortSignal) =>
    request<ChatMessageModel[]>(
      `/api/v1/chat/conversations/${conversationId}/messages/${messageId}/context`, { signal },
    ),
  users: (q: string) =>
    request<ChatUserModel[]>(`/api/v1/chat/users?q=${encodeURIComponent(q)}`),
  createConversation: (body: {
    kind: "direct" | "group";
    title?: string | null;
    member_ids?: string[];
    usernames?: string[];
  }) =>
    request<ChatConversationModel>("/api/v1/chat/conversations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  invite: (conversationId: string, username: string) =>
    request<ChatConversationModel>(
      `/api/v1/chat/conversations/${conversationId}/members`,
      { method: "POST", body: JSON.stringify({ username }) },
    ),
  messages: (conversationId: string, before?: string, signal?: AbortSignal) =>
    request<ChatMessageModel[]>(
      `/api/v1/chat/conversations/${conversationId}/messages${
        before ? `?before=${encodeURIComponent(before)}` : ""
      }`,
      { signal },
    ),
  // Recupera solo lo posterior al ultimo mensaje confirmado. No inicia polling
  // ni modifica estado de la vista; el llamador puede cancelar al cambiar de hilo.
  messagesSince: async (
    conversationId: string,
    afterId: string | null,
    signal?: AbortSignal,
  ): Promise<ChatMessageModel[]> => {
    const limit = 200;
    const messages: ChatMessageModel[] = [];
    const seen = new Set<string>(afterId ? [afterId] : []);
    let cursor = afterId ?? "start";
    while (true) {
      signal?.throwIfAborted();
      const page = await request<ChatMessageModel[]>(
        `/api/v1/chat/conversations/${conversationId}/messages?after=${encodeURIComponent(cursor)}&limit=${limit}`,
        { signal },
      );
      signal?.throwIfAborted();
      if (!page.length) return messages;
      const nextCursor = page[page.length - 1].id;
      if (seen.has(nextCursor)) {
        throw new ApiError(502, "No se pudo avanzar al recuperar los mensajes.");
      }
      for (const message of page) {
        if (!seen.has(message.id)) {
          seen.add(message.id);
          messages.push(message);
        }
      }
      if (page.length < limit) return messages;
      cursor = nextCursor;
    }
  },
  markRead: (conversationId: string, throughId?: string) =>
    request<void>(`/api/v1/chat/conversations/${conversationId}/read${throughId ? `?through=${encodeURIComponent(throughId)}` : ""}`, {
      method: "POST",
    }),
  markDelivered: (conversationId: string) =>
    request<void>(`/api/v1/chat/conversations/${conversationId}/delivered`, {
      method: "POST",
    }),
  leave: (conversationId: string) =>
    request<void>(
      `/api/v1/chat/conversations/${conversationId}/members/me`,
      { method: "DELETE" },
    ),
  sendMessage: (conversationId: string, content: string, file?: File | null) => {
    const body = new FormData();
    body.append("content", content);
    if (file) body.append("file", file);
    return request<ChatMessageModel>(
      `/api/v1/chat/conversations/${conversationId}/messages`,
      { method: "POST", body },
    );
  },
  downloadAttachment: async (messageId: string): Promise<Blob> => {
    const token = tokenStore.get();
    const response = await fetch(
      `${resolveApiBase()}/api/v1/chat/messages/${messageId}/attachment`,
      {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      },
    );
    if (!response.ok) {
      throw new ApiError(
        response.status,
        "No se pudo descargar el adjunto",
      );
    }
    return response.blob();
  },
  usernameAvailable: (value: string) =>
    request<UsernameAvailability>(
      `/api/v1/auth/username/available?value=${encodeURIComponent(value)}`,
    ),
  setUsername: (username: string) =>
    request<User>("/api/v1/auth/username", {
      method: "PUT",
      body: JSON.stringify({ username }),
    }),
};


export const classworkApi = {
  get: <T,>(path: string) => request<T>(path),
  mutate: <T,>(path: string, method: string, data?: unknown) => request<T>(path, { method, ...(data === undefined ? {} : { body: JSON.stringify(data) }) }),
  upload: (path: string, file: File) => { const body = new FormData(); body.append("file", file); return request(path, { method: "POST", body }); },
  download: (path: string, name: string) => downloadAuthenticated(path, name, "No se pudo descargar el archivo"),
};
