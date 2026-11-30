"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CloudRain,
  Coffee,
  Music2,
  Pause,
  Play,
  Volume2,
  VolumeX,
  Waves,
  type LucideIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { AmbientEngine, type AmbientPreset } from "@/lib/ambient-audio";
import { cn } from "@/lib/utils";

const PREFS_KEY = "autopilot:focus:ambient";
const DEFAULT_PRESET: AmbientPreset = "lofi";
const DEFAULT_VOLUME = 0.55;

export const AMBIENT_PRESETS: { id: AmbientPreset; label: string; hint: string; icon: LucideIcon }[] = [
  { id: "lofi", label: "Lo-Fi", hint: "Pads y vinilo", icon: Music2 },
  { id: "rain", label: "Lluvia", hint: "Gotas suaves", icon: CloudRain },
  { id: "cafe", label: "Cafetería", hint: "Murmullo de fondo", icon: Coffee },
  { id: "white", label: "Ruido rosa", hint: "Concentración pura", icon: Waves },
];

interface AmbientPrefs {
  preset: AmbientPreset;
  volume: number;
}

export interface AmbientController {
  preset: AmbientPreset;
  activePreset: (typeof AMBIENT_PRESETS)[number];
  volume: number;
  playing: boolean;
  error: string | null;
  toggle: () => Promise<void>;
  choose: (next: AmbientPreset) => Promise<void>;
  changeVolume: (next: number) => void;
}

function readPrefs(): AmbientPrefs {
  if (typeof window === "undefined") {
    return { preset: DEFAULT_PRESET, volume: DEFAULT_VOLUME };
  }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { preset: DEFAULT_PRESET, volume: DEFAULT_VOLUME };
    const parsed = JSON.parse(raw) as Partial<AmbientPrefs>;
    const preset = AMBIENT_PRESETS.some((item) => item.id === parsed.preset)
      ? (parsed.preset as AmbientPreset)
      : DEFAULT_PRESET;
    const volume =
      typeof parsed.volume === "number" && Number.isFinite(parsed.volume)
        ? Math.max(0, Math.min(1, parsed.volume))
        : DEFAULT_VOLUME;
    return { preset, volume };
  } catch {
    return { preset: DEFAULT_PRESET, volume: DEFAULT_VOLUME };
  }
}

function persistPrefs(nextPreset: AmbientPreset, nextVolume: number) {
  try {
    window.localStorage.setItem(
      PREFS_KEY,
      JSON.stringify({ preset: nextPreset, volume: nextVolume }),
    );
  } catch {
    /* Preferencia no persistente. */
  }
}

/**
 * Controlador local del motor de audio ambiental para una única instancia
 * persistente mientras la vista de Modo Enfoque siga montada.
 * Al desmontarse la vista (abandonar /focus), detiene el motor limpiamente.
 */
export function useAmbientController(): AmbientController {
  const engineRef = useRef<AmbientEngine | null>(null);
  const [preset, setPreset] = useState<AmbientPreset>(DEFAULT_PRESET);
  const [volume, setVolume] = useState(DEFAULT_VOLUME);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const prefs = readPrefs();
    setPreset(prefs.preset);
    setVolume(prefs.volume);
    return () => {
      engineRef.current?.stop();
      engineRef.current = null;
    };
  }, []);

  const getEngine = useCallback((): AmbientEngine => {
    if (!engineRef.current) engineRef.current = new AmbientEngine();
    return engineRef.current;
  }, []);

  const toggle = useCallback(async () => {
    setError(null);
    if (playing) {
      engineRef.current?.stop();
      setPlaying(false);
      return;
    }
    try {
      await getEngine().start(preset, volume);
      setPlaying(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo iniciar el audio.");
    }
  }, [getEngine, playing, preset, volume]);

  const choose = useCallback(async (next: AmbientPreset) => {
    setPreset(next);
    persistPrefs(next, volume);
    setError(null);
    if (!playing) return;
    try {
      await getEngine().start(next, volume);
    } catch (cause) {
      setPlaying(false);
      setError(cause instanceof Error ? cause.message : "No se pudo cambiar el sonido.");
    }
  }, [getEngine, playing, volume]);

  const changeVolume = useCallback((next: number) => {
    setVolume(next);
    engineRef.current?.setVolume(next);
    persistPrefs(preset, next);
  }, [preset]);

  const activePreset = AMBIENT_PRESETS.find((item) => item.id === preset) ?? AMBIENT_PRESETS[0];

  return {
    preset,
    activePreset,
    volume,
    playing,
    error,
    toggle,
    choose,
    changeVolume,
  };
}

/**
 * Reproductor de ambiente para el Modo Enfoque. Genera el sonido localmente,
 * así que no depende de servicios externos ni de la red.
 */
export function AmbientPlayer({
  controller,
  compact = false,
}: {
  controller?: AmbientController;
  compact?: boolean;
}) {
  if (controller) {
    return <AmbientPlayerView controller={controller} compact={compact} />;
  }
  return <StandaloneAmbientPlayer compact={compact} />;
}

function StandaloneAmbientPlayer({ compact }: { compact: boolean }) {
  const controller = useAmbientController();
  return <AmbientPlayerView controller={controller} compact={compact} />;
}

function AmbientPlayerView({
  controller,
  compact,
}: {
  controller: AmbientController;
  compact: boolean;
}) {
  const { preset, activePreset: active, volume, playing, error, toggle, choose, changeVolume } = controller;

  return (
    <div className={cn("space-y-3", !compact && "pt-3")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-black/[0.07] bg-black/[0.03] text-slate-700 dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-white/75">
            <active.icon className="h-4 w-4" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[12px] font-medium text-slate-700 dark:text-white/75">
              {playing ? `Sonando · ${active.label}` : "Elige un sonido para concentrarte"}
            </p>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          variant={playing ? "secondary" : "default"}
          onClick={() => void toggle()}
          className="h-8 rounded-lg px-3 text-[11.5px]"
        >
          {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {playing ? "Pausar audio" : "Reproducir"}
        </Button>
      </div>

      <div className={cn("grid gap-1.5", compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-4")}>
        {AMBIENT_PRESETS.map((item) => {
          const Icon = item.icon;
          const selected = item.id === preset;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => void choose(item.id)}
              aria-pressed={selected}
              className={cn(
                "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/35",
                selected
                  ? "border-primary/40 bg-primary/[0.08] text-slate-900 dark:border-primary/45 dark:bg-primary/15 dark:text-white"
                  : "border-black/[0.07] bg-white/55 text-slate-600 hover:bg-white/85 hover:text-slate-900 dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-white/55 dark:hover:bg-white/[0.07] dark:hover:text-white/85",
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
              <span className="min-w-0">
                <span className="block truncate text-[11px] font-medium">{item.label}</span>
                {!compact ? (
                  <span className="block truncate text-[9.5px] opacity-65">{item.hint}</span>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <VolumeX className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-white/35" />
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={volume}
          onChange={(event) => changeVolume(Number(event.target.value))}
          aria-label="Volumen del ambiente"
          className="h-1 flex-1 cursor-pointer accent-primary"
        />
        <Volume2 className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-white/35" />
        <span className="w-8 text-right text-[10.5px] tabular-nums text-slate-500 dark:text-white/45">
          {Math.round(volume * 100)}%
        </span>
      </div>

      {error ? (
        <p className="text-[11px] text-rose-600 dark:text-rose-300">{error}</p>
      ) : null}
    </div>
  );
}
