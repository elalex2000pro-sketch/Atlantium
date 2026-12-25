/**
 * Lógica de elegibilidad y frecuencia del aviso opcional de feedback (ATL-096).
 *
 * - Aislado por cuenta (`atlantium:feedback-prompt:v1:${userId}`).
 * - No invasivo: exige uso mínimo antes de mostrarse, respeta cooldowns largos
 *   tras posponer (7 días) o enviar (14 días), y permite desactivación permanente.
 * - Nunca se muestra en rutas inmersivas o de edición/lectura crítica.
 */

export const FEEDBACK_PROMPT_STORAGE_PREFIX = "atlantium:feedback-prompt:v1:";

export const FEEDBACK_MIN_SESSIONS = 3;
export const FEEDBACK_SESSION_GAP_MS = 6 * 60 * 60 * 1000; // 6 horas entre sesiones
export const FEEDBACK_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 días
export const FEEDBACK_SUBMIT_COOLDOWN_MS = 14 * 24 * 60 * 60 * 1000; // 14 días

export interface FeedbackPromptState {
  sessions: number;
  lastSessionAt: number;
  dismissedUntil: number;
  submittedUntil: number;
  optedOut: boolean;
}

const DEFAULT_STATE: FeedbackPromptState = {
  sessions: 0,
  lastSessionAt: 0,
  dismissedUntil: 0,
  submittedUntil: 0,
  optedOut: false,
};

export function feedbackPromptStorageKey(userId: string): string {
  return `${FEEDBACK_PROMPT_STORAGE_PREFIX}${userId}`;
}

export function isExcludedFeedbackRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return true;
  const clean = pathname.split("?")[0]?.split("#")[0] || "/";
  if (clean === "/login" || clean.startsWith("/login/")) return true;
  if (clean === "/focus" || clean.startsWith("/focus/")) return true;
  if (/^\/library\/[^/]+/.test(clean)) return true;
  if (/^\/office\/[^/]+/.test(clean)) return true;
  return false;
}

function finiteOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

export function parseFeedbackPromptState(raw: string | null): FeedbackPromptState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FeedbackPromptState> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return {
      sessions: Math.floor(finiteOrZero(parsed.sessions)),
      lastSessionAt: finiteOrZero(parsed.lastSessionAt),
      dismissedUntil: finiteOrZero(parsed.dismissedUntil),
      submittedUntil: finiteOrZero(parsed.submittedUntil),
      optedOut: parsed.optedOut === true,
    };
  } catch {
    return null;
  }
}

function safeGetStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readFeedbackPromptState(
  userId: string,
  storage: Storage | null = safeGetStorage(),
): { ok: boolean; state: FeedbackPromptState } {
  if (!storage || !userId.trim()) return { ok: false, state: { ...DEFAULT_STATE } };
  try {
    const raw = storage.getItem(feedbackPromptStorageKey(userId));
    if (raw === null) return { ok: true, state: { ...DEFAULT_STATE } };
    const parsed = parseFeedbackPromptState(raw);
    if (!parsed) return { ok: false, state: { ...DEFAULT_STATE } };
    return { ok: true, state: parsed };
  } catch {
    return { ok: false, state: { ...DEFAULT_STATE } };
  }
}

function writeFeedbackPromptState(
  userId: string,
  state: FeedbackPromptState,
  storage: Storage | null = safeGetStorage(),
): void {
  if (!storage || !userId.trim()) return;
  try {
    storage.setItem(feedbackPromptStorageKey(userId), JSON.stringify(state));
  } catch {
    // Si el almacenamiento está lleno o bloqueado, el aviso simplemente no persiste.
  }
}

/** Registra una visita válida (cuenta sesiones separadas por al menos 6 h). */
export function recordFeedbackSession(
  userId: string,
  now: number = Date.now(),
  storage: Storage | null = safeGetStorage(),
): FeedbackPromptState | null {
  const { ok, state } = readFeedbackPromptState(userId, storage);
  if (!ok) return null;
  if (state.optedOut) return state;
  if (state.lastSessionAt > 0 && now - state.lastSessionAt < FEEDBACK_SESSION_GAP_MS) {
    return state;
  }
  const next: FeedbackPromptState = {
    ...state,
    sessions: state.sessions + 1,
    lastSessionAt: now,
  };
  writeFeedbackPromptState(userId, next, storage);
  return next;
}

export function shouldShowFeedbackPrompt({
  userId,
  pathname,
  onboardingCompleted,
  now = Date.now(),
  storage = safeGetStorage(),
}: {
  userId: string;
  pathname: string | null | undefined;
  onboardingCompleted: boolean;
  now?: number;
  storage?: Storage | null;
}): boolean {
  if (!userId.trim() || !onboardingCompleted) return false;
  if (isExcludedFeedbackRoute(pathname)) return false;
  const { ok, state } = readFeedbackPromptState(userId, storage);
  if (!ok || state.optedOut) return false;
  if (state.sessions < FEEDBACK_MIN_SESSIONS) return false;
  if (now < state.dismissedUntil || now < state.submittedUntil) return false;
  return true;
}

export function dismissFeedbackPrompt(
  userId: string,
  now: number = Date.now(),
  storage: Storage | null = safeGetStorage(),
): void {
  const { ok, state } = readFeedbackPromptState(userId, storage);
  if (!ok) return;
  writeFeedbackPromptState(
    userId,
    { ...state, dismissedUntil: now + FEEDBACK_DISMISS_COOLDOWN_MS },
    storage,
  );
}

export function markFeedbackPromptSubmitted(
  userId: string,
  now: number = Date.now(),
  storage: Storage | null = safeGetStorage(),
): void {
  const { ok, state } = readFeedbackPromptState(userId, storage);
  if (!ok) return;
  writeFeedbackPromptState(
    userId,
    { ...state, submittedUntil: now + FEEDBACK_SUBMIT_COOLDOWN_MS },
    storage,
  );
}

export function optOutFeedbackPrompt(
  userId: string,
  storage: Storage | null = safeGetStorage(),
): void {
  const { ok, state } = readFeedbackPromptState(userId, storage);
  if (!ok) return;
  writeFeedbackPromptState(userId, { ...state, optedOut: true }, storage);
}
