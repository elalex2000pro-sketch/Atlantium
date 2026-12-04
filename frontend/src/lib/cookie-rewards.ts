import { getGamification, getLevelInfo, XP_EVENT } from "./gamification";

export const COOKIE_OUTFIT_EVENT = "autopilot:cookie-outfit";

export const COOKIE_REWARDS = [
  { id: "glasses", name: "Gafas", level: 2, icon: "🕶️", slot: "eyes" },
  { id: "headphones", name: "Auriculares", level: 4, icon: "🎧", slot: "ears" },
  { id: "graduation-cap", name: "Gorro de graduación", level: 6, icon: "🎓", slot: "head" },
  { id: "scarf", name: "Bufanda", level: 8, icon: "🧣", slot: "neck" },
  { id: "crown", name: "Corona", level: 10, icon: "👑", slot: "head" },
] as const;

export type CookieRewardId = (typeof COOKIE_REWARDS)[number]["id"];

export function getCookieRewards(level: number) {
  return COOKIE_REWARDS.map((reward) => ({ ...reward, unlocked: level >= reward.level }));
}

function cookieOutfitKey(userId: string) {
  return `autopilot:cookie-outfit:${userId}`;
}

export function getEquippedCookieRewards(userId: string): CookieRewardId[] {
  if (typeof window === "undefined" || !userId) return [];
  const level = getLevelInfo(getGamification(userId).xp).level;
  try {
    const stored = JSON.parse(window.localStorage.getItem(cookieOutfitKey(userId)) ?? "{}");
    return COOKIE_REWARDS
      .filter((reward) => reward.level <= level && stored?.[reward.slot] === reward.id)
      .map((reward) => reward.id);
  } catch {
    return [];
  }
}

export function setCookieRewardEquipped(userId: string, id: CookieRewardId, equipped: boolean): boolean {
  if (typeof window === "undefined" || !userId) return false;
  const level = getLevelInfo(getGamification(userId).xp).level;
  const reward = COOKIE_REWARDS.find((item) => item.id === id);
  if (!reward || reward.level > level) return false;

  const current = getEquippedCookieRewards(userId);
  const outfit = Object.fromEntries(COOKIE_REWARDS
    .filter((item) => current.includes(item.id) && item.id !== id && (!equipped || item.slot !== reward.slot))
    .map((item) => [item.slot, item.id]));
  if (equipped) outfit[reward.slot] = id;
  try {
    window.localStorage.setItem(cookieOutfitKey(userId), JSON.stringify(outfit));
  } catch {
    return false;
  }
  window.dispatchEvent(new CustomEvent(COOKIE_OUTFIT_EVENT));
  return true;
}

const cookieNotifiedLevels = new Map<string, number>();

/** Registra el aviso de Cookie por usuario, incluso después de recargar. */
export function claimCookieLevelNotice(userId: string, previousLevel: number, level: number) {
  if (!userId || level <= previousLevel || typeof window === "undefined") return null;
  const key = `autopilot:cookie-notified-level:${userId}`;
  let seen = cookieNotifiedLevels.get(userId) ?? 0;
  try {
    seen = Math.max(seen, Number(window.localStorage.getItem(key)) || 0);
  } catch { /* La memoria de esta pestaña sigue disponible. */ }
  if (level <= seen) return null;
  cookieNotifiedLevels.set(userId, level);
  try {
    window.localStorage.setItem(key, String(level));
  } catch { /* La memoria de esta pestaña sigue disponible. */ }
  return COOKIE_REWARDS.filter((reward) => reward.level > Math.max(previousLevel, seen) && reward.level <= level);
}

export function subscribeCookieOutfit(onChange: () => void) {
  const events = [COOKIE_OUTFIT_EVENT, XP_EVENT, "storage"];
  events.forEach((event) => window.addEventListener(event, onChange));
  return () => events.forEach((event) => window.removeEventListener(event, onChange));
}
