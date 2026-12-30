"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { THEME_STORAGE_KEY } from "@/components/theme-provider";
import {
  animationDuration,
  APPEARANCE_DEFAULTS,
  EFFECT_DEFAULTS,
  getAccentTokens,
  normalizeVisualPreferences,
  resolvePerformanceProfile,
  type EffectivePerformanceProfile,
  type PerformanceProfile,
  type VisualPreferences,
} from "@/lib/interface-preferences";
import { WALLPAPER_STORAGE_KEY } from "@/lib/wallpaper";
import type { DesktopTitlebarState } from "@/types/desktop";

const STORAGE_KEY = "academic-autopilot-preferences";

export type AnimationLevel = "reduced" | "standard" | "ultra";
export type { PerformanceProfile } from "@/lib/interface-preferences";
export type GlassStyle = "standard" | "pure";
export type InterfaceStyle = "glass" | "solid" | "wallpaper";
export const WALLPAPER_PRESETS = [
  { value: "coast", label: "Costa" },
  { value: "forest", label: "Bosque" },
  { value: "dusk", label: "Atardecer" },
  { value: "aurora", label: "Aurora" },
] as const;
export type WallpaperPreset = (typeof WALLPAPER_PRESETS)[number]["value"];

export interface Preferences extends VisualPreferences {
  /** Aplica tachado y tono apagado a las vencidas dentro del historial. */
  autoStrikeOverdue: boolean;
  /**
   * Preferencia de marco personalizado de Electron. El marco efectivo se aplica
   * al iniciar la ventana y puede requerir un marco nativo.
   */
  useCustomTitlebar: boolean;
  /** Intensidad global de transiciones y animaciones. */
  animationLevel: AnimationLevel;
  /** Perfil de coste visual: cristal completo o interfaz plana y ligera. */
  performanceProfile: PerformanceProfile;
  /** Nivel de transparencia del cristal: el actual o Pure Glass. */
  glassStyle: GlassStyle;
  interfaceStyle: InterfaceStyle;
  wallpaperPreset: WallpaperPreset;
}

const DEFAULT_PREFERENCES: Preferences = {
  ...APPEARANCE_DEFAULTS,
  ...EFFECT_DEFAULTS,
  autoStrikeOverdue: true,
  useCustomTitlebar: true,
  animationLevel: "standard",
  performanceProfile: "auto",
  glassStyle: "standard",
  interfaceStyle: "glass",
  wallpaperPreset: "coast",
};

const ANIMATION_LEVELS: AnimationLevel[] = ["reduced", "standard", "ultra"];
const PERFORMANCE_PROFILES: PerformanceProfile[] = ["auto", "efficiency", "balanced", "quality"];
const GLASS_STYLES: GlassStyle[] = ["standard", "pure"];

/**
 * Acepta el antiguo valor `fluid` y lo migra a `ultra`. Así las preferencias
 * guardadas antes de este cambio siguen funcionando sin perder el nivel máximo.
 */
function normalizeAnimationLevel(value: unknown): AnimationLevel | null {
  if (value === "fluid") return "ultra";
  return typeof value === "string" && (ANIMATION_LEVELS as string[]).includes(value)
    ? (value as AnimationLevel)
    : null;
}

export interface DesktopAutostartState {
  supported: boolean;
  openAtLogin: boolean;
  startMinimized: boolean;
}

const DEFAULT_DESKTOP_AUTOSTART: DesktopAutostartState = {
  supported: false,
  openAtLogin: false,
  startMinimized: false,
};

interface PreferencesContextValue extends Preferences {
  setAutoStrikeOverdue: (value: boolean) => void;
  setUseCustomTitlebar: (value: boolean) => Promise<void>;
  desktopTitlebar: DesktopTitlebarState | null;
  desktopTitlebarBusy: boolean;
  desktopTitlebarError: boolean;
  isDesktop: boolean;
  desktopAutostart: DesktopAutostartState;
  setDesktopAutostart: (patch: {
    openAtLogin?: boolean;
    startMinimized?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  setAnimationLevel: (value: AnimationLevel) => void;
  setPerformanceProfile: (value: PerformanceProfile) => void;
  setGlassStyle: (value: GlassStyle) => void;
  setInterfaceStyle: (value: InterfaceStyle) => void;
  setWallpaperPreset: (value: WallpaperPreset) => void;
  setVisualPreferences: (patch: Partial<VisualPreferences>) => void;
  resetPerformancePreferences: () => void;
  effectivePerformanceProfile: EffectivePerformanceProfile;
  batteryAvailable: boolean;
  systemReducedMotion: boolean;
  showAppearanceIntro: boolean;
  resetPreferences: () => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function isPerformanceProfile(value: unknown): value is PerformanceProfile {
  return typeof value === "string" && (PERFORMANCE_PROFILES as string[]).includes(value);
}

function isGlassStyle(value: unknown): value is GlassStyle {
  return typeof value === "string" && (GLASS_STYLES as string[]).includes(value);
}

function readPreferences(): Preferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<Preferences>;
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      ...normalizeVisualPreferences(parsed),
      autoStrikeOverdue:
        typeof parsed.autoStrikeOverdue === "boolean"
          ? parsed.autoStrikeOverdue
          : DEFAULT_PREFERENCES.autoStrikeOverdue,
      useCustomTitlebar:
        typeof parsed.useCustomTitlebar === "boolean"
          ? parsed.useCustomTitlebar
          : DEFAULT_PREFERENCES.useCustomTitlebar,
      animationLevel:
        normalizeAnimationLevel(parsed.animationLevel) ??
        DEFAULT_PREFERENCES.animationLevel,
      performanceProfile: isPerformanceProfile(parsed.performanceProfile)
        ? parsed.performanceProfile
        : DEFAULT_PREFERENCES.performanceProfile,
      glassStyle: isGlassStyle(parsed.glassStyle)
        ? parsed.glassStyle
        : DEFAULT_PREFERENCES.glassStyle,
      interfaceStyle:
        parsed.interfaceStyle === "solid" || parsed.interfaceStyle === "wallpaper"
          ? parsed.interfaceStyle
          : "glass",
      wallpaperPreset:
        WALLPAPER_PRESETS.find(({ value }) => value === parsed.wallpaperPreset)?.value ??
        DEFAULT_PREFERENCES.wallpaperPreset,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function persistPreferences(preferences: Preferences) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    /* El almacenamiento puede estar bloqueado; la preferencia sigue en memoria. */
  }
}

/**
 * Publica el nivel de animación y el perfil de rendimiento en `<html>` para que
 * `globals.css` pueda resolverlos sin que cada componente conozca el estado.
 */
function applyInterfacePreferences(
  preferences: Preferences,
  effectiveProfile: EffectivePerformanceProfile,
  lowResources: boolean,
) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.animations = preferences.animationLevel;
  root.dataset.performance = effectiveProfile;
  root.dataset.performanceSelected = preferences.performanceProfile;
  root.dataset.lowResources = lowResources ? "true" : "false";
  root.dataset.density = preferences.density;
  root.dataset.gradients = preferences.gradients ? "on" : "off";
  root.dataset.typography = preferences.typography;
  root.dataset.backgroundEffects = preferences.backgroundEffectsReduced ? "reduced" : "full";
  root.style.setProperty("--user-text-scale", `${preferences.textScale}%`);
  root.style.setProperty("--user-sidebar-scale", String(preferences.sidebarScale / 100));
  root.style.setProperty("--user-sidebar-text-scale", String(preferences.sidebarTextScale / 100));
  root.style.setProperty("--user-motion-scale", String(animationDuration(1, preferences.animationSpeed)));
  root.style.setProperty("--user-crystal-scale", String(preferences.crystalIntensity / 100));
  const accent = preferences.accentColor ? getAccentTokens(preferences.accentColor) : null;
  if (accent) {
    root.style.setProperty("--primary", accent.color);
    root.style.setProperty("--primary-foreground", accent.foreground);
  } else {
    root.style.removeProperty("--primary");
    root.style.removeProperty("--primary-foreground");
  }
  root.dataset.glass = preferences.interfaceStyle === "glass" ? preferences.glassStyle : "standard";
  root.dataset.interfaceStyle = preferences.interfaceStyle;
  root.dataset.wallpaperPreset = preferences.wallpaperPreset;
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [isDesktop, setIsDesktop] = useState(false);
  const [desktopTitlebar, setDesktopTitlebar] = useState<DesktopTitlebarState | null>(null);
  const [desktopTitlebarBusy, setDesktopTitlebarBusy] = useState(false);
  const [desktopTitlebarError, setDesktopTitlebarError] = useState(false);
  const [desktopAutostart, setDesktopAutostartState] =
    useState<DesktopAutostartState>(DEFAULT_DESKTOP_AUTOSTART);
  const [showAppearanceIntro, setShowAppearanceIntro] = useState(false);
  const [systemReducedMotion, setSystemReducedMotion] = useState(false);
  const [lowResources, setLowResources] = useState(false);
  const [charging, setCharging] = useState<boolean | null>(null);
  const effectivePerformanceProfile = resolvePerformanceProfile(preferences.performanceProfile, {
    lowResources,
    reducedMotion: systemReducedMotion,
    onBattery: charging === false,
    batterySaver: preferences.batterySaver,
    animationLevel: preferences.animationLevel,
  });

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      document.documentElement.dataset.systemReducedMotion = String(media.matches);
      setSystemReducedMotion(media.matches);
    };
    update();
    media.addEventListener("change", update);
    const device = navigator as Navigator & { deviceMemory?: number };
    setLowResources(
      (device.deviceMemory != null && device.deviceMemory <= 4) ||
      (device.hardwareConcurrency > 0 && device.hardwareConcurrency <= 4),
    );
    return () => media.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    const update = () => {
      document.documentElement.dataset.interfaceVisibility = document.hidden ? "hidden" : "visible";
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);

  useEffect(() => {
    type Battery = EventTarget & {
      charging: boolean;
      level?: number;
      chargingTime?: number;
      dischargingTime?: number;
    };
    const isSyntheticDesktopBattery = (value: Battery) =>
      value.charging === true &&
      value.level === 1 &&
      value.chargingTime === 0 &&
      value.dischargingTime === Infinity;
    const device = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    let disposed = false;
    let battery: Battery | undefined;
    const update = () => {
      if (!battery || isSyntheticDesktopBattery(battery)) {
        setCharging(null);
      } else {
        setCharging(battery.charging);
      }
    };
    void device.getBattery?.().then((value) => {
      if (disposed) return;
      battery = value;
      update();
      battery.addEventListener("chargingchange", update);
      battery.addEventListener("levelchange", update);
      battery.addEventListener("dischargingtimechange", update);
    }).catch(() => {});
    return () => {
      disposed = true;
      battery?.removeEventListener("chargingchange", update);
      battery?.removeEventListener("levelchange", update);
      battery?.removeEventListener("dischargingtimechange", update);
    };
  }, []);

  // Mantiene los atributos del documento sincronizados con cada cambio. El
  // primer render usa los valores por defecto; el efecto de montaje aplica los
  // guardados y el script de `layout.tsx` los adelanta antes del primer pintado.
  useEffect(() => {
    applyInterfacePreferences(preferences, effectivePerformanceProfile, lowResources);
  }, [preferences, effectivePerformanceProfile, lowResources]);

  useEffect(() => {
    try {
      const storage = window.localStorage;
      setShowAppearanceIntro(
        ![STORAGE_KEY, THEME_STORAGE_KEY, WALLPAPER_STORAGE_KEY].some(
          (key) => storage.getItem(key) !== null,
        ),
      );
    } catch {
      // El tour requiere almacenamiento para recordar que ya se mostró.
    }
    const stored = readPreferences();
    setPreferences(stored);

    const bridge = window.autopilotDesktop;
    if (!bridge) return;
    setIsDesktop(true);
    let cancelled = false;
    if (bridge.getWindowPreferences) {
      void bridge
        .getWindowPreferences()
        .then((desktopPreferences) => {
          if (cancelled || typeof desktopPreferences?.useCustomTitlebar !== "boolean") return;
          const { effectiveCustomTitlebar, preferredCustomTitlebar, requiresNativeFrame } = desktopPreferences;
          if (typeof effectiveCustomTitlebar === "boolean" &&
              typeof preferredCustomTitlebar === "boolean" && typeof requiresNativeFrame === "boolean") {
            setDesktopTitlebar({ effectiveCustomTitlebar, preferredCustomTitlebar, requiresNativeFrame });
            return;
          }
          setPreferences((current) => ({
            ...current,
            useCustomTitlebar: desktopPreferences.useCustomTitlebar,
          }));
        })
        .catch(() => {
          /* Sin puente de escritorio seguimos con localStorage. */
        });
    }
    if (bridge.autostart?.get) {
      void bridge.autostart
        .get()
        .then((state) => {
          if (cancelled || !state) return;
          setDesktopAutostartState({
            supported: Boolean(state.supported),
            openAtLogin: Boolean(state.openAtLogin),
            startMinimized: Boolean(state.startMinimized),
          });
        })
        .catch(() => {
          /* En entornos no compatibles el ajuste permanece oculto. */
        });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const setAutoStrikeOverdue = useCallback((value: boolean) => {
    setPreferences((current) => {
      const next = { ...current, autoStrikeOverdue: value };
      persistPreferences(next);
      return next;
    });
  }, []);

  const setUseCustomTitlebar = useCallback(async (value: boolean) => {
    const bridge = window.autopilotDesktop;
    if (bridge) {
      if (!bridge.setWindowTitlebarPreference) return;
      setDesktopTitlebarBusy(true);
      setDesktopTitlebarError(false);
      try {
        const { ok, ...state } = await bridge.setWindowTitlebarPreference(value);
        setDesktopTitlebar(state);
        setDesktopTitlebarError(!ok);
      } catch {
        setDesktopTitlebarError(true);
      } finally {
        setDesktopTitlebarBusy(false);
      }
      return;
    }
    setPreferences((current) => {
      const next = { ...current, useCustomTitlebar: value };
      persistPreferences(next);
      return next;
    });
  }, []);

  const setDesktopAutostart = useCallback(
    async (patch: {
      openAtLogin?: boolean;
      startMinimized?: boolean;
    }): Promise<{ ok: boolean; error?: string }> => {
      const bridge = window.autopilotDesktop?.autostart;
      if (!bridge?.set) {
        return {
          ok: false,
          error: "La integración de escritorio no está disponible.",
        };
      }
      try {
        const next = await bridge.set(patch);
        if (!next) {
          return {
            ok: false,
            error: "No se pudo guardar la configuración de escritorio.",
          };
        }
        setDesktopAutostartState({
          supported: Boolean(next.supported),
          openAtLogin: Boolean(next.openAtLogin),
          startMinimized: Boolean(next.startMinimized),
        });
        if (!next.ok) {
          return {
            ok: false,
            error: next.error || "No se pudo guardar la configuración de escritorio.",
          };
        }
        return { ok: true };
      } catch {
        return {
          ok: false,
          error: "No se pudo comunicar con la aplicación de escritorio.",
        };
      }
    },
    [],
  );

  const setAnimationLevel = useCallback((value: AnimationLevel) => {
    setPreferences((current) => {
      const next = { ...current, animationLevel: value };
      persistPreferences(next);
      return next;
    });
  }, []);

  const setPerformanceProfile = useCallback((value: PerformanceProfile) => {
    setPreferences((current) => {
      const next = { ...current, performanceProfile: value };
      persistPreferences(next);
      return next;
    });
  }, []);

  const setGlassStyle = useCallback((value: GlassStyle) => {
    setPreferences((current) => {
      const next = { ...current, glassStyle: value };
      persistPreferences(next);
      return next;
    });
  }, []);

  const setInterfaceStyle = useCallback((value: InterfaceStyle) => {
    setShowAppearanceIntro(false);
    setPreferences((current) => {
      const next = { ...current, interfaceStyle: value };
      persistPreferences(next);
      return next;
    });
  }, []);

  const setWallpaperPreset = useCallback((value: WallpaperPreset) => {
    setPreferences((current) => {
      const next = { ...current, wallpaperPreset: value };
      persistPreferences(next);
      return next;
    });
  }, []);

  const resetPreferences = useCallback(() => {
    const next = { ...DEFAULT_PREFERENCES };
    if (isDesktop) {
      next.useCustomTitlebar = preferences.useCustomTitlebar;
      if (desktopTitlebar && desktopTitlebar.preferredCustomTitlebar !== DEFAULT_PREFERENCES.useCustomTitlebar) {
        void setUseCustomTitlebar(DEFAULT_PREFERENCES.useCustomTitlebar);
      }
    }
    setPreferences(next);
    persistPreferences(next);
  }, [desktopTitlebar, isDesktop, preferences.useCustomTitlebar, setUseCustomTitlebar]);

  const setVisualPreferences = useCallback((patch: Partial<VisualPreferences>) => {
    setPreferences((current) => {
      const next = { ...current, ...normalizeVisualPreferences({ ...current, ...patch }) };
      persistPreferences(next);
      return next;
    });
  }, []);

  const resetPerformancePreferences = useCallback(() => {
    setPreferences((current) => {
      const next: Preferences = {
        ...current,
        ...EFFECT_DEFAULTS,
        animationLevel: DEFAULT_PREFERENCES.animationLevel,
        performanceProfile: DEFAULT_PREFERENCES.performanceProfile,
      };
      persistPreferences(next);
      return next;
    });
  }, []);

  const value = useMemo(
    () => ({
      ...preferences,
      setAutoStrikeOverdue,
      setUseCustomTitlebar,
      desktopTitlebar,
      desktopTitlebarBusy,
      desktopTitlebarError,
      isDesktop,
      desktopAutostart,
      setDesktopAutostart,
      setAnimationLevel,
      setPerformanceProfile,
      setGlassStyle,
      setInterfaceStyle,
      setWallpaperPreset,
      showAppearanceIntro,
      effectivePerformanceProfile,
      batteryAvailable: charging !== null,
      systemReducedMotion,
      setVisualPreferences,
      resetPerformancePreferences,
      resetPreferences,
    }),
    [
      preferences,
      charging,
      effectivePerformanceProfile,
      systemReducedMotion,
      setVisualPreferences,
      resetPerformancePreferences,
      resetPreferences,
      setAnimationLevel,
      setAutoStrikeOverdue,
      setPerformanceProfile,
      setGlassStyle,
      setInterfaceStyle,
      setWallpaperPreset,
      showAppearanceIntro,
      setUseCustomTitlebar,
      desktopTitlebar,
      desktopTitlebarBusy,
      desktopTitlebarError,
      isDesktop,
      desktopAutostart,
      setDesktopAutostart,
    ],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const context = useContext(PreferencesContext);
  if (!context) {
    throw new Error("usePreferences debe usarse dentro de PreferencesProvider");
  }
  return context;
}
