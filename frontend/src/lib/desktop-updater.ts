/**
 * Contrato del actualizador integrado de escritorio (Electron) y coordinador
 * de cierre seguro para impedir pérdidas de datos antes de reiniciar.
 */

import {
  DEFAULT_SNOOZE_HOURS,
  compareVersions,
  normalizeVersion,
} from "@/lib/app-update";

export type DesktopUpdaterStatus =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "current"
  | "error"
  | "disabled";

export type DesktopUpdaterErrorStage = "check" | "download" | "install" | null;

export interface DesktopUpdaterState {
  status: DesktopUpdaterStatus;
  version: string | null;
  progress: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
  releaseNotes: string;
  releaseDate: string | null;
  releaseUrl?: string | null;
  error: string | null;
  errorStage?: DesktopUpdaterErrorStage;
  manualCheck?: boolean;
  installBlockedMessage?: string | null;
  platform?: string;
}

/** Un estado pendiente del puente no implica que la versión siga siendo nueva. */
export function getDesktopUpdateStatus(
  state: DesktopUpdaterState,
  currentVersion: string,
): DesktopUpdaterStatus {
  if (
    (state.status === "available" ||
      state.status === "downloading" ||
      state.status === "ready") &&
    (!state.version || !/^v?\d+\.\d+\.\d+$/.test(state.version))
  ) {
    return "error";
  }
  if (
    state.version &&
    (state.status === "available" ||
      state.status === "downloading" ||
      state.status === "ready") &&
    compareVersions(state.version, currentVersion) <= 0
  ) {
    return "current";
  }
  return state.status;
}

export interface DesktopUpdaterInstallResult {
  ok: boolean;
  reason?: string;
  message?: string;
}

export interface DesktopUpdaterBridge {
  getState: () => Promise<DesktopUpdaterState>;
  check: () => Promise<DesktopUpdaterState>;
  download: () => Promise<DesktopUpdaterState>;
  install: () => Promise<DesktopUpdaterInstallResult>;
  onState: (callback: (state: DesktopUpdaterState) => void) => () => void;
}

/** Devuelve el puente solo cuando la app corre dentro de Electron. */
export function getDesktopUpdater(): DesktopUpdaterBridge | null {
  if (typeof window === "undefined") return null;
  return window.autopilotDesktop?.updater ?? null;
}

const DESKTOP_SNOOZE_KEY = "academic-autopilot:desktop-update-snooze";

export function snoozeDesktopUpdate(
  version: string | null | undefined,
  hours = DEFAULT_SNOOZE_HOURS,
): void {
  if (typeof window === "undefined") return;
  const cleanVersion = normalizeVersion(version);
  if (!cleanVersion) return;
  const until = Date.now() + Math.max(1, hours) * 60 * 60 * 1000;
  try {
    window.localStorage.setItem(
      DESKTOP_SNOOZE_KEY,
      JSON.stringify({ version: cleanVersion, until }),
    );
  } catch {
    // Si localStorage no está disponible, el aplazamiento solo dura la sesión.
  }
}

export function isDesktopUpdateSnoozed(
  version: string | null | undefined,
  now = Date.now(),
): boolean {
  if (typeof window === "undefined") return false;
  const cleanVersion = normalizeVersion(version);
  if (!cleanVersion) return false;
  try {
    const raw = window.localStorage.getItem(DESKTOP_SNOOZE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { version?: unknown; until?: unknown };
    if (
      typeof parsed?.version !== "string" ||
      typeof parsed?.until !== "number" ||
      !Number.isFinite(parsed.until)
    ) {
      return false;
    }
    if (parsed.until <= now) return false;
    // Si aparece una versión más reciente que la pospuesta, se vuelve a avisar.
    return compareVersions(cleanVersion, parsed.version) <= 0;
  } catch {
    return false;
  }
}

export function clearDesktopUpdateSnooze(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DESKTOP_SNOOZE_KEY);
  } catch {
    // Ignorar.
  }
}

export type SafeRestartSource = "notebooks" | "pdf" | "canvas" | "office";

export interface SafeRestartBlocker {
  source: SafeRestartSource;
  message: string;
}

export interface SafeRestartCheckResult {
  ok: boolean;
  blockers: SafeRestartBlocker[];
}

export type SafeRestartGuard = () => Promise<SafeRestartBlocker | null>;

const restartGuards = new Map<string, SafeRestartGuard>();

/**
 * Ejecuta todas las comprobaciones y volcados pendientes de los editores activos
 * en esta ventana antes de permitir que Electron cierre y actualice la app.
 */
export async function prepareDesktopSafeRestart(): Promise<SafeRestartCheckResult> {
  if (restartGuards.size === 0) {
    return { ok: true, blockers: [] };
  }
  const entries = Array.from(restartGuards.values());
  const results = await Promise.all(
    entries.map(async (guard): Promise<SafeRestartBlocker | null> => {
      try {
        return await guard();
      } catch {
        return {
          source: "office",
          message:
            "No se pudo confirmar el guardado de un documento abierto. Guárdalo manualmente antes de reiniciar y actualizar.",
        };
      }
    }),
  );
  const blockers = results.filter(
    (item): item is SafeRestartBlocker => Boolean(item && item.message),
  );
  return {
    ok: blockers.length === 0,
    blockers,
  };
}

export function bindDesktopSafeRestartGlobal(): void {
  if (typeof window === "undefined") return;
  window.__atlantiumPrepareSafeRestart = prepareDesktopSafeRestart;
  // Alias heredado para instalaciones Electron <= 1.8.0.
  window.__miibooPrepareSafeRestart = prepareDesktopSafeRestart;
}

export function registerDesktopRestartGuard(
  id: string,
  guard: SafeRestartGuard,
): () => void {
  restartGuards.set(id, guard);
  bindDesktopSafeRestartGlobal();
  return () => {
    if (restartGuards.get(id) === guard) {
      restartGuards.delete(id);
    }
  };
}

