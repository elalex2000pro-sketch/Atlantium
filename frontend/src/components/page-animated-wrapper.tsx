"use client";

import type { CSSProperties } from "react";
import { motion, type Variants } from "framer-motion";
import type { ReactNode } from "react";

import {
  animationDuration,
  motionAllowed,
} from "@/lib/interface-preferences";

import { entranceFor } from "@/lib/page-entrances";
import { usePreferences } from "@/components/preferences-provider";

/** Separación entre la entrada de cada bloque de una vista. */
export const PAGE_STAGGER_CHILDREN = 0.1;

/** Contenedor común: la vista entra en cascada y sale antes de la siguiente. */
export const pageStagger: Variants = {
  hidden: {},
  visible: {
    transition: {
      staggerChildren: PAGE_STAGGER_CHILDREN,
      delayChildren: 0.08,
      ease: "easeOut",
    },
  },
  exit: {
    opacity: 0,
    y: -12,
    transition: { duration: 0.18, ease: "easeOut" },
  },
};

/** Bloque individual de una vista. Se hereda desde `PageAnimatedWrapper`. */
export const pageItem: Variants = {
  hidden: { opacity: 0, y: 16 },
  visible: {
    opacity: 1,
    y: 0,
    transition: { duration: 0.32, ease: "easeOut" },
  },
  exit: {
    opacity: 0,
    y: -8,
    transition: { duration: 0.16, ease: "easeOut" },
  },
};

// Framer Motion conserva la cascada de los paneles. La entrada de ruta se
// ejecuta en CSS para que no quede una transformación en el contenedor.
export function PageAnimatedWrapper({
  children,
  className,
  dataPageTransition,
}: {
  children: ReactNode;
  className?: string;
  dataPageTransition?: string;
}) {
  const {
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    performanceProfile,
    animationSpeed,
    navigationMotion,
  } = usePreferences();
  const reduced = !motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
    performanceProfile,
  );
  const entry = entranceFor(dataPageTransition ?? "");
  const style = entry && !reduced ? {
    "--entry-from": entry.from,
    "--entry-origin": entry.origin,
    "--entry-duration": `${animationDuration(entry.ms, animationSpeed)}ms`,
  } as CSSProperties : undefined;

  return (
    <motion.div
      style={style}
      data-entry={style ? "enabled" : undefined}
      initial={reduced ? false : "hidden"}
      animate="visible"
      exit="exit"
      className={className}
      data-page-transition={dataPageTransition}
      data-animation-level={reduced ? "reduced" : animationLevel}
    >
      {children}
    </motion.div>
  );
}
