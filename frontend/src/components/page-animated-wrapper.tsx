"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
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
  const root = useRef<HTMLDivElement>(null);
  const duration = entry ? animationDuration(entry.ms, animationSpeed) : 0;

  // Next puede conservar el template al abrir un detalle desde la lista.
  const [finished, setFinished] = useState(false);
  useLayoutEffect(() => setFinished(false), [dataPageTransition]);

  // El primer bloque marca el inicio incluso si la vista se carga bajo demanda.
  // Al terminar, filtrar, editar o añadir filas no repite la entrada de la ruta.
  useLayoutEffect(() => {
    const node = root.current;
    if (!node || reduced || !duration) return;
    let timer: number | undefined;
    // Si la respuesta tarda más que la cabecera, reservar una secuencia
    // completa para las filas que sustituyen al indicador de carga.
    const pending = new MutationObserver(scheduleEnd);
    function scheduleEnd() {
      if (node?.querySelector("[data-entry-pending]")) {
        pending.observe(node, { childList: true, subtree: true });
        return;
      }
      pending.disconnect();
      timer = window.setTimeout(() => setFinished(true), duration * 5);
    }
    function start(event: AnimationEvent) {
      if (event.animationName !== "route-entry" || timer !== undefined) return;
      scheduleEnd();
    }
    node.addEventListener("animationstart", start);
    return () => {
      pending.disconnect();
      node.removeEventListener("animationstart", start);
      window.clearTimeout(timer);
    };
  }, [dataPageTransition, duration, reduced]);

  const style = entry && !reduced ? {
    "--entry-from": entry.from,
    "--entry-origin": entry.origin,
    "--entry-duration": `${duration}ms`,
  } as CSSProperties : undefined;

  return (
    <motion.div
      ref={root}
      style={style}
      data-entry={style && !finished ? "enabled" : undefined}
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
