"use client";

import { useMemo } from "react";
import { motion, type Variants } from "framer-motion";
import type { ReactNode } from "react";

import {
  APPLE_EASE,
  animationDuration,
  motionAllowed,
  motionSpring,
} from "@/lib/interface-preferences";

import {
  usePreferences,
} from "@/components/preferences-provider";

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

const INSTANT_VARIANTS: Variants = {
  hidden: { opacity: 1, y: 0, scale: 1 },
  visible: { opacity: 1, y: 0, scale: 1, transition: { duration: 0 } },
  exit: { opacity: 1, y: 0, scale: 1, transition: { duration: 0 } },
};

/**
 * Entrada del contenedor de ruta sin `filter`. Un desenfoque en este wrapper
 * cubre toda la página y, al combinarse con las transformaciones de hover de
 * las tarjetas, el navegador rasteriza el texto a baja resolución. El
 * desplazamiento y la opacidad bastan para que la transición sea continua.
 */
export const pageShell: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.22, ease: APPLE_EASE } },
  exit: { opacity: 0, y: -6, transition: { duration: 0.14, ease: "easeOut" } },
};

/**
 * Envoltorio de entrada de todas las vistas.
 *
 * La navegación no espera a que la vista anterior termine de salir: el wrapper
 * se remonta con la nueva ruta y los bloques marcados con `variants={pageItem}`
 * aparecen uno a uno con `staggerChildren: 0.1`. Así un chunk lento o un
 * `Suspense` no puede dejar la navegación bloqueada.
 */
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
  const shellVariants = useMemo<Variants>(() => {
    if (reduced) return INSTANT_VARIANTS;
    if (animationLevel === "ultra") {
      const spring = motionSpring(340, 28, animationSpeed);
      return {
        hidden: { opacity: 0, y: 12, scale: 0.992 },
        visible: {
          opacity: 1,
          y: 0,
          scale: 1,
          transition: {
            y: spring,
            scale: spring,
            opacity: { duration: animationDuration(0.24, animationSpeed), ease: APPLE_EASE },
          },
        },
        exit: {
          opacity: 0,
          y: -8,
          transition: { duration: animationDuration(0.16, animationSpeed), ease: "easeOut" },
        },
      };
    }
    return {
      hidden: { opacity: 0, y: 6 },
      visible: {
        opacity: 1,
        y: 0,
        transition: { duration: animationDuration(0.2, animationSpeed), ease: APPLE_EASE },
      },
      exit: {
        opacity: 0,
        y: -4,
        transition: { duration: animationDuration(0.14, animationSpeed), ease: "easeOut" },
      },
    };
  }, [animationLevel, animationSpeed, reduced]);

  return (
    <motion.div
      variants={shellVariants}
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
