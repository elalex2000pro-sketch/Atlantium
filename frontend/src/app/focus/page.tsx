"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
import { capitalize } from "@/lib/dashboard";
import { MAX_MINUTES, type TimerMode } from "@/lib/focus-timer";
import { awardTaskXp } from "@/lib/gamification";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import { ensureSystemNotificationPermission } from "@/lib/system-notifications";
import { markTaskCompleted, restoreTaskExclusion } from "@/lib/task-store";
import type { DailyAgenda, FocusStats } from "@/lib/types";
import { cn } from "@/lib/utils";

type FocusView = "habitual" | "immersive";
type FocusDensity = "essential" | "detailed";
const focusNumber = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0 });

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
  // Un transform de la entrada de ruta convierte su contenedor en referencia
  // de los elementos fijos. Al salir la vista habitual, ese contenedor mide
  // cero de alto. El portal conserva el árbol de React y el ámbito de main.
  const immersiveHost = useMemo(() => {
    if (view !== "immersive" || typeof document === "undefined") return null;
    return document.querySelector(".app-shell main") ?? document.body;
  }, [view]);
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
  const renderCounter = (value: number, suffix = "") => allowPanelMotion
    ? <AnimatedCounter value={value} suffix={suffix} />
    : <>{focusNumber.format(value)}{suffix}</>;
  const timerFeedback = activeNotice || canRetry ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-l-2 border-amber-500/65 py-2 pl-3 text-[13px] text-amber-800 dark:text-amber-200">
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
      className="inline-flex items-center gap-1 rounded-[10px] bg-foreground/[0.055] p-1"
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
              "relative flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-[12px] max-md:min-h-11 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/35 disabled:opacity-50",
              active
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {active ? (
              <motion.span
                layoutId={allowNavMotion ? `focus-mode-${view}` : undefined}
                transition={{ duration: navDuration, ease: "easeOut" }}
                className="absolute inset-0 rounded-[7px] bg-primary/10"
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
        <label key={mode} className="flex flex-col gap-1 text-[12px] font-medium text-muted-foreground">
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
            className="h-9 w-20 rounded-[7px] border border-border bg-background px-2 font-mono tabular-nums text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:h-11"
          />
        </label>
      ))}
      <Button type="submit" variant="secondary" size="sm" disabled={!ready} className="h-9 rounded-[7px] px-3 text-[12px]">
        Guardar duraciones
      </Button>
    </form>
  );

  const densitySwitcher = (
    <div
      role="group"
      aria-label="Densidad de Modo Enfoque"
      className="inline-flex items-center gap-0.5 rounded-[10px] bg-foreground/[0.055] p-1"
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
              "rounded-[7px] px-2 py-1 text-[12px] max-md:min-h-11 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
              active
                ? "bg-primary/10 text-foreground"
                : "text-muted-foreground hover:text-foreground",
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
          strokeWidth="3.5"
          className="text-foreground/[0.12]"
        />
        <circle
          cx="108"
          cy="108"
          r={ringRadius}
          fill="none"
          stroke="currentColor"
          strokeWidth="3.5"
          strokeLinecap="round"
          strokeOpacity={progress > 0 ? 1 : 0}
          strokeDasharray={ringCircumference}
          strokeDashoffset={ringCircumference * (1 - progress)}
          style={{
            transition: ringDuration > 0 ? `stroke-dashoffset ${ringDuration}s ease-out` : "none",
          }}
          className="text-primary"
        />
      </svg>
      <div className="relative text-center">
        <p className="font-mono text-[3.5rem] font-medium leading-none tabular-nums tracking-[-0.06em] text-foreground sm:text-[4.25rem]">
          {clockLabel}
        </p>
        <p className="mt-2 text-[13px] font-medium text-muted-foreground">
          {statusLabel}
        </p>
      </div>
    </div>
  );

  const renderMainControls = (showNotify: boolean) => (
    <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
      <Button
        type="button"
        onClick={toggle}
        disabled={controlsDisabled}
        className="h-11 min-w-36 rounded-[7px] bg-primary px-5 text-[14px] font-medium text-primary-foreground shadow-sm hover:bg-primary/90 active:bg-primary/85"
      >
        {finishing ? (
          <Loader2 className={cn("h-4 w-4", allowPanelMotion && "animate-spin")} />
        ) : running ? (
          <Pause className="h-4 w-4" />
        ) : (
          <Play className="h-4 w-4" />
        )}
        {actionLabel}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onClick={reset}
        disabled={controlsDisabled}
        aria-label="Reiniciar temporizador"
        title="Reiniciar temporizador"
        className="h-11 w-11 rounded-[7px] text-muted-foreground hover:text-foreground"
      >
        <RotateCcw className="h-4 w-4" />
      </Button>
      {showNotify ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={() => void askNotifications()}
          aria-label="Activar notificaciones"
          title="Activar notificaciones"
          className="h-11 w-11 rounded-[7px] text-muted-foreground hover:text-foreground"
        >
          <Bell className="h-4 w-4" />
        </Button>
      ) : null}
    </div>
  );

  if (immersiveHost) {
    return createPortal(
      <section
        aria-label="Modo inmersivo"
        data-focus-view="immersive"
        data-focus-density={density}
        className="fixed inset-0 z-[45] flex flex-col overflow-y-auto bg-background bg-cover bg-center text-foreground [html[data-interface-style=solid]_&]:[background-color:var(--interface-surface)] [html[data-interface-style=wallpaper]_&]:[background-image:var(--interface-wallpaper,var(--interface-coast))] md:z-[32]"
      >
        <header className="relative z-20 mx-auto flex w-full max-w-[1440px] items-center justify-between gap-2 px-4 pb-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 lg:px-10">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void exitImmersive()}
            aria-label="Salir del modo inmersivo"
            className="h-9 rounded-[7px] px-3 text-[13px]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Salir</span>
          </Button>

          <div className="flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
            <Target className="h-4 w-4 text-primary" strokeWidth={1.8} />
            <span>Modo inmersivo</span>
          </div>

          <div className="flex items-center gap-2 sm:relative">
            {fullscreenSupported ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
                title={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
                className="h-9 rounded-[7px] px-3 text-[12px]"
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
              variant="ghost"
              size="icon"
              aria-label="Opciones de enfoque"
              aria-expanded={immersiveMenuOpen}
              aria-controls="immersive-options-panel"
              onClick={() => setImmersiveMenuOpen((open) => !open)}
              className="h-9 w-9 rounded-[7px]"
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
                  className="ws-surface absolute inset-x-4 top-full z-30 mt-2 space-y-4 bg-card p-4 shadow-md sm:left-auto sm:right-0 sm:w-96"
                >
                  <div className="space-y-2">
                    <p className="text-[11px] font-semibold text-muted-foreground">
                      Temporizador
                    </p>
                    <div className="flex flex-wrap">{modeSwitcher}</div>
                    {durationControls}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-foreground/10 pt-3">
                    <span className="text-[12px] font-medium text-muted-foreground">
                      Densidad
                    </span>
                    {densitySwitcher}
                  </div>

                  <div className="border-t border-foreground/10 pt-3">
                    <p className="mb-2 text-[11px] font-semibold text-muted-foreground">
                      Ambiente de estudio
                    </p>
                    <AmbientPlayer controller={ambient} compact />
                  </div>

                  <div className="border-t border-foreground/10 pt-3">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void askNotifications()}
                      className="h-9 w-full justify-start rounded-[7px] text-[12px]"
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

        <div className="relative z-10 mx-auto flex w-full max-w-2xl flex-1 flex-col items-center justify-center px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-4">
          {renderTimerRing("size-72 max-w-full sm:size-[22rem]")}

          <AnimatePresence>
            {completed ? (
              <motion.p
                key="immersive-completed"
                initial={allowPanelMotion ? { opacity: 0, y: 4 } : false}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: panelDuration, ease: "easeOut" }}
                className="mt-4 inline-flex items-center gap-1.5 px-1 py-1 text-[12px] font-medium text-emerald-700 dark:text-emerald-300"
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
              className="ws-row mt-4 inline-flex min-h-11 items-center gap-2 px-3 text-[12px] font-medium text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Volume2 className="h-3.5 w-3.5 text-primary" />
              <span>Sonando · {ambient.activePreset.label}</span>
            </button>
          ) : null}

          {timerFeedback ? <div className="mt-5">{timerFeedback}</div> : null}
        </div>
      </section>,
      immersiveHost,
    );
  }

  return (
    <div
      data-focus-view="habitual"
      data-focus-density={density}
      className="mx-auto w-full max-w-[1440px] space-y-6 px-4 pb-6 pt-2 sm:space-y-7 sm:px-6 lg:px-8"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-foreground/10 pb-4">
        <h1 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.026em] text-foreground">
          Modo Enfoque
        </h1>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Vista de Modo Enfoque"
            className="inline-flex items-center gap-0.5 rounded-[10px] bg-foreground/[0.055] p-1"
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
                    "relative rounded-[7px] px-3 py-1.5 text-[12px] max-md:min-h-11 font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
                    active
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId={allowNavMotion ? "focus-view-indicator" : undefined}
                      transition={{ duration: navDuration, ease: "easeOut" }}
                      className="absolute inset-0 rounded-[7px] bg-primary/10"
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
              variant="ghost"
              size="sm"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
              title={isFullscreen ? "Salir de pantalla completa" : "Pantalla completa"}
              className="h-9 rounded-[7px] px-3 text-[12px] text-muted-foreground"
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

      <div className="grid gap-8 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] xl:items-start xl:gap-10">
        <section
          aria-label="Temporizador de enfoque"
          className="flex min-w-0 flex-col"
        >
          <div className="flex justify-center">{modeSwitcher}</div>

          <div className="mt-3 sm:mt-4">{renderTimerRing("size-[17rem] max-w-full sm:size-80")}</div>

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
                <span className="inline-flex items-center gap-1.5 px-1 py-1 text-[12px] font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {mode === "focus" ? "Sesión completada" : "Descanso terminado"}
                </span>
              </motion.div>
            ) : null}
          </AnimatePresence>

          {renderMainControls(true)}

          <details className="mt-2 self-center text-[12px] text-muted-foreground">
            <summary className="ws-row mx-auto w-fit cursor-pointer px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:py-3.5">Duraciones</summary>
            {durationControls}
          </details>

          {isDetailed && sessionsDone > 0 ? (
            <p className="mt-4 text-center text-[12px] text-muted-foreground">
              Sesiones de enfoque en esta visita: {renderCounter(sessionsDone)}
            </p>
          ) : null}

          <div className="mx-auto mt-6 w-full max-w-lg border-y border-foreground/10 py-1">
            <button
              type="button"
              aria-expanded={ambientOpen}
              aria-controls="focus-ambient-panel"
              onClick={() => setAmbientOpen((open) => !open)}
              className="ws-row flex min-h-11 w-full items-center justify-between gap-2 px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex min-w-0 items-center gap-2 text-[13px] font-medium text-foreground">
                <Layers className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.8} />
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
                  "h-4 w-4 shrink-0 text-muted-foreground",
                  allowPanelMotion && "transition-transform",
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

        <div className="min-w-0 space-y-6 border-t border-foreground/10 pt-5 xl:border-l xl:border-t-0 xl:pl-8 xl:pt-0">
          <section
            aria-label="Estadísticas de enfoque"
            className="min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[16px] font-semibold tracking-[-0.015em] text-foreground">
                <BarChart3 className="h-4 w-4 text-muted-foreground" strokeWidth={1.8} />
                Estadísticas
              </h2>

              <div className="flex items-center gap-2">
                {isDetailed ? (
                  <span className="inline-flex items-center gap-1 font-mono text-[12px] font-medium tabular-nums text-muted-foreground">
                    <Flame className="h-3.5 w-3.5 text-amber-500" />
                    {renderCounter(stats?.streak_days ?? 0, " días")}
                  </span>
                ) : null}

                <button
                  type="button"
                  aria-expanded={historyOpen}
                  aria-controls="focus-history-panel"
                  onClick={() => setHistoryOpen((open) => !open)}
                  className="ws-row inline-flex min-h-11 items-center gap-1 px-2 text-[12px] font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>Últimos 7 días</span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5",
                      allowPanelMotion && "transition-transform",
                      historyOpen && "rotate-180",
                    )}
                  />
                </button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 divide-x divide-foreground/10 border-y border-foreground/10 py-3">
              <div className="pr-3">
                <p className="text-[11.5px] font-medium text-muted-foreground">Hoy</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground sm:text-xl">
                  {renderCounter(stats?.today_minutes ?? 0, " min")}
                </p>
              </div>
              <div className="px-3">
                <p className="text-[11.5px] font-medium text-muted-foreground">Semana</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground sm:text-xl">
                  {renderCounter(weekMetric.value, weekMetric.suffix)}
                </p>
              </div>
              <div className="pl-3">
                <p className="text-[11.5px] font-medium text-muted-foreground">Sesiones</p>
                <p className="mt-1 font-mono text-base font-semibold tabular-nums text-foreground sm:text-xl">
                  {renderCounter(stats?.total_sessions ?? 0)}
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
                  <div className="mt-4">
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>Actividad reciente</span>
                      <span>minutos de enfoque</span>
                    </div>
                    <div className="mt-3 flex min-h-24 items-end gap-2">
                      {(stats?.days ?? []).map((day) => {
                        const height = Math.max(5, Math.round((day.minutes / maxDay) * 100));
                        const label = new Date(`${day.date}T12:00:00`).toLocaleDateString("es-ES", {
                          weekday: "short",
                        });
                        return (
                          <div key={day.date} className="flex flex-1 flex-col items-center gap-1">
                            <span className="text-[11px] font-medium tabular-nums text-muted-foreground">
                              {day.minutes}
                            </span>
                            <div aria-hidden="true" className="flex h-16 w-full max-w-8 items-end border-b border-foreground/10">
                              <div
                                className="w-full origin-bottom rounded-t-sm bg-primary/75"
                                style={{ height: `${height}%` }}
                              />
                            </div>
                            <span className="text-[11px] text-muted-foreground">
                              {capitalize(label)}
                            </span>
                          </div>
                        );
                      })}
                      {!stats ? (
                        <div className="flex w-full justify-center py-8">
                          <Loader2 className={cn("h-5 w-5 text-muted-foreground", allowPanelMotion && "animate-spin")} />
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
