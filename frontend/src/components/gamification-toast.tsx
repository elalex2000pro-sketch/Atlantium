"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Sparkles, Trophy } from "lucide-react";

import { XP_EVENT, type XpEventDetail } from "@/lib/gamification";

export interface LevelUpToastExtras {
  message?: ReactNode;
  actions?: ReactNode;
  onShow?: () => () => void;
}

interface XpToast extends XpEventDetail {
  id: number;
  extras?: LevelUpToastExtras;
}

/** Aviso flotante cuando se gana EXP o se sube de nivel. */
export function GamificationToast({ userId, reduceMotion, panelOpen = false, panelSlot = null, getLevelUpExtras }: {
  userId: string;
  reduceMotion: boolean;
  panelOpen?: boolean;
  panelSlot?: HTMLDivElement | null;
  getLevelUpExtras?: (detail: XpEventDetail) => LevelUpToastExtras | undefined;
}) {
  const [toast, setToast] = useState<XpToast | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const lastLevelNotice = useRef<{ userId: string; level: number } | null>(null);
  const hasActions = Boolean(toast?.extras?.actions);
  const inPanel = panelSlot !== null && hasActions;

  useEffect(() => {
    const onXp = (event: Event) => {
      const detail = (event as CustomEvent<XpEventDetail>).detail;
      if (!detail || detail.userId !== userId) return;
      if (detail.leveledUp) {
        const lastLevel = lastLevelNotice.current?.userId === userId ? lastLevelNotice.current.level : 0;
        if (detail.level <= Math.max(detail.previousLevel, lastLevel)) return;
        lastLevelNotice.current = { userId, level: detail.level };
      }
      setHovered(false);
      setFocused(false);
      const extras = detail.leveledUp ? getLevelUpExtras?.(detail) : undefined;
      setToast({ ...detail, id: Date.now(), extras });
    };
    window.addEventListener(XP_EVENT, onXp);
    return () => window.removeEventListener(XP_EVENT, onXp);
  }, [getLevelUpExtras, userId]);

  useEffect(() => {
    if (!reduceMotion) return toast?.extras?.onShow?.();
  }, [toast, reduceMotion]);

  useEffect(() => {
    if (!toast || (hasActions && (hovered || focused))) return;
    const timeout = window.setTimeout(() => setToast(null), hasActions ? 12_000 : 3800);
    return () => window.clearTimeout(timeout);
  }, [toast, hasActions, hovered, focused]);

  useEffect(() => {
    setHovered(false);
    setFocused(false);
  }, [inPanel]);

  const notification = (
    <AnimatePresence>
      {toast ? (
        <motion.div
          key={toast.id}
          initial={reduceMotion ? false : { opacity: 0, y: 16, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={reduceMotion ? undefined : { opacity: 0, y: 12, scale: 0.97 }}
          transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 28 }}
          className={inPanel
            ? "px-3 pt-3"
            : panelOpen && toast.leveledUp
              ? "pointer-events-none fixed left-4 top-[max(1rem,env(safe-area-inset-top))] z-[100] w-[min(92vw,360px)] md:bottom-6 md:left-6 md:top-auto"
              : "fixed bottom-[calc(var(--mobile-nav-offset,0px)+1rem)] left-1/2 z-[90] w-[min(92vw,360px)] -translate-x-1/2 md:bottom-6 md:left-6 md:translate-x-0"}
          onPointerEnter={() => { if (hasActions) setHovered(true); }}
          onPointerLeave={() => setHovered(false)}
          onFocus={() => setFocused(true)}
          onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}
        >
          <div className="app-glass-strong rounded-2xl border border-white/40 px-3.5 py-3 shadow-[0_24px_60px_-28px_rgba(18,24,38,0.6)] dark:border-white/10">
            <div role="status" className="flex items-center gap-3">
              <span
                className={
                  toast.leveledUp
                    ? "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-sm"
                    : "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#8ab9ff]/10 dark:text-[#8ab9ff]"
                }
              >
                {toast.leveledUp ? (
                  <Trophy className="h-5 w-5" />
                ) : (
                  <Sparkles className="h-5 w-5" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-semibold text-slate-800 dark:text-white/90">
                  {toast.leveledUp
                    ? `¡Subiste al nivel ${toast.level}!`
                    : `+${toast.amount} EXP`}
                </p>
                <p className="truncate text-[10.5px] text-slate-500 dark:text-white/40">
                  {toast.leveledUp
                    ? toast.unlocked?.length
                      ? `Desbloqueado: ${toast.unlocked.map((reward) => reward.name).join(", ")}`
                      : toast.title
                    : `${toast.reason} · ${toast.info.xp} EXP`}
                </p>
                {toast.extras?.message}
              </div>
              {!toast.leveledUp ? (
                <span className="shrink-0 text-[10px] font-semibold tabular-nums text-[#0066FF] dark:text-[#8ab9ff]">
                  Nv. {toast.level}
                </span>
              ) : null}
            </div>
            {toast.extras?.actions}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
  return inPanel ? createPortal(notification, panelSlot) : notification;
}
