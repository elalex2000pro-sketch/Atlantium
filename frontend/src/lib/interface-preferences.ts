export type DashboardMaxWidth = "full" | "1800" | "1400";

export const DASHBOARD_APPEARANCE_DEFAULTS = {
  dashboardMargin: 32,
  dashboardColumnRatio: 60,
  dashboardMaxWidth: "full" as DashboardMaxWidth,
};

export const SIDEBAR_APPEARANCE_DEFAULTS = {
  sidebarScale: 100,
  sidebarTextScale: 100,
};

export type TypographyOption = "default" | "system" | "serif" | "freesans";

export const APPEARANCE_DEFAULTS = {
  density: "detailed" as "essential" | "detailed",
  gradients: false,
  accentColor: "" as string,
  typography: "default" as TypographyOption,
  textScale: 100,
  ...DASHBOARD_APPEARANCE_DEFAULTS,
  ...SIDEBAR_APPEARANCE_DEFAULTS,
};

export const EFFECT_DEFAULTS = {
  animationSpeed: 100,
  crystalIntensity: 100,
  navigationMotion: true,
  panelMotion: true,
  previewMotion: true,
  batterySaver: false,
  backgroundEffectsReduced: true,
};

export type VisualPreferences = typeof APPEARANCE_DEFAULTS & typeof EFFECT_DEFAULTS;
export type EffectivePerformanceProfile = "efficiency" | "quality";
export type PerformanceProfile = EffectivePerformanceProfile | "balanced" | "auto";

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function validAccent(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

export function normalizeVisualPreferences(input: Partial<VisualPreferences>): VisualPreferences {
  const bounded = (value: number | undefined, fallback: number, min: number, max: number, step: number) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value / step) * step))
      : fallback;

  return {
    density: input.density === "essential" ? "essential" : "detailed",
    gradients: input.gradients === true,
    accentColor: validAccent(input.accentColor) ? input.accentColor : "",
    typography:
      input.typography === "system" || input.typography === "serif" || input.typography === "freesans"
        ? input.typography
        : "default",
    textScale: bounded(input.textScale, 100, 90, 125, 5),
    dashboardMargin: bounded(input.dashboardMargin, DASHBOARD_APPEARANCE_DEFAULTS.dashboardMargin, 8, 64, 4),
    dashboardColumnRatio: bounded(input.dashboardColumnRatio, DASHBOARD_APPEARANCE_DEFAULTS.dashboardColumnRatio, 50, 70, 5),
    dashboardMaxWidth:
      input.dashboardMaxWidth === "1800" || input.dashboardMaxWidth === "1400"
        ? input.dashboardMaxWidth
        : DASHBOARD_APPEARANCE_DEFAULTS.dashboardMaxWidth,
    sidebarScale: bounded(input.sidebarScale, SIDEBAR_APPEARANCE_DEFAULTS.sidebarScale, 80, 140, 5),
    sidebarTextScale: bounded(input.sidebarTextScale, SIDEBAR_APPEARANCE_DEFAULTS.sidebarTextScale, 80, 150, 5),
    animationSpeed: bounded(input.animationSpeed, 100, 50, 150, 25),
    crystalIntensity: bounded(input.crystalIntensity, 100, 0, 100, 5),
    navigationMotion: input.navigationMotion !== false,
    panelMotion: input.panelMotion !== false,
    previewMotion: input.previewMotion !== false,
    batterySaver: input.batterySaver === true,
    backgroundEffectsReduced: input.backgroundEffectsReduced !== false,
  };
}

export function getAccentTokens(hex: string) {
  const rgb = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const [red, green, blue] = rgb;
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const delta = max - min;
  const lightness = (max + min) / 2;
  const saturation = delta ? delta / (1 - Math.abs(2 * lightness - 1)) : 0;
  let hue = 0;
  if (delta) {
    if (max === red) hue = (green - blue) / delta;
    else if (max === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
  }
  const [r, g, b] = rgb.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return {
    color: `${(hue * 60 + 360) % 360} ${saturation * 100}% ${lightness * 100}%`,
    foreground: luminance <= 0.179 ? "0 0% 100%" : "0 0% 0%",
  };
}

export const APPLE_EASE = [0.22, 1, 0.36, 1] as const;

export function motionSpring(baseStiffness: number, baseDamping: number, speed: number) {
  const factor = Math.max(0.5, Math.min(1.5, speed / 100));
  return {
    type: "spring" as const,
    stiffness: Math.round(baseStiffness * factor * factor),
    damping: Math.round(baseDamping * factor),
    mass: 1,
  };
}

export function resolvePerformanceProfile(
  profile: PerformanceProfile,
  { lowResources, reducedMotion, onBattery, batterySaver, animationLevel }: {
    lowResources: boolean;
    reducedMotion: boolean;
    onBattery: boolean;
    batterySaver: boolean;
    animationLevel?: "reduced" | "standard" | "ultra";
  },
): EffectivePerformanceProfile {
  if (onBattery && batterySaver) return "efficiency";
  if (profile === "efficiency" || profile === "quality") return profile;
  if (profile === "balanced") return "quality";
  if (reducedMotion || animationLevel === "reduced") return "efficiency";
  if (animationLevel === "standard" || animationLevel === "ultra") return "quality";
  return lowResources ? "efficiency" : "quality";
}


export function animationDuration(baseDuration: number, speed: number): number {
  return baseDuration / (speed / 100);
}

export function motionAllowed(
  level: "reduced" | "standard" | "ultra",
  systemReduced: boolean,
  profile: EffectivePerformanceProfile,
  categoryEnabled: boolean,
  selectedProfile?: PerformanceProfile,
): boolean {
  if (level === "reduced" || systemReduced || !categoryEnabled) return false;
  if (profile === "efficiency" && selectedProfile !== "auto") return false;
  return true;
}
