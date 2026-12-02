"use client";

import type { MouseEventHandler, ReactNode } from "react";
import { forwardRef, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { motion, useAnimationControls, useReducedMotion } from "framer-motion";
import { CookieCosmetics } from "@/components/cookie-cosmetics";
import { animationDuration } from "@/lib/interface-preferences";
import { cn } from "@/lib/utils";

type CookieButtonProps = {
  onClick: MouseEventHandler<HTMLButtonElement>;
  reduceMotion: boolean;
  animationSpeed?: number;
  onIntent?: () => void;
  className?: string;
  decoration?: ReactNode;
  outfit?: readonly string[];
};

export type CookieExpression = "neutral" | "happy" | "thinking" | "surprised" | "sleeping";

export const COOKIE_FLOATING_ORB_SIZE = 48;

const restingPosition = { scale: 1, y: 0 };
const sway = { scale: [1, 1.055, 1], y: [0, -2.5, 0] };

function subscribeForeground(change: () => void) {
  document.addEventListener("visibilitychange", change);
  window.addEventListener("focus", change);
  window.addEventListener("blur", change);
  return () => {
    document.removeEventListener("visibilitychange", change);
    window.removeEventListener("focus", change);
    window.removeEventListener("blur", change);
  };
}

function isForeground() {
  return !document.hidden && document.hasFocus();
}

function CookieFace({ expression, blink, animateBlink, animationSpeed }: {
  expression: CookieExpression;
  blink: boolean;
  animateBlink: boolean;
  animationSpeed: number;
}) {
  const closed = expression === "sleeping" || expression === "happy";
  const thinking = expression === "thinking";
  const surprised = expression === "surprised";
  return (
    <svg viewBox="0 0 40 40" className="absolute inset-0 h-full w-full" fill="none" aria-hidden="true">
      <g transform="translate(0 18)">
        <motion.g initial={false} animate={{ scaleY: blink ? 0.12 : 1 }} transition={{ duration: animateBlink ? animationDuration(0.09, animationSpeed) : 0 }}>
          {[14, 26].map((x) => closed ? (
            <path key={x} d={expression === "happy" ? `M${x - 3} 1 q3 -5 6 0` : `M${x - 3} 0 q3 4 6 0`}
              stroke="#f0faff" strokeWidth="2.1" strokeLinecap="round" />
          ) : (
            <g key={x}>
              <ellipse cx={x} cy="0" rx={surprised ? 3.3 : 2.65} ry={surprised ? 3.75 : 3.35} fill="#f1faff" />
              <ellipse cx={x + (thinking ? 0.85 : 0.15)} cy={thinking ? -1.05 : 0.35} rx="1.45" ry="1.8" fill="#173985" />
              <circle cx={x + (thinking ? 1.25 : 0.55)} cy={thinking ? -1.7 : -0.42} r="0.55" fill="white" />
            </g>
          ))}
        </motion.g>
      </g>
      {surprised ? <ellipse cx="20" cy="26.5" rx="1.95" ry="2.4" fill="#eefaff" /> :
        expression === "happy" ? <path d="M16.5 25.5h7a.65.65 0 0 1 .55.95c-1.9 4.2-6.2 4.2-8.1 0a.65.65 0 0 1 .55-.95Z" fill="#eefaff" /> :
          <path d={thinking ? "M18.4 26.4q1.6-.8 3.25-.5" : "M16.9 25.3q3.1 3.1 6.2 0"}
            stroke="#e3f8ff" strokeWidth="1.65" strokeLinecap="round" />}
    </svg>
  );
}

export function CookieOrb({
  reduceMotion,
  animationSpeed = 100,
  decoration,
  outfit,
  expression = "neutral",
  idle = true,
  greet = false,
  reaction = 0,
  size = "header",
}: Pick<CookieButtonProps, "reduceMotion" | "animationSpeed" | "decoration" | "outfit"> & { expression?: CookieExpression; idle?: boolean; greet?: boolean; reaction?: number; size?: "header" | "floating" | "compact" }) {
  const systemReducedMotion = useReducedMotion();
  const foreground = useSyncExternalStore(subscribeForeground, isForeground, () => false);
  const motionEnabled = !reduceMotion && !systemReducedMotion && foreground && expression !== "sleeping";
  const canSway = motionEnabled && idle;
  const canBlink = motionEnabled && (idle || greet);
  const controls = useAnimationControls();
  const playing = useRef<symbol | null>(null);
  const previousCue = useRef({ expression, reaction });
  const [blinking, setBlinking] = useState(false);

  useEffect(() => {
    const previous = previousCue.current;
    const expressionChanged = previous.expression !== expression && expression !== "neutral";
    previousCue.current = { expression, reaction };
    if (!canSway) {
      playing.current = null;
      controls.stop();
      controls.set(restingPosition);
      return;
    }
    if (playing.current || !(expressionChanged || previous.reaction !== reaction)) return;
    const cue = Symbol();
    playing.current = cue;
    void controls.start(sway, { duration: animationDuration(0.3, animationSpeed), ease: "easeInOut" }).then(() => {
      if (playing.current === cue) playing.current = null;
    });
  }, [animationSpeed, canSway, controls, expression, reaction]);

  useEffect(() => () => {
    playing.current = null;
    controls.stop();
  }, [controls]);

  useEffect(() => {
    if (!canBlink) return;
    let timer: ReturnType<typeof setTimeout>;
    const next = (delay = 3000 + Math.random() * 3000) => {
      timer = setTimeout(() => {
        setBlinking(true);
        timer = setTimeout(() => {
          setBlinking(false);
          if (!greet) next();
        }, animationDuration(155, animationSpeed));
      }, delay);
    };
    next(greet ? animationDuration(650, animationSpeed) : undefined);
    return () => {
      clearTimeout(timer);
      setBlinking(false);
    };
  }, [animationSpeed, canBlink, greet]);

  return (
    <motion.span
      aria-hidden="true"
      data-cookie-orb
      data-cookie-expression={expression}
      data-cookie-blinking={blinking && canBlink}
      initial={restingPosition}
      animate={controls}
      className={cn(
        "pointer-events-none relative block shrink-0 rounded-full border border-sky-200/55 shadow-[inset_0_-3px_6px_rgba(146,230,255,0.4),0_6px_16px_-4px_rgba(36,120,237,0.42)]",
        size === "floating" ? "h-[48px] w-[48px]" : size === "compact" ? "h-[22px] w-[22px]" : "h-11 w-11",
      )}
      style={{ background: "radial-gradient(ellipse at 29% 21%, #d7f0ff 0%, #91b4ff80 11%, transparent 32%), radial-gradient(ellipse at 51% 5%, #243ba5 8%, #3d52e5 49%, #3280ef 71%, #72daff 100%)" }}
    >
      <CookieFace expression={expression} blink={blinking && canBlink} animateBlink={canBlink} animationSpeed={animationSpeed} />
      {outfit?.length ? <CookieCosmetics outfit={outfit} /> : null}
      {decoration}
    </motion.span>
  );
}

export const CookieButton = forwardRef<HTMLButtonElement, CookieButtonProps & { active?: boolean; celebrating?: boolean; ambientMotion?: boolean; variant?: "floating" | "header-pill" }>(function CookieButton({
  onClick, onIntent, reduceMotion, animationSpeed, className, decoration, outfit, active = true,
  celebrating = false, ambientMotion = true, variant = "floating",
}, ref) {
  const [expression, setExpression] = useState<CookieExpression>("neutral");
  const [reaction, setReaction] = useState(0);
  useEffect(() => {
    if (!active || expression !== "neutral") return;
    const timer = setTimeout(() => setExpression("sleeping"), 60_000);
    return () => clearTimeout(timer);
  }, [active, expression]);
  useEffect(() => {
    if (expression !== "surprised") return;
    const timer = setTimeout(() => setExpression("neutral"), 450);
    return () => clearTimeout(timer);
  }, [expression]);

  const react = () => {
    setExpression((current) => current === "sleeping" ? "surprised" : current);
    if (active) setReaction((current) => current + 1);
  };
  const isHeaderPill = variant === "header-pill";
  return (
    <button
      ref={ref}
      type="button"
      aria-label="Abrir Cookie, tu asistente de IA"
      aria-haspopup="dialog"
      title="Abrir Cookie, tu asistente de IA"
      onClick={onClick}
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse" || event.pointerType === "pen") onIntent?.();
        react();
      }}
      onFocus={() => {
        onIntent?.();
        react();
      }}
      className={cn(
        isHeaderPill
          ? "flex h-8 shrink-0 touch-manipulation items-center gap-1.5 rounded-full border border-black/[0.08] bg-black/[0.03] pl-1 pr-2.5 max-[439px]:justify-center max-[439px]:px-1 text-[12px] font-medium text-foreground transition-colors hover:bg-black/[0.06] active:scale-[0.98] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:border-white/[0.1] dark:bg-white/[0.05] dark:hover:bg-white/[0.09]"
          : "flex shrink-0 items-center justify-center rounded-full text-sm text-muted-foreground transition-transform active:scale-[0.97] hover:bg-black/[0.03] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/[0.05]",
        className,
      )}
    >
      <CookieOrb
        reduceMotion={reduceMotion || !ambientMotion}
        animationSpeed={animationSpeed}
        decoration={decoration}
        outfit={outfit}
        expression={celebrating && !reduceMotion ? "happy" : expression}
        idle={active}
        reaction={reaction}
        size={isHeaderPill ? "compact" : "floating"}
      />
      {isHeaderPill ? <span className="hidden min-[440px]:inline leading-none">Cookie</span> : null}
    </button>
  );
});
