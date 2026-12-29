"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { LogOut, MoreHorizontal, X } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { motionAllowed } from "@/lib/interface-preferences";
import { lockBodyScroll } from "@/lib/scroll-lock";
import {
  ADMIN_ITEM,
  MOBILE_MORE_ITEMS,
  PRIMARY_NAV_ITEMS,
  isActive,
  isMoreNavActive,
} from "@/lib/navigation";
import { cn, getAvatarInitials } from "@/lib/utils";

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
  isAdmin = false,
}: {
  logout?: () => void;
  name?: string;
  email?: string;
  isAdmin?: boolean;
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
  const menu = useRef<HTMLDialogElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);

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
    const sheet = menu.current;
    if (!moreOpen || !sheet) return;
    const desktop = window.matchMedia("(min-width: 768px)");
    if (desktop.matches) {
      setMoreOpen(false);
      return;
    }

    const trigger = moreButton.current;
    const closeOnDesktop = () => { if (desktop.matches) setMoreOpen(false); };
    desktop.addEventListener("change", closeOnDesktop);
    const unlock = lockBodyScroll();
    sheet.showModal();
    return () => {
      desktop.removeEventListener("change", closeOnDesktop);
      sheet.close();
      unlock();
      if (!desktop.matches) trigger?.focus({ preventScroll: true });
    };
  }, [moreOpen]);

  function cycleMenuFocus(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab") return;
    const controls = event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[href]");
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.target === (event.shiftKey ? first : last)) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  }

  const moreRouteActive = isMoreNavActive(pathname, isAdmin);
  const moreItems = isAdmin ? [...MOBILE_MORE_ITEMS, ADMIN_ITEM] : MOBILE_MORE_ITEMS;
  const moreHighlighted = moreOpen || moreRouteActive;
  const Group = LayoutGroupComp ?? PassthroughGroup;
  const initials = getAvatarInitials(name?.trim() || email?.split("@")[0] || "A", "A");

  return (
    <>
      {moreOpen ? (
        <dialog
          ref={menu}
          id="mobile-more-sheet"
          aria-label="Más secciones"
          onKeyDown={cycleMenuFocus}
          onCancel={(event) => {
            event.preventDefault();
            setMoreOpen(false);
          }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right ||
                event.clientY < rect.top || event.clientY > rect.bottom) setMoreOpen(false);
          }}
          style={{ bottom: "calc(var(--mobile-nav-offset) + 0.5rem)" }}
          className="fixed inset-x-0 top-auto mx-auto my-0 max-h-[calc(100dvh-var(--mobile-nav-offset)-1.5rem-env(safe-area-inset-top,0px))] w-[calc(100%-1.5rem)] max-w-md overflow-y-auto overscroll-contain rounded-[24px] border border-black/[0.08] bg-white/[0.98] p-3 text-foreground shadow-[0_20px_48px_-16px_rgba(15,23,42,0.28)] backdrop-blur-2xl backdrop:bg-black/30 dark:border-white/[0.11] dark:bg-[#1c1c1e]/[0.98] dark:text-white dark:shadow-[0_22px_52px_-16px_rgba(0,0,0,0.72)] md:hidden"
        >
          <div className="mb-1 flex items-center justify-between gap-2 pl-1">
            <span className="text-[13px] font-semibold tracking-[-0.015em]">
              Más secciones
            </span>
            <button
              type="button"
              onClick={() => setMoreOpen(false)}
              aria-label="Cerrar menú"
              className="flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/[0.08]"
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
            {moreItems.map(({ href, label, icon: Icon }) => {
              const active = isActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  prefetch={false}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                  className={cn(
                    "flex min-h-11 min-w-0 items-center gap-2 rounded-2xl border px-2.5 py-2 text-[12.5px] font-medium leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    active
                      ? "border-primary/25 bg-primary/[0.1] text-primary dark:border-white/[0.18] dark:bg-white/[0.12] dark:text-white"
                      : "border-transparent bg-black/[0.03] text-foreground/85 hover:bg-black/[0.06] dark:bg-white/[0.04] dark:text-white/80 dark:hover:bg-white/[0.08]",
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                  <span className="min-w-0 break-words">{label}</span>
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
        </dialog>
      ) : null}

      <nav
        aria-label="Navegación principal"
        className="fixed inset-x-2 z-40 mx-auto max-w-md min-[375px]:inset-x-4 md:hidden"
        style={{ bottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))" }}
      >
        <Group>
          <div
            data-mobile-nav
            className="gpu-layer grid grid-cols-[1fr_minmax(66px,1fr)_minmax(66px,1fr)_1fr_1fr] items-center gap-0.5 rounded-[24px] border border-black/[0.08] bg-white/[0.97] p-1 shadow-[0_14px_34px_-14px_rgba(15,23,42,0.18)] backdrop-blur-2xl dark:border-white/[0.11] dark:bg-[#1c1c1e]/[0.97] dark:shadow-[0_14px_34px_-14px_rgba(0,0,0,0.58)]"
          >
            {PRIMARY_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const active = !moreOpen && isActive(pathname, href);
              return (
                <Link
                  key={href}
                  href={href}
                  prefetch={false}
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
              ref={moreButton}
              type="button"
              onClick={() => setMoreOpen((current) => !current)}
              aria-haspopup="dialog"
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
