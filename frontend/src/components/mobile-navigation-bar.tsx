"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { usePreferences } from "@/components/preferences-provider";
import { motionAllowed } from "@/lib/interface-preferences";
import { PRIMARY_NAV_ITEMS, isActive } from "@/lib/navigation";
import { cn } from "@/lib/utils";

// El indicador con Framer Motion se descarga después del primer paint. Hasta
// entonces la barra muestra un círculo estático con las mismas medidas.
const MobileNavIndicator = dynamic(
  () =>
    import("@/components/mobile-nav-indicator").then((module) => ({
      default: module.MobileNavIndicator,
    })),
  { ssr: false },
);

const STATIC_INDICATOR =
  "gpu-layer absolute inset-0 rounded-full selection-indicator";

/**
 * Barra de navegación inferior móvil.
 *
 * Es una píldora flotante (16 px de margen, 68 px de alto) separada del borde
 * inferior por la safe area del dispositivo. El fondo activo es un círculo
 * único de 44 px con `layoutId`, de modo que Framer Motion lo desliza entre
 * los iconos en lugar de encender y apagar fondos independientes.
 */
export function MobileNavigationBar() {
  const pathname = usePathname() ?? "/";
  const {
    animationLevel,
    animationSpeed,
    effectivePerformanceProfile,
    performanceProfile,
    navigationMotion,
    systemReducedMotion,
  } = usePreferences();
  const [animationsReady, setAnimationsReady] = useState(false);
  const allowNavMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
    performanceProfile,
  );

  useEffect(() => {
    setAnimationsReady(true);
  }, []);

  return (
    <nav
      aria-label="Navegación principal"
      className="fixed left-4 right-4 z-40 mx-auto max-w-md md:hidden"
      style={{ bottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
    >
      <div
        data-mobile-nav
        className="gpu-layer flex items-center gap-0.5 rounded-[24px] border border-white/[0.09] bg-surface-inverse/95 p-1 shadow-[0_14px_34px_-14px_rgba(0,0,0,0.55)] backdrop-blur-2xl"
      >
        {PRIMARY_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
          const active = isActive(pathname, href);
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? "page" : undefined}
              className="group relative flex h-12 min-w-11 flex-1 touch-manipulation select-none flex-col items-center justify-center gap-0.5 rounded-[18px] px-0.5 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-white/55"
            >
              <span className="relative flex h-8 w-10 items-center justify-center">
                {active ? (
                  animationsReady ? (
                    <MobileNavIndicator
                      forceReduced={!allowNavMotion}
                      animationLevel={animationLevel}
                      animationSpeed={animationSpeed}
                    />
                  ) : (
                    <span aria-hidden="true" className={STATIC_INDICATOR} />
                  )
                ) : null}
                <Icon
                  className={cn(
                    "relative z-10 h-[19px] w-[19px] transition-colors duration-150",
                    active
                      ? "text-text-on-selection"
                      : "text-white/55 group-hover:text-white/90",
                  )}
                  strokeWidth={active ? 2 : 1.7}
                />
              </span>
              <span
                className={cn(
                  "relative z-10 w-full truncate text-center text-[10px] leading-none",
                  active
                    ? "font-medium text-white"
                    : "font-normal text-white/50",
                )}
              >
                {label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
