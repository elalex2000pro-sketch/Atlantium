"use client";

import type { ReactNode } from "react";
import { LayoutGroup, motion } from "framer-motion";

import type { AnimationLevel } from "@/components/preferences-provider";
import {
  APPLE_EASE,
  animationDuration,
  motionSpring,
} from "@/lib/interface-preferences";

export function MobileNavLayoutGroup({ children }: { children: ReactNode }) {
  return <LayoutGroup id="mobile-nav">{children}</LayoutGroup>;
}

/**
 * Cápsula activa de la barra inferior. Vive en su propio módulo para que
 * `framer-motion` no forme parte del JavaScript del primer pintado: la barra
 * dibuja una cápsula estática y este componente toma el relevo al hidratar.
 */
export function MobileNavIndicator({
  forceReduced = false,
  animationLevel = "standard",
  animationSpeed = 100,
}: {
  forceReduced?: boolean;
  animationLevel?: AnimationLevel;
  animationSpeed?: number;
}) {
  const transition = forceReduced
    ? { duration: 0 }
    : animationLevel === "ultra"
      ? motionSpring(400, 28, animationSpeed)
      : { duration: animationDuration(0.2, animationSpeed), ease: APPLE_EASE };

  return (
    <motion.div
      layoutId="activeNavIndicator"
      aria-hidden="true"
      className="gpu-layer absolute inset-0 rounded-full bg-primary/[0.14] ring-1 ring-inset ring-primary/[0.18] dark:bg-white/[0.14] dark:ring-white/[0.16]"
      transition={transition}
    />
  );
}
