export type TimerMode = "focus" | "break";

export type TimerDurations = Record<TimerMode, number>;

export const DEFAULT_MINUTES: TimerDurations = { focus: 25, break: 5 };
export const MAX_MINUTES: TimerDurations = { focus: 120, break: 60 };

export type FocusTimer = { mode: TimerMode; duration: number } & (
  | { status: "ready"; id: null }
  | { status: "running"; id: string; endsAt: number }
  | { status: "paused"; id: string; remainingMs: number }
  | { status: "sending" | "saved" | "unconfirmed" | "rejected"; id: string }
);

export interface PendingFocusSave {
  id: string;
  mode: TimerMode;
  duration: number;
  retryAt: number;
}

export interface FocusTimerState {
  timer: FocusTimer;
  durations: TimerDurations;
  pending: PendingFocusSave[];
  confirmedFocusCount: number;
}

export function validTimerMinutes(mode: TimerMode, minutes: unknown): minutes is number {
  return typeof minutes === "number" && Number.isInteger(minutes) && minutes >= 1 && minutes <= MAX_MINUTES[mode];
}

export function formatTimerMinutes(minutes: number): string {
  return `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
}

export function readyTimer(mode: TimerMode = "focus", durations = DEFAULT_MINUTES): FocusTimer {
  return { mode, duration: durations[mode] * 60, status: "ready", id: null };
}

export function initialTimerState(): FocusTimerState {
  return { timer: readyTimer(), durations: DEFAULT_MINUTES, pending: [], confirmedFocusCount: 0 };
}

export function remainingMs(timer: FocusTimer, now: number): number {
  switch (timer.status) {
    case "running": return Math.min(timer.duration * 1000, Math.max(0, timer.endsAt - now));
    case "paused": return timer.remainingMs;
    case "ready": return timer.duration * 1000;
    default: return 0;
  }
}

export function toggleTimer(timer: FocusTimer, now: number, newId: () => string): FocusTimer {
  const { mode, duration } = timer;
  if (timer.status === "running") {
    const remaining = remainingMs(timer, now);
    return remaining > 0 ? { mode, duration, status: "paused", id: timer.id, remainingMs: remaining } : timer;
  }
  const paused = timer.status === "paused";
  return {
    mode,
    duration,
    status: "running",
    id: paused ? timer.id : newId(),
    endsAt: now + (paused ? timer.remainingMs : duration * 1000),
  };
}

export function claimExpired(timer: FocusTimer, now: number): FocusTimer {
  if (timer.status !== "running" || timer.endsAt > now) return timer;
  return { mode: timer.mode, duration: timer.duration, id: timer.id, status: "sending" };
}

export function timerKey(userId: string): string {
  return "autopilot:focus:timer:v1:" + userId;
}

function validSessionDuration(mode: unknown, seconds: unknown): boolean {
  return (mode === "focus" || mode === "break") && typeof seconds === "number" && validTimerMinutes(mode, seconds / 60);
}

function restoreTimer(timer: FocusTimer, durations: TimerDurations): FocusTimer {
  if (timer.mode !== "focus" && timer.mode !== "break") return readyTimer("focus", durations);
  const ready = readyTimer(timer.mode, durations);
  if (!validSessionDuration(timer.mode, timer.duration) || typeof timer.id !== "string" || !timer.id) return ready;
  const session = { mode: timer.mode, duration: timer.duration, id: timer.id };
  switch (timer.status) {
    case "running":
      if (Number.isFinite(timer.endsAt)) return { ...session, status: "running", endsAt: timer.endsAt };
      break;
    case "paused":
      if (Number.isFinite(timer.remainingMs) && timer.remainingMs > 0 && timer.remainingMs <= timer.duration * 1000) {
        return { ...session, status: "paused", remainingMs: timer.remainingMs };
      }
      break;
    case "sending":
    case "saved":
    case "unconfirmed":
    case "rejected": return { ...session, status: timer.status };
  }
  return ready;
}

export function readTimerState(storage: Pick<Storage, "getItem">, userId: string): FocusTimerState {
  const raw = storage.getItem(timerKey(userId));
  if (!raw) return initialTimerState();
  try {
    const stored = JSON.parse(raw) as FocusTimer & Partial<Omit<FocusTimerState, "timer">>;
    const { focus, break: rest } = stored.durations ?? DEFAULT_MINUTES;
    const durations = {
      focus: validTimerMinutes("focus", focus) ? focus : DEFAULT_MINUTES.focus,
      break: validTimerMinutes("break", rest) ? rest : DEFAULT_MINUTES.break,
    };
    const pending = Array.isArray(stored.pending) ? stored.pending.filter((save) =>
      save && typeof save.id === "string" && save.id && validSessionDuration(save.mode, save.duration)
      && Number.isFinite(save.retryAt) && save.retryAt >= 0
    ) : [];
    const count = stored.confirmedFocusCount ?? 0;
    return {
      timer: restoreTimer(stored, durations),
      durations,
      pending,
      confirmedFocusCount: Number.isSafeInteger(count) && count >= 0 ? count : 0,
    };
  } catch {
    // A damaged snapshot cannot be resumed.
    return initialTimerState();
  }
}

export function writeTimerState(storage: Pick<Storage, "setItem">, key: string, { timer, ...state }: FocusTimerState) {
  storage.setItem(key, JSON.stringify({ ...timer, ...state }));
}
