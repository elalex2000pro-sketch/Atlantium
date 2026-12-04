"use client";

import { useCallback, useSyncExternalStore } from "react";

import type { LevelUpToastExtras } from "@/components/gamification-toast";
import { Button } from "@/components/ui/button";
import {
  claimCookieLevelNotice,
  getEquippedCookieRewards,
  setCookieRewardEquipped,
  subscribeCookieOutfit,
} from "@/lib/cookie-rewards";
import type { XpEventDetail } from "@/lib/gamification";

type CookieUnlocks = NonNullable<ReturnType<typeof claimCookieLevelNotice>>;

function CookieRewardActions({ userId, rewards }: { userId: string; rewards: CookieUnlocks }) {
  const readOutfit = useCallback(() => getEquippedCookieRewards(userId).join(","), [userId]);
  const outfit = useSyncExternalStore(subscribeCookieOutfit, readOutfit, () => "").split(",");
  return (
    <div className="mt-2 flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
      {rewards.map(({ id, name }) => {
        const equipped = outfit.includes(id);
        return (
          <Button key={id} type="button" variant="outline" size="sm" className="transition-none"
            aria-label={equipped ? `Cookie lleva ${name.toLowerCase()}` : `Equipar ${name.toLowerCase()} en Cookie`} aria-disabled={equipped}
            onClick={() => { if (!equipped) setCookieRewardEquipped(userId, id, true); }}>
            {equipped ? "Equipado" : "Equipar"}{rewards.length > 1 ? ` · ${name}` : ""}
          </Button>
        );
      })}
    </div>
  );
}

export function useCookieLevelUpExtras(onCelebrate: (happy: boolean) => void) {
  return useCallback(({ userId, previousLevel, level }: XpEventDetail): LevelUpToastExtras | undefined => {
    const rewards = claimCookieLevelNotice(userId, previousLevel, level);
    if (!rewards) return;
    return {
      message: rewards.length ? (
        <p className="text-[10.5px] text-muted-foreground">
          Cookie desbloqueó: {rewards.map((reward) => reward.name).join(", ")}
        </p>
      ) : undefined,
      actions: rewards.length ? <CookieRewardActions userId={userId} rewards={rewards} /> : undefined,
      onShow: () => {
        onCelebrate(true);
        const timeout = window.setTimeout(() => onCelebrate(false), 3800);
        return () => {
          window.clearTimeout(timeout);
          onCelebrate(false);
        };
      },
    };
  }, [onCelebrate]);
}
