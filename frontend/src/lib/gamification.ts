/**
 * Gamificación local por usuario: EXP, niveles, recompensas y cosméticos.
 *
 * Se guarda en localStorage porque es progreso personal del dispositivo. Las
 * tareas premiadas se recuerdan por id para que desmarcar y volver a marcar no
 * genere EXP infinito.
 */

export const XP_EVENT = "autopilot:xp";
export const LEVEL_UP_EVENT = "autopilot:level-up";
export const COSMETICS_EVENT = "autopilot:cosmetics";
export const TASK_XP = 15;
export const FOCUS_XP = 25;
export const MAX_LEVEL = 99;
export const WEEKLY_STUDY_GOAL = 3;

const LEVEL_COST_CAP_START = 13;
const MAX_XP_PER_LEVEL = 1200;

const TITLES = [
  "Aprendiz",
  "Explorador",
  "Analista",
  "Arquitecto",
  "Ingeniero",
  "Maestro",
  "Leyenda",
];

export interface GamificationState {
  xp: number;
  awardedTasks: string[];
  awardedFocusSessions?: string[];
  studyDays?: number[];
  equippedBadge: string | null;
  equippedTheme: string | null;
}

export interface LevelInfo {
  xp: number;
  level: number;
  title: string;
  currentLevelXp: number;
  nextLevelXp: number;
  progress: number;
  toNext: number;
}

export interface XpEventDetail {
  userId: string;
  previousLevel: number;
  xp: number;
  amount: number;
  reason: string;
  level: number;
  title: string;
  leveledUp: boolean;
  info: LevelInfo;
  unlocked: CosmeticReward[];
}

export interface ChatSticker {
  id: string;
  name: string;
  emoji: string;
  level: number;
  pack: string;
}

export type CosmeticKind = "badge" | "sticker" | "theme";

export interface CosmeticReward {
  id: string;
  kind: CosmeticKind;
  name: string;
  description: string;
  level: number;
  emoji: string;
  accent: string;
}

export const CHAT_STICKERS: ChatSticker[] = [
  { id: "sparkles", name: "Chispa", emoji: "✨", level: 1, pack: "Base" },
  { id: "star", name: "Estrella", emoji: "🌟", level: 1, pack: "Base" },
  { id: "focus", name: "Enfoque", emoji: "🎯", level: 3, pack: "Enfoque" },
  { id: "flame", name: "Racha", emoji: "🔥", level: 3, pack: "Enfoque" },
  { id: "rocket", name: "Despegue", emoji: "🚀", level: 5, pack: "Impulso" },
  { id: "brain", name: "Cerebro", emoji: "🧠", level: 6, pack: "Estudio" },
  { id: "books", name: "Estudio", emoji: "📚", level: 6, pack: "Estudio" },
  { id: "crown", name: "Corona", emoji: "👑", level: 8, pack: "Leyenda" },
  { id: "galaxy", name: "Galaxia", emoji: "🌌", level: 9, pack: "Leyenda" },
];

export const COSMETIC_REWARDS: CosmeticReward[] = [
  {
    id: "badge-explorer",
    kind: "badge",
    name: "Explorador",
    description: "Insignia para tu perfil.",
    level: 2,
    emoji: "🧭",
    accent: "#0066FF",
  },
  {
    id: "pack-focus",
    kind: "sticker",
    name: "Pack Enfoque",
    description: "Dos stickers nuevos para el chat.",
    level: 3,
    emoji: "🎯",
    accent: "#FF9500",
  },
  {
    id: "badge-architect",
    kind: "badge",
    name: "Arquitecto",
    description: "Insignia para tu perfil.",
    level: 4,
    emoji: "🏛️",
    accent: "#AF52DE",
  },
  {
    id: "theme-aurora",
    kind: "theme",
    name: "Tema Aurora",
    description: "Acentos violeta exclusivos para la interfaz.",
    level: 5,
    emoji: "🌌",
    accent: "#AF52DE",
  },
  {
    id: "pack-study",
    kind: "sticker",
    name: "Pack Estudio",
    description: "Dos stickers de repaso para el chat.",
    level: 6,
    emoji: "📚",
    accent: "#34C759",
  },
  {
    id: "badge-legend",
    kind: "badge",
    name: "Leyenda",
    description: "La insignia más alta del perfil.",
    level: 7,
    emoji: "👑",
    accent: "#FFCC00",
  },
];

function storageKey(userId: string): string {
  return `autopilot:gamification:${userId}`;
}

/** EXP acumulada necesaria para alcanzar un nivel. Nivel 1 = 0. */
export function xpForLevel(level: number): number {
  const safe = Math.max(1, Math.floor(level));
  const rampLevel = Math.min(safe, LEVEL_COST_CAP_START);
  return 50 * (rampLevel - 1) * rampLevel + (safe - rampLevel) * MAX_XP_PER_LEVEL;
}

export function getLevelInfo(xp: number): LevelInfo {
  const safeXp = Math.max(0, Math.floor(xp));
  let level = 1;
  while (level < MAX_LEVEL && safeXp >= xpForLevel(level + 1)) level += 1;

  const currentLevelXp = xpForLevel(level);
  const atMaxLevel = level === MAX_LEVEL;
  const nextLevelXp = atMaxLevel ? currentLevelXp : xpForLevel(level + 1);
  const span = Math.max(1, nextLevelXp - currentLevelXp);
  const progress = Math.max(0, Math.min(1, (safeXp - currentLevelXp) / span));

  return {
    xp: safeXp,
    level,
    title: TITLES[Math.min(level - 1, TITLES.length - 1)],
    currentLevelXp,
    nextLevelXp,
    progress: atMaxLevel ? 1 : progress,
    toNext: Math.max(0, nextLevelXp - safeXp),
  };
}

function studyDayKey(date: Date): number {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
}

export function getStudyDaysThisWeek(days: readonly number[] = [], today = new Date()): number {
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
  const start = studyDayKey(monday);
  const end = studyDayKey(today);
  return new Set(days.filter((day) => day >= start && day <= end)).size;
}

export function getStudyMilestones(state: GamificationState) {
  return [
    { title: "Plan en marcha", goal: "Completa 5 tareas distintas", target: 5, count: new Set(state.awardedTasks).size },
    { title: "Tiempo para concentrarte", goal: "Completa 3 sesiones de enfoque", target: 3, count: new Set(state.awardedFocusSessions).size },
  ];
}

export function getUnlockedRewards(level: number): CosmeticReward[] {
  return COSMETIC_REWARDS.filter((reward) => reward.level <= level);
}

export function getNextReward(level: number): Pick<CosmeticReward, "name" | "level"> | null {
  const reward = COSMETIC_REWARDS.find((entry) => entry.level > level);
  const sticker = CHAT_STICKERS.find((entry) => entry.level > level);
  if (sticker && (!reward || sticker.level < reward.level)) {
    return { name: `Sticker ${sticker.name}`, level: sticker.level };
  }
  return reward ?? null;
}

export function getUnlockedStickers(level: number): ChatSticker[] {
  return CHAT_STICKERS.filter((sticker) => sticker.level <= level);
}

export function getSticker(id: string): ChatSticker | null {
  return CHAT_STICKERS.find((sticker) => sticker.id === id) ?? null;
}

export function stickerMessage(id: string): string {
  return `[[sticker:${id}]]`;
}

/**
 * Los stickers viajan como texto para que funcionen con el chat existente y
 * con los eventos WebSocket sin migraciones de base de datos.
 */
export function parseStickerMessage(content: string): ChatSticker | null {
  const match = content.trim().match(/^\[\[sticker:([a-z0-9-]+)\]\]$/);
  return match ? getSticker(match[1]) : null;
}

export function getGamification(userId: string): GamificationState {
  const empty = { xp: 0, awardedTasks: [], equippedBadge: null, equippedTheme: null };
  if (typeof window === "undefined" || !userId) return empty;
  try {
    const raw = window.localStorage.getItem(storageKey(userId));
    if (!raw) return empty;
    const parsed = JSON.parse(raw) as Partial<GamificationState> | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty;
    return {
      ...parsed,
      xp: typeof parsed.xp === "number" && Number.isFinite(parsed.xp) ? Math.max(0, parsed.xp) : 0,
      awardedTasks: Array.isArray(parsed.awardedTasks)
        ? parsed.awardedTasks.filter((value): value is string => typeof value === "string")
        : [],
      awardedFocusSessions: Array.isArray(parsed.awardedFocusSessions)
        ? parsed.awardedFocusSessions.filter((value): value is string => typeof value === "string")
        : undefined,
      studyDays: Array.isArray(parsed.studyDays)
        ? parsed.studyDays.filter((day) => Number.isInteger(day))
        : undefined,
      equippedBadge:
        typeof parsed.equippedBadge === "string" ? parsed.equippedBadge : null,
      equippedTheme:
        typeof parsed.equippedTheme === "string" ? parsed.equippedTheme : null,
    };
  } catch {
    return empty;
  }
}

function writeGamification(userId: string, state: GamificationState): boolean {
  if (typeof window === "undefined" || !userId) return false;
  try {
    window.localStorage.setItem(storageKey(userId), JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function setEquippedBadge(userId: string, badgeId: string | null): boolean {
  if (!userId) return false;
  const state = getGamification(userId);
  const level = getLevelInfo(state.xp).level;
  const valid =
    badgeId === null ||
    getUnlockedRewards(level).some(
      (reward) => reward.kind === "badge" && reward.id === badgeId,
    );
  if (!valid) return false;
  if (!writeGamification(userId, { ...state, equippedBadge: badgeId })) return false;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(COSMETICS_EVENT));
  }
  return true;
}

export function setEquippedTheme(userId: string, themeId: string | null): boolean {
  if (!userId) return false;
  const state = getGamification(userId);
  const level = getLevelInfo(state.xp).level;
  const valid =
    themeId === null ||
    getUnlockedRewards(level).some(
      (reward) => reward.kind === "theme" && reward.id === themeId,
    );
  if (!valid) return false;
  if (!writeGamification(userId, { ...state, equippedTheme: themeId })) return false;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(COSMETICS_EVENT));
  }
  return true;
}

export function applyCosmeticTheme(themeId: string | null): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.cosmeticTheme = themeId ?? "";
}

export function awardXp(
  userId: string,
  amount: number,
  reason: string,
  focusSessionId?: string,
): LevelInfo | null {
  return awardActivityXp(userId, amount, reason, undefined, focusSessionId);
}

function awardActivityXp(
  userId: string,
  amount: number,
  reason: string,
  taskId?: string,
  focusSessionId?: string,
): LevelInfo | null {
  const gainedXp = Math.round(amount);
  if (!userId || !Number.isFinite(gainedXp) || gainedXp <= 0) return null;

  const state = getGamification(userId);
  if (taskId && state.awardedTasks.includes(taskId)) return null;
  if (focusSessionId && state.awardedFocusSessions?.includes(focusSessionId)) return null;
  const before = getLevelInfo(state.xp);
  const nextXp = state.xp + gainedXp;
  const after = getLevelInfo(nextXp);

  // Persist the receipt and XP together. The focus timer retries a failed write.
  const next = { ...state, xp: nextXp };
  if (taskId) next.awardedTasks = [...state.awardedTasks, taskId];
  if (focusSessionId) next.awardedFocusSessions = [...(state.awardedFocusSessions ?? []), focusSessionId];
  if (taskId || focusSessionId) {
    const today = studyDayKey(new Date());
    next.studyDays = Array.from(new Set([...(state.studyDays ?? []), today]))
      .sort((a, b) => a - b).slice(-14);
  }
  if (!writeGamification(userId, next)) {
    if (focusSessionId) throw new Error("No se pudo guardar la experiencia de la sesión de enfoque");
    return null;
  }

  if (typeof window !== "undefined") {
    const unlocked = getUnlockedRewards(after.level).filter(
      (reward) => reward.level > before.level,
    );
    window.dispatchEvent(
      new CustomEvent<XpEventDetail>(XP_EVENT, {
        detail: {
          userId,
          previousLevel: before.level,
          xp: after.xp,
          amount: gainedXp,
          reason,
          level: after.level,
          title: after.title,
          leveledUp: after.level > before.level,
          info: after,
          unlocked,
        },
      }),
    );
    if (after.level > before.level) {
      window.dispatchEvent(
        new CustomEvent(LEVEL_UP_EVENT, {
          detail: {
            level: after.level,
            title: after.title,
            xp: after.xp,
            unlocked,
          },
        }),
      );
    }
  }

  return after;
}

/** Premia una tarea una única vez. Devuelve true si se otorgó EXP. */
export function awardTaskXp(userId: string, taskId: string): boolean {
  return Boolean(taskId && awardActivityXp(userId, TASK_XP, "Tarea completada", taskId));
}

export function awardFocusXp(userId: string, sessionId: string): void {
  if (sessionId) awardXp(userId, FOCUS_XP, "Sesión de enfoque completada", sessionId);
}
