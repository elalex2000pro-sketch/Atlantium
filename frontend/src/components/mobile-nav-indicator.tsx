"use client";

import { motion } from "framer-motion";

import type { AnimationLevel } from "@/components/preferences-provider";
import {
  APPLE_EASE,
  animationDuration,
  motionSpring,
} from "@/lib/interface-preferences";

/**
 * Círculo activo de la barra inferior. Vive en su propio módulo para que
 * `framer-motion` no forme parte del JavaScript del primer pintado: la barra
 * dibuja un círculo estático y este componente toma el relevo al hidratar.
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
      className="gpu-layer absolute inset-0 rounded-full selection-indicator"
      transition={transition}
    />
  );
}
