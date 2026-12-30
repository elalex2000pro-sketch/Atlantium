"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { api, ApiError, tokenStore } from "@/lib/api";
import { awardFocusXp } from "@/lib/gamification";
import { showSystemNotification } from "@/lib/system-notifications";
import { withFocusLock } from "@/lib/focus-timer-lock";
import {
  claimExpired, DEFAULT_MINUTES, formatTimerMinutes, initialTimerState, readTimerState,
  readyTimer, remainingMs, timerKey, toggleTimer, validTimerMinutes, writeTimerState,
  type FocusTimer, type FocusTimerState, type PendingFocusSave, type TimerDurations, type TimerMode,
} from "@/lib/focus-timer";

const UNCONFIRMED = "Guardado sin confirmar";
const REJECTED = "El servidor rechazó el guardado de esta sesión.";
const STORAGE_ERROR = "No se pudo acceder al temporizador guardado.";
const SAVE_TIMEOUT_MS = 15_000;
const SAVE_LEASE_MS = 20_000;

function isDefinitive(error: unknown) {
  return error instanceof ApiError && error.status >= 400 && error.status < 500
    && ![408, 425, 429].includes(error.status);
}

const FocusTimerContext = createContext({
  mode: "focus" as TimerMode,
  duration: readyTimer().duration,
  durations: DEFAULT_MINUTES,
  modeMinutes: DEFAULT_MINUTES,
  secondsLeft: readyTimer().duration,
  running: false,
  paused: false,
  ready: false,
  finishing: false,
  completed: false,
  sessionsDone: 0,
  notice: null as string | null,
  canRetry: false,
  retry: () => {},
  startStudy: () => {},
  toggle: () => {},
  reset: () => {},
  changeMode: (_mode: TimerMode) => {},
  changeDurations: (_durations: TimerDurations) => {},
});

export function useFocusTimer() {
  return useContext(FocusTimerContext);
}

export function FocusTimerProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId = user?.id;
  return userId
    ? <AccountFocusTimer key={userId} userId={userId}>{children}</AccountFocusTimer>
    : children;
}

// Check the active token even in a tab whose AuthProvider hasn't noticed a
// logout or account switch in another tab. The server still validates the JWT.
function hasAccount(userId: string) {
  try {
    const payload = tokenStore.get()?.split(".")[1];
    return !!payload && JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))).sub === userId;
  } catch {
    return false;
  }
}

function AccountFocusTimer({ userId, children }: { userId: string; children: ReactNode }) {
  const key = timerKey(userId);
  const [state, setState] = useState(initialTimerState);
  const { timer, durations, pending } = state;
  const [now, setNow] = useState(Date.now);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const initialConfirmedCount = useRef<number | null>(null);

  const publish = useCallback((snapshot: FocusTimerState) => {
    if (!mounted.current) return;
    if (initialConfirmedCount.current === null || snapshot.confirmedFocusCount === 0) {
      initialConfirmedCount.current = snapshot.confirmedFocusCount;
    }
    setState(snapshot);
    setNow(Date.now());
    setReady(true);
  }, []);

  const update = useCallback(async (edit: (current: FocusTimerState) => FocusTimerState, settle = false) => {
    const snapshot = await withFocusLock(key, (storage) => {
      const current = readTimerState(storage, userId);
      const next = settle || (mounted.current && hasAccount(userId)) ? edit(current) : current;
      if (next !== current) writeTimerState(storage, key, next);
      return next;
    });
    if (mounted.current && hasAccount(userId)) publish(snapshot);
    return snapshot;
  }, [key, publish, userId]);

  const save = useCallback(async (retry: boolean) => {
    if (!hasAccount(userId)) return;
    let attempt: PendingFocusSave | undefined;
    let breakMinutes = DEFAULT_MINUTES.break;
    try {
      await update((current) => {
        const time = Date.now();
        let nextTimer = current.timer;
        if (retry) {
          // Legacy ambiguous saves are absent from this queue: their original
          // POST did not carry an idempotency key.
          const pending = current.pending.find((entry) => entry.retryAt <= time);
          if (!pending) return current;
          attempt = { ...pending, retryAt: time + SAVE_LEASE_MS };
          if (nextTimer.id === pending.id) nextTimer = { ...nextTimer, status: "sending" };
        } else {
          const expired = claimExpired(nextTimer, time);
          if (expired === nextTimer || expired.status !== "sending") return current;
          nextTimer = expired;
          attempt = { id: expired.id, mode: expired.mode, duration: expired.duration, retryAt: time + SAVE_LEASE_MS };
        }
        breakMinutes = current.durations.break;
        return {
          ...current,
          timer: nextTimer,
          pending: [...current.pending.filter((entry) => entry.id !== attempt?.id), attempt],
        };
      });
      if (!attempt || !hasAccount(userId)) return;
      const { id, mode, duration, retryAt } = attempt;
      const minutes = duration / 60;

      if (!retry) {
        void showSystemNotification({
          title: mode === "focus" ? "Sesión completada" : "Descanso terminado",
          body: mode === "focus"
            ? `Has completado ${formatTimerMinutes(minutes)} de concentración. Descansa ${formatTimerMinutes(breakMinutes)}.`
            : `Tu descanso de ${formatTimerMinutes(minutes)} ha terminado.`,
          tag: "focus-timer",
          url: "/focus",
        });
      }

      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), SAVE_TIMEOUT_MS);
      let status: "saved" | "unconfirmed" | "rejected" = "unconfirmed";
      try {
        const result = await api.logFocusSession(minutes, mode, id, controller.signal);
        if (typeof result?.id === "string" && result.id && result.minutes === minutes
          && result.kind === mode && typeof result.finished_at === "string" && result.finished_at) status = "saved";
      } catch (error) {
        if (isDefinitive(error)) status = "rejected";
      } finally {
        window.clearTimeout(timeout);
      }

      await update((current) => {
        // A tab may have closed or lost its lease before receiving the response.
        if (!current.pending.some((entry) => entry.id === id && entry.retryAt === retryAt)) return current;
        const savedFocus = status === "saved" && mode === "focus";
        if (savedFocus) awardFocusXp(userId, id);
        return {
          ...current,
          timer: current.timer.id === id ? { ...current.timer, status } : current.timer,
          pending: status === "unconfirmed"
            ? current.pending.map((entry) => entry.id === id ? { ...entry, retryAt: 0 } : entry)
            : current.pending.filter((entry) => entry.id !== id),
          confirmedFocusCount: current.confirmedFocusCount + Number(savedFocus),
        };
      }, true);
    } catch {
      if (mounted.current) setError(attempt ? UNCONFIRMED : STORAGE_ERROR);
    }
  }, [update, userId]);

  const refresh = useCallback(() => {
    if (!hasAccount(userId)) {
      setReady(false);
      return;
    }
    void update((current) => current).then((snapshot) => {
      if (snapshot.timer.status === "running" && snapshot.timer.endsAt <= Date.now()) void save(false);
    }).catch(() => setError(STORAGE_ERROR));
  }, [save, update, userId]);

  useEffect(() => {
    mounted.current = true;
    refresh();
    function onStorage(event: StorageEvent) {
      if (event.key === key || event.key === "autopilot_token" || event.key === null) refresh();
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", refresh);
    window.addEventListener("pageshow", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      mounted.current = false;
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("pageshow", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [key, refresh]);

  const deadline = ready && timer.status === "running" ? timer.endsAt : null;
  useEffect(() => {
    if (deadline === null) return;
    setNow(Date.now());
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [deadline]);

  useEffect(() => {
    if (deadline === null) return;
    let timeout: number;
    function schedule(target: number) {
      timeout = window.setTimeout(() => {
        if (target > Date.now()) schedule(target);
        else refresh();
      }, Math.max(0, target - Date.now()));
    }
    schedule(deadline);
    return () => window.clearTimeout(timeout);
  }, [deadline, refresh]);

  const nextRetryAt = pending.reduce((next, entry) => entry.retryAt > now ? Math.min(next, entry.retryAt) : next, Infinity);
  useEffect(() => {
    if (!ready || !Number.isFinite(nextRetryAt)) return;
    const timeout = window.setTimeout(refresh, Math.max(0, nextRetryAt - Date.now()));
    return () => window.clearTimeout(timeout);
  }, [nextRetryAt, ready, refresh]);

  const finishing = ready && timer.status === "sending" && pending.some(
    (entry) => entry.id === timer.id && entry.retryAt > now,
  );

  function edit(change: (current: FocusTimer, time: number, durations: TimerDurations) => FocusTimer) {
    if (!ready || !hasAccount(userId)) return;
    setError(null);
    let expired = false;
    void update((current) => {
      const time = Date.now();
      const { timer, pending, durations } = current;
      expired = timer.status === "running" && timer.endsAt <= time;
      if (expired || (timer.status === "sending" && pending.some(
        (entry) => entry.id === timer.id && entry.retryAt > time,
      ))) return current;
      const next = change(timer, time, durations);
      return next === timer ? current : { ...current, timer: next };
    }).then(() => {
      if (expired) void save(false);
    }).catch(() => setError(STORAGE_ERROR));
  }

  function changeDurations(next: TimerDurations) {
    if (!ready || !validTimerMinutes("focus", next.focus) || !validTimerMinutes("break", next.break)) return;
    setError(null);
    void update((current) => {
      if (current.durations.focus === next.focus && current.durations.break === next.break) return current;
      return {
        ...current,
        durations: next,
        timer: current.timer.status === "ready" ? readyTimer(current.timer.mode, next) : current.timer,
      };
    }).catch(() => setError(STORAGE_ERROR));
  }

  const visibleTimer = ready ? timer : readyTimer();
  const visibleDurations = ready ? durations : DEFAULT_MINUTES;
  const canRetry = ready && pending.some((entry) => entry.retryAt <= now);
  const unconfirmed = canRetry || timer.status === "unconfirmed" || (timer.status === "sending" && !finishing);
  const notice = error ?? (ready ? (timer.status === "rejected" ? REJECTED : unconfirmed ? UNCONFIRMED : null) : null);
  const running = visibleTimer.status === "running";
  const paused = visibleTimer.status === "paused";

  return (
    <FocusTimerContext.Provider value={{
      mode: visibleTimer.mode,
      duration: visibleTimer.duration,
      durations: visibleDurations,
      modeMinutes: running || paused
        ? { ...visibleDurations, [visibleTimer.mode]: visibleTimer.duration / 60 }
        : visibleDurations,
      secondsLeft: Math.ceil(remainingMs(visibleTimer, now) / 1000),
      running,
      paused,
      ready,
      finishing,
      completed: visibleTimer.status === "saved",
      sessionsDone: ready ? Math.max(0, state.confirmedFocusCount - (initialConfirmedCount.current ?? 0)) : 0,
      notice,
      canRetry,
      retry: () => {
        setError(null);
        void save(true);
      },
      startStudy: () => edit((current, time, durations) =>
        current.status === "running" || current.status === "paused" ? current :
          toggleTimer(readyTimer("focus", {...durations,focus:25}), time, () => crypto.randomUUID())),
      toggle: () => edit((current, time, durations) => toggleTimer(
        current.status === "running" || current.status === "paused" ? current : readyTimer(current.mode, durations),
        time,
        () => crypto.randomUUID(),
      )),
      reset: () => edit((current, _time, durations) => readyTimer(current.mode, durations)),
      changeMode: (mode) => edit((_current, _time, durations) => readyTimer(mode, durations)),
      changeDurations,
    }}>
      {children}
    </FocusTimerContext.Provider>
  );
}
