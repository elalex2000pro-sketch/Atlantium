"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  BarChart3,
  Bell,
  Brain,
  CheckCircle2,
  ChevronDown,
  Coffee,
  Flame,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Target,
  Volume2,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { DailyFocus } from "@/components/daily-focus";
import { AmbientPlayer, useAmbientController } from "@/components/focus/ambient-player";
import { useFocusTimer } from "@/components/focus/focus-timer-provider";
import { usePreferences } from "@/components/preferences-provider";
import { AnimatedCounter } from "@/components/ui/animated-counter";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import { MAX_MINUTES, type TimerMode } from "@/lib/focus-timer";
import { awardTaskXp } from "@/lib/gamification";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import { ensureSystemNotificationPermission } from "@/lib/system-notifications";
import { markTaskCompleted, restoreTaskExclusion } from "@/lib/task-store";
import type { DailyAgenda, FocusStats } from "@/lib/types";
import { cn } from "@/lib/utils";

type FocusView = "habitual" | "immersive";
type FocusDensity = "essential" | "detailed";

interface StoredFocusPrefs {
  view?: FocusView;
}

function focusPrefsKey(userId: string): string {
  return `autopilot:focus:prefs:v1:${userId}`;
}

function readFocusPrefs(userId: string | undefined): StoredFocusPrefs {
  if (typeof window === "undefined" || !userId) return {};
  try {
    const raw = window.localStorage.getItem(focusPrefsKey(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { view?: unknown };
    return {
      view: parsed.view === "immersive" ? "immersive" : parsed.view === "habitual" ? "habitual" : undefined,
    };
  } catch {
    return {};
  }
}

function persistFocusPrefs(userId: string | undefined, patch: StoredFocusPrefs) {
  if (typeof window === "undefined" || !userId) return;
  try {
    const current = readFocusPrefs(userId);
    window.localStorage.setItem(focusPrefsKey(userId), JSON.stringify({ ...current, ...patch }));
  } catch {
    /* El almacenamiento puede estar bloqueado; la preferencia sigue en memoria. */
  }
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

function formatDurationCompact(minutes: number): { value: number; suffix: string; secondary?: string } {
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rem = minutes % 60;
    return rem > 0
      ? { value: hours, suffix: ` h ${rem} m` }
      : { value: hours, suffix: " h" };
  }
  return { value: minutes, suffix: " min" };
}

/**
 * Modo Enfoque: Pomodoro con estadísticas compactas, ambiente plegable,
 * plan del día y vista inmersiva independiente de Fullscreen API.
 */
export default function FocusPage() {
  const { user } = useAuth();
  const userId = user?.id;
  const {
    density,
    setVisualPreferences,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
    panelMotion,
    animationSpeed,
  } = usePreferences();

  const [agenda, setAgenda] = useState<DailyAgenda | null>(null);
  const [loading, setLoading] = useState(true);
  const [stats, setStats] = useState<FocusStats | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [view, setView] = useState<FocusView>("habitual");
  const [ambientOpen, setAmbientOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [immersiveMenuOpen, setImmersiveMenuOpen] = useState(false);

  const [fullscreenSupported, setFullscreenSupported] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const optionsButtonRef = useRef<HTMLButtonElement>(null);
  const optionsPanelRef = useRef<HTMLDivElement>(null);
  const fullscreenOwnedRef = useRef(false);

  // Controlador único de audio ambiental: persiste al plegar o cambiar de vista,
  // y se detiene limpiamente al abandonar /focus.
  const ambient = useAmbientController();

  const {
    mode,
    duration: totalDuration,
    durations,
    modeMinutes,
    secondsLeft,
    running,
    paused,
    ready,
    finishing,
    completed,
    sessionsDone,
    notice: timerNotice,
    canRetry,
    retry,
    toggle,
    reset,
    changeMode,
    changeDurations,
  } = useFocusTimer();

  const isDetailed = density === "detailed";

  const allowNavMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
  );
  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );
  const navDuration = allowNavMotion ? animationDuration(0.24, animationSpeed) : 0;
  const panelDuration = allowPanelMotion ? animationDuration(0.22, animationSpeed) : 0;
  const ringDuration = allowNavMotion ? animationDuration(0.35, animationSpeed) : 0;

  // Cargar vista local por usuario (nunca reactiva pantalla completa).
  useEffect(() => {
    const stored = readFocusPrefs(userId);
    setView(stored.view ?? "habitual");
  }, [userId]);

  // Detección de Fullscreen API y sincronización con fullscreenchange.
  useEffect(() => {
    const supported =
      typeof document !== "undefined" &&
      Boolean(document.fullscreenEnabled) &&
      typeof document.documentElement?.requestFullscreen === "function";
    setFullscreenSupported(supported);
    setIsFullscreen(Boolean(typeof document !== "undefined" && document.fullscreenElement));

    const handleFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (!active) fullscreenOwnedRef.current = false;
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  // Al abandonar /focus, cierra únicamente la pantalla completa iniciada por esta vista.
  useEffect(() => {
    return () => {
      if (
        fullscreenOwnedRef.current &&
        typeof document !== "undefined" &&
        document.fullscreenElement &&
        typeof document.exitFullscreen === "function"
      ) {
        fullscreenOwnedRef.current = false;
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  // Escape dentro del menú flotante de opciones cierra solo el menú, sin salir de Inmersivo.
  useEffect(() => {
    if (!immersiveMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setImmersiveMenuOpen(false);
        optionsButtonRef.current?.focus();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        optionsPanelRef.current?.contains(target) ||
        optionsButtonRef.current?.contains(target)
      ) {
        return;
      }
      setImmersiveMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [immersiveMenuOpen]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setAgenda(await api.today());
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      setStats(await api.focusStats());
    } catch (error) {
      setNotice(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadStats();
  }, [loadStats, sessionsDone]);

  const selectView = useCallback(
    (next: FocusView) => {
      setView(next);
      setImmersiveMenuOpen(false);
      persistFocusPrefs(userId, { view: next });
    },
    [userId],
  );

  const selectDensity = useCallback(
    (next: FocusDensity) => {
      setVisualPreferences({ density: next });
    },
    [setVisualPreferences],
  );

  const exitImmersive = useCallback(async () => {
    selectView("habitual");
    if (typeof document !== "undefined" && document.fullscreenElement && typeof document.exitFullscreen === "function") {
      fullscreenOwnedRef.current = false;
      try {
        await document.exitFullscreen();
      } catch {
        /* Ignoramos errores al salir de pantalla completa. */
      }
    }
  }, [selectView]);

  const toggleFullscreen = useCallback(async () => {
    if (!fullscreenSupported) return;
    if (!document.fullscreenElement) {
      try {
        await document.documentElement.requestFullscreen();
        const active = Boolean(document.fullscreenElement);
        fullscreenOwnedRef.current = active;
        setIsFullscreen(active);
        if (active) setNotice(null);
      } catch {
        fullscreenOwnedRef.current = false;
        setIsFullscreen(Boolean(document.fullscreenElement));
        setNotice("No se pudo activar la pantalla completa. Puedes intentarlo de nuevo.");
      }
      return;
    }
    fullscreenOwnedRef.current = false;
    try {
      await document.exitFullscreen();
    } catch {
      /* Ignoramos errores al salir de pantalla completa. */
    } finally {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }
  }, [fullscreenSupported]);

  async function askNotifications() {
    const granted = await ensureSystemNotificationPermission();
    setNotice(
      granted
        ? "Notificaciones activadas: te avisaré al terminar cada sesión."
        : "Has rechazado las notificaciones. Puedes activarlas en el navegador o en Ajustes.",
    );
  }

  const handleComplete = useCallback(
    async (id: string) => {
      markTaskCompleted(id);
      try {
        await api.completeTask(id);
        if (user) awardTaskXp(user.id, id);
        await load();
      } catch (error) {
        restoreTaskExclusion("completed", id);
        setNotice(errorMessage(error));
      }
    },
    [load, user],
  );

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const clockLabel = `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  const progress = Math.max(0, Math.min(1, 1 - secondsLeft / totalDuration));
  const ringRadius = 88;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const actionLabel = running
    ? "Pausar"
    : paused ? "Continuar" : "Empezar";
  const statusLabel = completed
    ? mode === "focus"
      ? "Sesión completada"
      : "Descanso terminado"
    : running
      ? mode === "focus"
        ? "Estudio"
        : "Descanso"
      : secondsLeft === 0 ? "Tiempo agotado" : "En pausa";
  const controlsDisabled = !ready || finishing;

  const maxDay = useMemo(
    () => Math.max(1, ...(stats?.days?.map((day) => day.minutes) ?? [1])),
    [stats],
  );
  const weekMetric = formatDurationCompact(stats?.week_minutes ?? 0);
  const activeNotice = timerNotice ?? notice;
  const timerFeedback = activeNotice || canRetry ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-2 text-[13px] text-amber-800 dark:text-amber-200">
      {activeNotice ? <p role="status">{activeNotice}</p> : null}
      {canRetry ? (
        <button type="button" onClick={retry} className="font-medium underline">
          Reintentar guardado
        </button>
      ) : null}
    </div>
  ) : null;

  const modeSwitcher = (
    <div
      role="group"
      aria-label="Modo del temporizador"
      className="inline-flex items-center gap-1 rounded-xl border border-black/[0.07] bg-black/[0.03] p-1 dark:border-white/[0.09] dark:bg-white/[0.05]"
    >
      {(
        [
          { id: "focus" as TimerMode, label: "Enfoque", icon: Brain },
          { id: "break" as TimerMode, label: "Descanso", icon: Coffee },
        ] as const
      ).map(({ id, label, icon: Icon }) => {
        const active = mode === id;
        return (
          <button
            key={id}
            type="button"
            disabled={controlsDisabled}
            aria-pressed={active}
            onClick={() => changeMode(id)}
            className={cn(
              "relative flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/35 disabled:opacity-50",
              active
                ? "text-slate-900 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-white/55 dark:hover:text-white/85",
            )}
          >
            {active ? (
              <motion.span
                layoutId={allowNavMotion ? `focus-mode-${view}` : undefined}
                transition={{ duration: navDuration, ease: "easeOut" }}
                className="absolute inset-0 rounded-lg bg-white shadow-sm dark:bg-white/12"
              />
            ) : null}
            <Icon className="relative z-10 h-3.5 w-3.5" strokeWidth={1.8} />
            <span className="relative z-10">{label} {modeMinutes[id]} min</span>
          </button>
        );
      })}
    </div>
  );

  const durationControls = (
    <form
      key={`${durations.focus}:${durations.break}`}
      className="mt-2 flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        changeDurations({ focus: Number(values.get("focus")), break: Number(values.get("break")) });
      }}
    >
      {([
        { mode: "focus", label: "Concentración (min)" },
        { mode: "break", label: "Descanso (min)" },
      ] as const).map(({ mode, label }) => (
        <label key={mode} className="flex flex-col gap-1 text-[12px] font-medium text-slate-600 dark:text-white/65">
          {label}
          <input
            type="number"
            name={mode}
            defaultValue={durations[mode]}
            min={1}
            max={MAX_MINUTES[mode]}
            step={1}
            required
            disabled={!ready}
            className="h-8 w-20 rounded-lg border border-black/10 bg-white/70 px-2 tabular-nums text-slate-900 dark:border-white/10 dark:bg-white/[0.07] dark:text-white"
          />
        </label>
      ))}
      <Button type="submit" variant="outline" size="sm" disabled={!ready} className="h-8 rounded-lg px-2.5 text-[12px]">
        Guardar duraciones
      </Button>
    </form>
  );

  const densitySwitcher = (
    <div
      role="group"
      aria-label="Densidad de Modo Enfoque"
      className="inline-flex items-center gap-0.5 rounded-xl border border-black/[0.07] bg-black/[0.03] p-1 dark:border-white/[0.09] dark:bg-white/[0.05]"
    >
      {(
        [
          { id: "essential" as FocusDensity, label: "Esencial" },
          { id: "detailed" as FocusDensity, label: "Detallada" },
        ] as const
      ).map(({ id, label }) => {
        const active = density === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => selectDensity(id)}
            className={cn(
              "rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
              active
                ? "bg-white text-slate-900 shadow-sm dark:bg-white/12 dark:text-white"
                : "text-slate-600 hover:text-slate-900 dark:text-white/55 dark:hover:text-white/85",
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );

  const renderTimerRing = (sizeClass: string) => (
    <div className={cn("relative mx-auto flex items-center justify-center", sizeClass)}>
      <svg className="absolute inset-0 h-full w-full -rotate-90" viewBox="0 0 216 216" aria-hidden="true">
        <circle
          cx="108"
          cy="108"
          r={ringRadius}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          className="text-slate-200/85 dark:text-white/[0.09]"
        />
        <circle
          cx="108"
          cy="108"
          r={ringRadius}
          fill="none"
          stroke="currentColor"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={ringCircumference}
          strokeDashoffset={ringCircumference * (1 - progress)}
          style={{
            transition: ringDuration > 0 ? `stroke-dashoffset ${ringDuration}s ease-out` : "none",
          }}
          className={cn(
            mode === "focus"
              ? "text-primary"
              : "text-emerald-600 dark:text-emerald-400",
          )}
        />
      </svg>
      <div className="relative text-center">
        <p className="text-5xl font-semibold tabular-nums tracking-[-0.03em] text-slate-900 dark:text-white sm:text-[3.35rem]">
          {clockLabel}
        </p>
        <p className="mt-1.5 text-[12px] font-medium text-slate-500 dark:text-white/50">
          {statusLabel}
        </p>
      </div>
    </div>
  );

  const renderMainControls = (showNotify: boolean) => (
    <div className="mt-7 flex flex-wrap items-center justify-center gap-2.5">
      <Button
        type="button"
        onClick={toggle}
        disabled={controlsDisabled}
        className="h-10 min-w-[136px] rounded-lg px-5 text-[13.5px] font-medium"
      >
        {finishing ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : running ? (
          <Pause className="h-4 w-4" />
        ) : (
          <Play className="h-4 w-4" />
        )}
        {actionLabel}
      </Button>
      <Button
        type="button"
        variant="outline"
        size="icon"
        onClick={reset}
        disabled={controlsDisabled}
        aria-label="Reiniciar temporizador"
        title="Reiniciar temporizador"
        className="h-10 w-10 rounded-lg border-black/[0.08] bg-white/70 text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.12]"
      >
        <RotateCcw className="h-4 w-4" />
      </Button>
      {showNotify ? (
        <Button
          type="button"
          variant="outline"
          size="icon"
          onClick={() => void askNotifications()}
          aria-label="Activar notificaciones"
          title="Activar notificaciones"
          className="h-10 w-10 rounded-lg border-black/[0.08] bg-white/70 text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.12]"
        >
          <Bell className="h-4 w-4" />
        </Button>
      ) : null}
    </div>
  );

  if (view === "immersive") {
    return (
      <section
        aria-label="Modo inmersivo"
        data-focus-view="immersive"
        data-focus-density={density}
        className="fixed inset-0 z-[45] flex flex-col overflow-y-auto bg-[#f3f6fb] text-slate-900 dark:bg-[#0b0f17] dark:text-white md:z-[32]"
      >
        {effectivePerformanceProfile !== "efficiency" ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_bottom,_rgba(59,130,246,0.10),_transparent_62%)] dark:bg-[radial-gradient(ellipse_at_bottom,_rgba(59,130,246,0.14),_transparent_62%)]"
          />
        ) : null}

        <header className="relative z-20 mx-auto flex w-full max-w-[1860px] items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-8">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void exitImmersive()}
            aria-label="Salir del modo inmersivo"
            className="h-9 rounded-lg border-black/[0.08] bg-white/75 px-3 text-[12.5px] font-medium text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-white/85 dark:hover:bg-white/[0.12]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Salir</span>
          </Button>

          <div className="flex items-center gap-2 text-[13px] font-medium text-slate-600 dark:text-white/65">
            <Target className="h-4 w-4 text-primary" strokeWidth={1.8} />
            <span>Modo inmersivo</span>
          </div>

          <div className="relative flex items-center gap-2">
            {fullscreenSupported ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
                title={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
                className="h-9 rounded-lg border-black/[0.08] bg-white/75 px-2.5 text-[12px] text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-white/85 dark:hover:bg-white/[0.12]"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
                <span className="hidden sm:inline">
                  {isFullscreen ? "Salir pantalla completa" : "Pantalla completa"}
                </span>
              </Button>
            ) : null}

            <Button
              ref={optionsButtonRef}
              type="button"
              variant="outline"
              size="icon"
              aria-label="Opciones de enfoque"
              aria-expanded={immersiveMenuOpen}
              aria-controls="immersive-options-panel"
              onClick={() => setImmersiveMenuOpen((open) => !open)}
              className="h-9 w-9 rounded-lg border-black/[0.08] bg-white/75 text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-white/85 dark:hover:bg-white/[0.12]"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>

            <AnimatePresence>
              {immersiveMenuOpen ? (
                <motion.div
                  ref={optionsPanelRef}
                  id="immersive-options-panel"
                  role="dialog"
                  aria-label="Opciones de Modo Enfoque"
                  initial={allowPanelMotion ? { opacity: 0, y: -6, scale: 0.98 } : false}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={allowPanelMotion ? { opacity: 0, y: -6, scale: 0.98 } : { opacity: 0 }}
                  transition={{ duration: panelDuration, ease: "easeOut" }}
                  className="app-glass absolute right-0 top-11 z-30 w-[min(22rem,calc(100vw-2rem))] space-y-4 rounded-2xl border border-black/[0.08] bg-white/92 p-4 shadow-xl dark:border-white/[0.12] dark:bg-slate-950/92"
                >
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-white/45">
                      Temporizador
                    </p>
                    <div className="flex flex-wrap">{modeSwitcher}</div>
                    {durationControls}
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                    <span className="text-[12px] font-medium text-slate-600 dark:text-white/70">
                      Densidad
                    </span>
                    {densitySwitcher}
                  </div>

                  <div className="border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-white/45">
                      Ambiente de estudio
                    </p>
                    <AmbientPlayer controller={ambient} compact />
                  </div>

                  <div className="border-t border-black/[0.06] pt-3 dark:border-white/[0.08]">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void askNotifications()}
                      className="h-8 w-full justify-start rounded-lg text-[12px]"
                    >
                      <Bell className="h-3.5 w-3.5" />
                      Activar notificaciones
                    </Button>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </header>

        <div className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-4 pb-16 pt-4">
          {renderTimerRing("h-64 w-64 sm:h-72 sm:w-72")}

          <AnimatePresence>
            {completed ? (
              <motion.p
                key="immersive-completed"
                initial={allowPanelMotion ? { opacity: 0, y: 4 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: panelDuration, ease: "easeOut" }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[12px] font-medium text-emerald-700 dark:text-emerald-300"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {mode === "focus" ? "Sesión registrada" : "Descanso finalizado"}
              </motion.p>
            ) : null}
          </AnimatePresence>

          {renderMainControls(false)}

          {ambient.playing && !immersiveMenuOpen ? (
            <button
              type="button"
              onClick={() => setImmersiveMenuOpen(true)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-lg border border-black/[0.07] bg-white/70 px-3 py-1.5 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-white/65 dark:hover:bg-white/[0.1]"
            >
              <Volume2 className="h-3.5 w-3.5 text-primary" />
              <span>Sonando · {ambient.activePreset.label}</span>
            </button>
          ) : null}

          {timerFeedback ? <div className="mt-5">{timerFeedback}</div> : null}
        </div>
      </section>
    );
  }

  return (
    <div
      data-focus-view="habitual"
      data-focus-density={density}
      className="mx-auto w-full max-w-[1440px] min-[2200px]:max-w-[1860px] space-y-5 px-4 py-2 sm:px-6 lg:px-8"
    >
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-slate-900 dark:text-white sm:text-[1.7rem]">
            Modo Enfoque
          </h1>
          {isDetailed ? (
            <p className="mt-1 text-[13.5px] text-slate-500 dark:text-white/50">
              Concentra tu estudio y rinde mejor.
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Vista de Modo Enfoque"
            className="inline-flex items-center gap-0.5 rounded-xl border border-black/[0.07] bg-black/[0.03] p-1 dark:border-white/[0.09] dark:bg-white/[0.05]"
          >
            {(
              [
                { id: "habitual" as FocusView, label: "Habitual" },
                { id: "immersive" as FocusView, label: "Inmersivo" },
              ] as const
            ).map(({ id, label }) => {
              const active = view === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => selectView(id)}
                  className={cn(
                    "relative rounded-lg px-3.5 py-1.5 text-[12px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
                    active
                      ? "text-slate-900 dark:text-white"
                      : "text-slate-600 hover:text-slate-900 dark:text-white/55 dark:hover:text-white/85",
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId={allowNavMotion ? "focus-view-indicator" : undefined}
                      transition={{ duration: navDuration, ease: "easeOut" }}
                      className="absolute inset-0 rounded-lg bg-white shadow-sm dark:bg-white/12"
                    />
                  ) : null}
                  <span className="relative z-10">{label}</span>
                </button>
              );
            })}
          </div>

          {densitySwitcher}

          {fullscreenSupported ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
              title={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
              className="h-9 rounded-lg border-black/[0.08] bg-white/65 px-2.5 text-[12px] text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-white/80 dark:hover:bg-white/[0.1]"
            >
              {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              <span className="hidden xl:inline">
                {isFullscreen ? "Salir pantalla completa" : "Pantalla completa"}
              </span>
            </Button>
          ) : null}
        </div>
      </header>

      {timerFeedback}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(320px,0.85fr)] lg:items-start">
        <section
          aria-label="Temporizador de enfoque"
          className="app-glass flex flex-col rounded-2xl p-5 sm:p-7"
        >
          <div className="flex justify-center">{modeSwitcher}</div>

          <div className="mt-7">{renderTimerRing("h-56 w-56 sm:h-64 sm:w-64")}</div>

          <AnimatePresence>
            {completed ? (
              <motion.div
                key="habitual-completed"
                initial={allowPanelMotion ? { opacity: 0, y: 4 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: panelDuration, ease: "easeOut" }}
                className="mt-4 flex justify-center"
              >
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-3 py-1 text-[12px] font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {mode === "focus" ? "Sesión completada" : "Descanso terminado"}
                </span>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {renderMainControls(true)}

          <details className="mt-4 self-center text-[12px] text-slate-600 dark:text-white/65">
            <summary className="cursor-pointer">Duraciones</summary>
            {durationControls}
          </details>

          {isDetailed && sessionsDone > 0 ? (
            <p className="mt-4 text-center text-[12px] text-slate-500 dark:text-white/45">
              Sesiones de enfoque en esta visita: <AnimatedCounter value={sessionsDone} />
            </p>
          ) : null}

          <div className="mt-7 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
            <button
              type="button"
              aria-expanded={ambientOpen}
              aria-controls="focus-ambient-panel"
              onClick={() => setAmbientOpen((open) => !open)}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-black/[0.03] outline-none focus-visible:ring-2 focus-visible:ring-primary/35 dark:hover:bg-white/[0.05]"
            >
              <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-slate-700 dark:text-white/80">
                <Layers className="h-4 w-4 shrink-0 text-slate-500 dark:text-white/50" strokeWidth={1.8} />
                <span className="truncate">Ambiente de estudio</span>
                {ambient.playing ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                    <Volume2 className="h-3 w-3" />
                    {ambient.activePreset.label}
                  </span>
                ) : null}
              </span>
              <ChevronDown
                className={cn(
                  "h-4 w-4 shrink-0 text-slate-400 transition-transform dark:text-white/45",
                  ambientOpen && "rotate-180",
                )}
              />
            </button>

            <AnimatePresence initial={false}>
              {ambientOpen ? (
                <motion.div
                  id="focus-ambient-panel"
                  key="ambient-panel"
                  initial={allowPanelMotion ? { opacity: 0, height: 0 } : false}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={allowPanelMotion ? { opacity: 0, height: 0 } : { opacity: 0 }}
                  transition={{ duration: panelDuration, ease: "easeOut" }}
                  className="overflow-hidden px-2"
                >
                  <AmbientPlayer controller={ambient} />
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        </section>

        <div className="space-y-5">
          <section
            aria-label="Estadísticas de enfoque"
            className="app-glass rounded-2xl p-5 sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.015em] text-slate-900 dark:text-white">
                <BarChart3 className="h-4 w-4 text-slate-500 dark:text-white/55" strokeWidth={1.8} />
                Estadísticas
              </h2>

              <div className="flex items-center gap-2">
                {isDetailed ? (
                  <span className="inline-flex items-center gap-1 rounded-md border border-black/[0.06] bg-black/[0.025] px-2 py-0.5 text-[11.5px] font-medium text-slate-600 dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-white/65">
                    <Flame className="h-3.5 w-3.5 text-amber-500" />
                    <AnimatedCounter value={stats?.streak_days ?? 0} suffix=" días" />
                  </span>
                ) : null}

                <button
                  type="button"
                  aria-expanded={historyOpen}
                  aria-controls="focus-history-panel"
                  onClick={() => setHistoryOpen((open) => !open)}
                  className="inline-flex items-center gap-1 rounded-lg border border-black/[0.07] bg-white/60 px-2.5 py-1 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 outline-none focus-visible:ring-2 focus-visible:ring-primary/35 dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-white/65 dark:hover:bg-white/[0.1] dark:hover:text-white"
                >
                  <span>Últimos 7 días</span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 transition-transform",
                      historyOpen && "rotate-180",
                    )}
                  />
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-3 divide-x divide-black/[0.07] dark:divide-white/[0.08]">
              <div className="pr-3">
                <p className="text-[11.5px] font-medium text-slate-500 dark:text-white/45">Hoy</p>
                <p className="mt-1 text-xl font-semibold tabular-nums tracking-[-0.02em] text-slate-900 dark:text-white sm:text-2xl">
                  <AnimatedCounter value={stats?.today_minutes ?? 0} suffix=" min" />
                </p>
              </div>
              <div className="px-3">
                <p className="text-[11.5px] font-medium text-slate-500 dark:text-white/45">Semana</p>
                <p className="mt-1 text-xl font-semibold tabular-nums tracking-[-0.02em] text-slate-900 dark:text-white sm:text-2xl">
                  <AnimatedCounter value={weekMetric.value} suffix={weekMetric.suffix} />
                </p>
              </div>
              <div className="pl-3">
                <p className="text-[11.5px] font-medium text-slate-500 dark:text-white/45">Sesiones</p>
                <p className="mt-1 text-xl font-semibold tabular-nums tracking-[-0.02em] text-slate-900 dark:text-white sm:text-2xl">
                  <AnimatedCounter value={stats?.total_sessions ?? 0} />
                </p>
              </div>
            </div>

            <AnimatePresence initial={false}>
              {historyOpen ? (
                <motion.div
                  id="focus-history-panel"
                  key="history-panel"
                  initial={allowPanelMotion ? { opacity: 0, height: 0 } : false}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={allowPanelMotion ? { opacity: 0, height: 0 } : { opacity: 0 }}
                  transition={{ duration: panelDuration, ease: "easeOut" }}
                  className="overflow-hidden"
                >
                  <div className="mt-5 border-t border-black/[0.06] pt-4 dark:border-white/[0.08]">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-white/45">
                      <span>Actividad reciente</span>
                      <span>minutos de enfoque</span>
                    </div>
                    <div className="mt-3 flex h-32 items-end gap-2">
                      {(stats?.days ?? []).map((day) => {
                        const height = Math.max(5, Math.round((day.minutes / maxDay) * 100));
                        const label = new Date(`${day.date}T12:00:00`).toLocaleDateString("es-ES", {
                          weekday: "short",
                        });
                        return (
                          <div key={day.date} className="flex flex-1 flex-col items-center gap-1">
                            <span className="text-[10px] font-medium tabular-nums text-slate-500 dark:text-white/50">
                              {day.minutes}
                            </span>
                            <div className="flex h-20 w-full items-end rounded-md bg-black/[0.04] dark:bg-white/[0.06]">
                              <div
                                className="w-full rounded-md bg-primary/80 dark:bg-primary/75"
                                style={{
                                  height: `${height}%`,
                                  transition:
                                    panelDuration > 0 ? `height ${panelDuration}s ease-out` : "none",
                                }}
                              />
                            </div>
                            <span className="text-[10px] capitalize text-slate-500 dark:text-white/45">
                              {label}
                            </span>
                          </div>
                        );
                      })}
                      {!stats ? (
                        <div className="flex w-full justify-center py-8">
                          <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
                        </div>
                      ) : null}
                    </div>
                  </div>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </section>

          <DailyFocus
            agenda={agenda}
            loading={loading}
            onComplete={handleComplete}
            onReplan={load}
            density={density}
          />
        </div>
      </div>
    </div>
  );
}
