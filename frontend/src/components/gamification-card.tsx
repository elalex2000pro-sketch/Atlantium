"use client";

import { useEffect, useState } from "react";
import { motion, type Variants } from "framer-motion";
import { ChevronDown, Sparkles } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { RewardShelf } from "@/components/reward-shelf";
import { AnimatedCounter } from "@/components/ui/animated-counter";
import { DASHBOARD_ITEM } from "@/lib/dashboard";
import {
  MAX_LEVEL,
  WEEKLY_STUDY_GOAL,
  XP_EVENT,
  getGamification,
  getLevelInfo,
  getStudyDaysThisWeek,
  type XpEventDetail,
} from "@/lib/gamification";
import { cn } from "@/lib/utils";

function readProgress(userId: string | undefined) {
  if (!userId || typeof window === "undefined") return null;
  const state = getGamification(userId);
  return {
    userId,
    state,
    info: getLevelInfo(state.xp),
    studyDays: getStudyDaysThisWeek(state.studyDays),
  };
}

/** Tarjeta de progreso: nivel, título y EXP, integrada en el cristal del Dashboard. */
export function GamificationCard({
  compact = false,
  density = "detailed",
  animate = true,
  motionDuration = 0.35,
  variants = DASHBOARD_ITEM,
}: {
  compact?: boolean;
  density?: "essential" | "detailed";
  animate?: boolean;
  motionDuration?: number;
  variants?: Variants;
} = {}) {
  const { user } = useAuth();
  const userId = user?.id;
  const [progress, setProgress] = useState(() => readProgress(userId));
  const [rewardsOpen, setRewardsOpen] = useState(false);

  useEffect(() => {
    if (!userId) return;
    const sync = () => setProgress(readProgress(userId));
    const onXp = (event: Event) => {
      if ((event as CustomEvent<XpEventDetail>).detail?.userId === userId) sync();
    };
    let midnightTimer: number;
    const syncDay = () => {
      window.clearTimeout(midnightTimer);
      sync();
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      midnightTimer = window.setTimeout(syncDay, midnight.getTime() - Date.now());
    };
    syncDay();
    window.addEventListener(XP_EVENT, onXp);
    window.addEventListener("storage", sync);
    document.addEventListener("visibilitychange", syncDay);
    return () => {
      window.clearTimeout(midnightTimer);
      window.removeEventListener(XP_EVENT, onXp);
      window.removeEventListener("storage", sync);
      document.removeEventListener("visibilitychange", syncDay);
    };
  }, [userId]);

  if (!userId) return null;
  const current = progress?.userId === userId ? progress : null;
  const info = current?.info;
  const atMaxLevel = info?.level === MAX_LEVEL;
  const levelLabel = atMaxLevel ? "Nivel máximo alcanzado" : `Progreso al nivel ${(info?.level ?? 1) + 1}`;
  const levelRemaining = info ? (atMaxLevel ? "Nivel máximo" : `Faltan ${info.toNext} XP para el nivel ${info.level + 1}`) : "";

  if (compact) {
    if (!current) {
      return (
        <motion.section
          variants={variants}
          aria-busy="true"
          className="flex items-center gap-3 py-1.5"
        >
          <div className="h-3 w-36 rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
        </motion.section>
      );
    }

    const { info, state, studyDays } = current;
    const progressPct = Math.round(info.progress * 100);
    const isDetailed = density === "detailed";

    return (
      <motion.section
        variants={variants}
        aria-label={`Nivel ${info.level}, ${info.title}, ${info.xp} EXP`}
        className="flex flex-col justify-center gap-1.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px]">
            <span className="font-medium text-foreground">
              Nivel <AnimatedCounter value={info.level} /> · {info.title}
            </span>
            <span className="font-mono text-[11.5px] tabular-nums text-muted-foreground">
              <AnimatedCounter value={info.xp} />
              {" "}XP
            </span>
          </div>

          <button
            type="button"
            onClick={() => setRewardsOpen((open) => !open)}
            aria-expanded={rewardsOpen}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]"
          >
            {isDetailed ? "Logros y recompensas" : "Logros"}
            <ChevronDown
              className={cn(
                "h-3 w-3 transition-transform",
                rewardsOpen && "rotate-180",
              )}
            />
          </button>
        </div>

        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(info.progress * 100)}
          aria-label={levelLabel}
          aria-valuetext={levelRemaining}
          className="h-2 w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.1]"
        >
          <div
            className="h-full rounded-full bg-primary"
            style={{
              width: `${progressPct}%`,
              transition: animate ? `width ${motionDuration}s ease-out` : "none",
            }}
          />
        </div>

        <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[11.5px] text-muted-foreground">
          <span>{levelRemaining}</span>
          <span>
            {studyDays >= WEEKLY_STUDY_GOAL
              ? "Meta semanal cumplida"
              : `${studyDays} de ${WEEKLY_STUDY_GOAL} días de estudio esta semana`}
          </span>
        </div>

        {rewardsOpen ? (
          <div className="mt-2">
            <RewardShelf level={info.level} progress={state} studyDays={studyDays} expanded />
          </div>
        ) : null}
      </motion.section>
    );
  }

  if (!current || !info) {
    return (
      <motion.section
        variants={variants}
        aria-busy="true"
        className="app-glass-strong relative max-w-xl overflow-hidden rounded-[26px] border border-white/45 px-4 py-3 shadow-[0_22px_60px_-42px_rgba(15,23,42,0.55)] dark:border-white/10"
      >
        <div className="flex animate-pulse items-center gap-4">
          <div className="h-10 w-10 shrink-0 rounded-2xl bg-black/[0.06] dark:bg-white/[0.08]" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className="h-2.5 w-36 rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
            <div className="h-4 w-52 max-w-full rounded-full bg-black/[0.08] dark:bg-white/[0.1]" />
            <div className="h-1.5 w-full rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
          </div>
        </div>
      </motion.section>
    );
  }

  return (
    <motion.section
      variants={variants}
      aria-label={`Nivel ${info.level}, ${info.title}, ${info.xp} EXP`}
      className="app-glass-strong relative max-w-xl overflow-hidden rounded-[26px] border border-white/45 px-4 py-3 shadow-[0_22px_60px_-42px_rgba(15,23,42,0.55)] dark:border-white/10"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-[#0066FF]/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-20 left-1/3 h-36 w-36 rounded-full bg-[#c084fc]/15 blur-3xl"
      />

      <div className="relative flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 flex-col items-center justify-center rounded-2xl bg-gradient-to-br from-[#0066FF] via-[#6a7bff] to-[#c084fc] text-white shadow-[0_10px_24px_-12px_rgba(0,102,255,0.8)]">
          <span className="text-[7.5px] font-semibold uppercase tracking-[0.14em] opacity-75">
            Nivel
          </span>
          <span className="text-[17px] font-bold leading-none">
            <AnimatedCounter value={info.level} />
          </span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <p className="flex items-center gap-1.5 text-[9.5px] font-semibold uppercase tracking-[0.16em] text-slate-500 dark:text-white/40">
              <Sparkles className="h-3 w-3 text-[#0066FF] dark:text-[#8ab9ff]" />
              Nivel y experiencia
            </p>
            <p className="text-[10.5px] font-semibold tabular-nums text-slate-500 dark:text-white/40">
              <AnimatedCounter value={info.xp} /> EXP
            </p>
          </div>

          <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
            <p className="text-[14px] font-semibold tracking-[-0.025em] text-slate-800 dark:text-white/90">
              {info.title}
            </p>
            <span className="text-[10px] font-medium text-slate-400 dark:text-white/30">
              Nivel <AnimatedCounter value={info.level} />
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(info.progress * 100)}
            aria-label={levelLabel}
            aria-valuetext={levelRemaining}
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/10"
          >
            <motion.div
              initial={false}
              animate={{ width: `${Math.round(info.progress * 100)}%` }}
              transition={{ duration: animate ? motionDuration : 0, ease: "easeOut" }}
              className="h-full rounded-full bg-gradient-to-r from-[#0066FF] to-[#c084fc]"
            />
          </div>
          <p className="mt-1 text-[11.5px] text-muted-foreground">{levelRemaining}</p>
        </div>
      </div>

      <RewardShelf level={info.level} progress={current.state} studyDays={current.studyDays} />
    </motion.section>
  );
}
