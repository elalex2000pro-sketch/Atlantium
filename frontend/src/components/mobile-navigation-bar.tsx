"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useEffect,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { LogOut, MoreHorizontal, X } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { motionAllowed } from "@/lib/interface-preferences";
import {
  MOBILE_MORE_ITEMS,
  PRIMARY_NAV_ITEMS,
  isActive,
  isMoreNavActive,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";

// El indicador y su LayoutGroup con Framer Motion se descargan después del
// primer paint para mantener ligero el arranque inicial.
const MobileNavIndicator = dynamic(
  () =>
    import("@/components/mobile-nav-indicator").then((module) => ({
      default: module.MobileNavIndicator,
    })),
  { ssr: false },
);

const STATIC_INDICATOR =
  "gpu-layer absolute inset-0 rounded-full bg-primary/[0.14] ring-1 ring-inset ring-primary/[0.18] dark:bg-white/[0.14] dark:ring-white/[0.16]";

function PassthroughGroup({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/**
 * Barra de navegación inferior móvil estilo Apple Liquid Glass.
 *
 * Muestra cuatro accesos directos y un quinto botón «Más» que despliega la
 * hoja con el resto de secciones y el cierre de sesión seguro.
 */
export function MobileNavigationBar({
  logout,
  name,
  email,
}: {
  logout?: () => void;
  name?: string;
  email?: string;
}) {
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
  const [LayoutGroupComp, setLayoutGroupComp] = useState<ComponentType<{
    children: ReactNode;
  }> | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const allowNavMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
    performanceProfile,
  );

  useEffect(() => {
    let active = true;
    void import("@/components/mobile-nav-indicator").then((module) => {
      if (!active) return;
      setLayoutGroupComp(() => module.MobileNavLayoutGroup);
      setAnimationsReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setMoreOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [moreOpen]);

  const moreRouteActive = isMoreNavActive(pathname);
  const moreHighlighted = moreOpen || moreRouteActive;
  const Group = LayoutGroupComp ?? PassthroughGroup;
  const initials = (name?.trim() || email?.split("@")[0] || "A")
    .slice(0, 2)
    .toUpperCase();

  return (
    <>
      {moreOpen ? (
        <div
          aria-hidden="true"
          onClick={() => setMoreOpen(false)}
          className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[2px] md:hidden"
        />
      ) : null}

      {moreOpen ? (
        <div
          id="mobile-more-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Más secciones"
          style={{ bottom: "calc(var(--mobile-nav-offset) + 0.5rem)" }}
          className="fixed left-4 right-4 z-50 mx-auto max-h-[calc(100dvh-var(--mobile-nav-offset)-4.5rem)] max-w-md overflow-y-auto rounded-[24px] border border-black/[0.08] bg-white/94 p-3 text-foreground shadow-[0_20px_48px_-16px_rgba(15,23,42,0.28)] backdrop-blur-2xl dark:border-white/[0.11] dark:bg-[#1c1c1e]/95 dark:text-white dark:shadow-[0_22px_52px_-16px_rgba(0,0,0,0.72)] md:hidden"
        >
          <div className="mb-2 flex items-center justify-between gap-2 px-1">
            <span className="text-[13px] font-semibold tracking-[-0.015em]">
              Más secciones
            </span>
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
              aria-label="Cerrar menú"
              className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.08]"
            >
              <X className="h-4 w-4" strokeWidth={1.8} />
            </button>
          </div>

          {name || email ? (
            <div className="mb-2.5 flex items-center gap-2.5 rounded-2xl border border-black/[0.06] bg-black/[0.025] px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.04]">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary dark:bg-white/[0.12] dark:text-white">
                {initials}
              </span>
              <span className="min-w-0 flex-1">
                {name ? (
                  <span className="block truncate text-[12.5px] font-medium leading-tight">
                    {name}
                  </span>
                ) : null}
                {email ? (
                  <span className="block truncate text-[11px] leading-tight text-muted-foreground">
                    {email}
                  </span>
                ) : null}
              </span>
            </div>
          ) : null}

          <nav aria-label="Otras secciones" className="grid grid-cols-2 gap-1.5">
            {MOBILE_MORE_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = isActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-2xl border px-3 py-2 text-[12.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "border-primary/25 bg-primary/[0.1] text-primary dark:border-white/[0.18] dark:bg-white/[0.12] dark:text-white"
                      : "border-transparent bg-black/[0.03] text-foreground/85 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.08]",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span className="truncate">{label}</span>
                </Link>
              );
            })}
          </nav>

          {logout ? (
            <div className="mt-3 border-t border-black/[0.07] pt-2.5 dark:border-white/[0.08]">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  logout();
                }}
                className="flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl px-3 py-2 text-[13px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-rose-400"
              >
                <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.8} />
                Cerrar sesión
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <nav
        aria-label="Navegación principal"
        className="fixed left-4 right-4 z-40 mx-auto max-w-md md:hidden"
        style={{ bottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
      >
        <Group>
          <div
            data-mobile-nav
            className="gpu-layer flex items-center gap-0.5 rounded-[24px] border border-black/[0.08] bg-white/85 p-1 shadow-[0_14px_34px_-14px_rgba(15,23,42,0.18)] backdrop-blur-2xl dark:border-white/[0.11] dark:bg-[#1c1c1e]/90 dark:shadow-[0_14px_34px_-14px_rgba(0,0,0,0.58)]"
          >
            {PRIMARY_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = !moreOpen && isActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                  className="group relative flex h-12 min-w-11 flex-1 touch-manipulation select-none flex-col items-center justify-center gap-0.5 rounded-[18px] px-0.5 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring"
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
                          ? "text-primary dark:text-white"
                          : "text-foreground/60 group-hover:text-foreground dark:text-white/55 dark:group-hover:text-white/90",
                      )}
                      strokeWidth={active ? 2 : 1.7}
                    />
                  </span>
                  <span
                    className={cn(
                      "relative z-10 w-full truncate text-center text-[10px] leading-none",
                      active
                        ? "font-semibold text-primary dark:text-white"
                        : "font-medium text-foreground/65 dark:text-white/55",
                    )}
                  >
                    {label}
                  </span>
                </Link>
              );
            })}

            <button
              type="button"
              onClick={() => setMoreOpen((current) => !current)}
              aria-expanded={moreOpen}
              aria-controls="mobile-more-sheet"
              aria-label="Más secciones"
              className="group relative flex h-12 min-w-11 flex-1 touch-manipulation select-none flex-col items-center justify-center gap-0.5 rounded-[18px] px-0.5 outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="relative flex h-8 w-10 items-center justify-center">
                {moreHighlighted ? (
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
                <MoreHorizontal
                  className={cn(
                    "relative z-10 h-[19px] w-[19px] transition-colors duration-150",
                    moreHighlighted
                      ? "text-primary dark:text-white"
                      : "text-foreground/60 group-hover:text-foreground dark:text-white/55 dark:group-hover:text-white/90",
                  )}
                  strokeWidth={moreHighlighted ? 2 : 1.7}
                />
              </span>
              <span
                className={cn(
                  "relative z-10 w-full truncate text-center text-[10px] leading-none",
                  moreHighlighted
                    ? "font-semibold text-primary dark:text-white"
                    : "font-medium text-foreground/65 dark:text-white/55",
                )}
              >
                Más
              </span>
            </button>
          </div>
        </Group>
      </nav>
    </>
  );
}
