"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { Loader2, LogOut } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { ContextPanel } from "@/components/context-panel";
import { ErrorBoundary } from "@/components/error-boundary";
import { GamificationThemeSync } from "@/components/gamification-theme-sync";
import { GamificationToast } from "@/components/gamification-toast";
import { BugReportButton } from "@/components/bug-report-button";
import { Logo } from "@/components/logo";
import { MobileNavigationBar } from "@/components/mobile-navigation-bar";
import { NotificationBell, NotificationCenter } from "@/components/notification-center";
import { OfflineStatus } from "@/components/offline-status";
import { PageTransition } from "@/components/page-transition";
import { usePreferences } from "@/components/preferences-provider";
import { SystemNotifications } from "@/components/system-notifications";
import { OverdueTaskPrompt } from "@/components/overdue-task-prompt";
import { ThemeCycleButton } from "@/components/theme-toggle";
import { Sidebar } from "@/components/navigation/sidebar";
import { Button } from "@/components/ui/button";
import {
  SECONDARY_NAV_ITEMS,
  isActive,
} from "@/lib/navigation";
import { useSidebarPreferences } from "@/lib/layout-preferences";
import { APPEARANCE_DEFAULTS } from "@/lib/interface-preferences";
import { hasCompletedOnboarding, markOnboardingCompleted } from "@/lib/onboarding";
import { cn } from "@/lib/utils";

// El instalador no participa en el primer pintado: se carga como chunk aparte
// y aparece cuando está listo.
const InstallAppButton = lazy(() =>
  import("@/components/install-app-button").then((module) => ({
    default: module.InstallAppButton,
  })),
);
// El tour de bienvenida solo se descarga si la marca local dice que aún no se
// ha completado. Los usuarios que ya lo vieron no pagan su JavaScript.
const OnboardingModal = lazy(() =>
  import("@/components/onboarding-modal").then((module) => ({
    default: module.OnboardingModal,
  })),
);
const HEADER_CONTROL =
  "flex items-center justify-center rounded-[8px] transition-colors";

// En Academic-Office los controles flotan sobre el lienzo, sin la píldora
// blanca que rompía la continuidad del fondo.
const HEADER_CONTROL_FLAT = "flex items-center justify-center";

const WIDE_CONTENT_ROUTES = new Set(["/classes", "/academics", "/library", "/documents", "/review"]);

const HEADER_BUTTON =
  "h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.045] hover:text-foreground dark:text-white/60 dark:hover:bg-white/[0.06] dark:hover:text-white";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const isBookReader = pathname.startsWith("/library/");
  const router = useRouter();
  const { animationLevel, interfaceStyle, dashboardMargin, dashboardMaxWidth } = usePreferences();
  const { sidebar: sidebarLayout } = useSidebarPreferences();
  const prefersReducedMotion = useReducedMotion();
  const reduceMotion = animationLevel === "reduced" || Boolean(prefersReducedMotion);
  const isPublic = pathname === "/login";
  const [showOnboarding, setShowOnboarding] = useState(false);
  // Guard de rutas: sin sesión -> /login.
  useEffect(() => {
    if (!loading && !user && !isPublic) router.replace("/login");
  }, [loading, user, isPublic, router]);

  // El tour solo aparece la primera vez que se abre la app en este
  // dispositivo. Se comprueba tras montar para no romper la hidratación y se
  // espera a tener sesión para no tapar la pantalla de carga.
  useEffect(() => {
    if (loading || !user || isPublic) return;
    if (!hasCompletedOnboarding()) setShowOnboarding(true);
  }, [loading, user, isPublic]);

  const finishOnboarding = useCallback(() => {
    markOnboardingCompleted();
    setShowOnboarding(false);
  }, []);

  if (isPublic) {
    return (
      <ErrorBoundary resetKey={pathname}>
        <PageTransition>{children}</PageTransition>
      </ErrorBoundary>
    );
  }

  if (loading || !user) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-3 bg-transparent text-slate-500 dark:text-white/45">
        <Loader2 className="h-5 w-5 animate-spin text-text-on-selection dark:text-white" />
        <span className="text-[12.5px]">Cargando tu espacio…</span>
      </div>
    );
  }

  const name = user.full_name?.trim() || user.email.split("@")[0];
  const initials = name.slice(0, 2).toUpperCase();

  // El lector de libros y Chat ocupan toda la altura disponible y ya
  // gestionan su propia cabecera; el inset del shell les haría desbordar.
  const isOffice = pathname === "/office";
  const isDashboard = pathname === "/";
  const isPlanner =
    pathname === "/planner" || pathname === "/calendar" || pathname === "/schedule";
  const isFocus = pathname === "/focus";
  const isChat = pathname === "/chat";
  const isLibrary = pathname === "/library";
  const hasWideContent = WIDE_CONTENT_ROUTES.has(pathname) || pathname.startsWith("/classes/");
  const isImmersive = isBookReader || isChat;

  return (
    <NotificationCenter>
      <SystemNotifications />
      <OverdueTaskPrompt key={`overdue:${user.id}`} />
      <div
        className={cn(
          "app-shell flex min-h-dvh flex-col bg-transparent md:flex-row",
          !isBookReader && (sidebarLayout.side === "right"
            ? "md:flex-row-reverse"
            : sidebarLayout.collapsed ? "md:[--shell-left-rail:var(--sidebar-collapsed-width)]" : "md:[--shell-left-rail:var(--sidebar-width)]"),
        )}
      >
        {!isBookReader && <Sidebar reduceMotion={reduceMotion} logout={logout} name={name} email={user.email} />}

        <div className="flex min-w-0 flex-1 flex-col bg-transparent">
          {!isBookReader ? (
            <header
              className={cn(
                "sticky top-0 z-40 border-b pt-[env(safe-area-inset-top,0px)] md:hidden",
                isOffice
                  ? "border-transparent bg-transparent"
                  : "border-black/[0.06] bg-[#fbfbfa]/88 backdrop-blur-xl dark:border-white/[0.07] dark:bg-[#191919]/88",
              )}
            >
              <div className="flex items-center justify-between gap-2 px-4 py-2">
                <Link
                  href="/"
                  className="flex min-w-0 items-center gap-2 rounded-[8px] py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Atlantium · Inicio"
                >
                  <Logo className="h-[22px] w-[22px] shrink-0" />
                  <span className="text-[15px] font-semibold leading-tight tracking-[-0.02em] text-foreground">
                    Atlantium
                  </span>
                </Link>
                <div className="flex shrink-0 items-center gap-0.5">
                  <Suspense fallback={<span className="block h-8 w-8" />}>
                    <InstallAppButton compact />
                  </Suspense>
                  <BugReportButton
                    compact
                    className="h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.07]"
                  />
                  <NotificationBell className="h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.07]" />
                  <ThemeCycleButton className="h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.07]" />
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={logout}
                    aria-label="Cerrar sesión"
                    className="h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.07]"
                  >
                    <LogOut className="h-4 w-4" strokeWidth={1.7} />
                  </Button>
                </div>
              </div>
              <nav className="hide-scrollbar flex gap-1 overflow-x-auto px-4 pb-2">
                {SECONDARY_NAV_ITEMS.map(({ href, label, icon: Icon }) => {
                  const active = isActive(pathname, href);
                  return (
                    <Link
                      key={href}
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex h-8 shrink-0 touch-manipulation items-center gap-1.5 rounded-[8px] px-2.5 text-[12px] transition-colors",
                        active
                          ? "bg-black/[0.07] font-medium text-foreground dark:bg-white/[0.11] dark:text-white"
                          : "font-normal text-muted-foreground hover:bg-black/[0.035] hover:text-foreground dark:hover:bg-white/[0.05]",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" strokeWidth={1.7} />
                      {label}
                    </Link>
                  );
                })}
              </nav>
            </header>
          ) : null}

          {/* Barra superior de escritorio: controles discretos alineados con el margen del espacio. */}
          {!isImmersive ? (
            <header
              style={
                isDashboard &&
                (dashboardMaxWidth !== "full" ||
                  dashboardMargin !== APPEARANCE_DEFAULTS.dashboardMargin)
                  ? ({
                      ...(dashboardMaxWidth !== "full"
                        ? { maxWidth: `${dashboardMaxWidth}px` }
                        : {}),
                      ...(dashboardMargin !== APPEARANCE_DEFAULTS.dashboardMargin
                        ? { "--dashboard-margin": `${dashboardMargin}px` }
                        : {}),
                    } as React.CSSProperties)
                  : undefined
              }
              className={cn(
                "mx-auto hidden w-full shrink-0 items-center justify-end gap-1.5 px-6 md:flex",
                isDashboard
                  ? cn(
                      "pb-0 pt-3.5",
                      dashboardMaxWidth === "full" && "max-w-none",
                      dashboardMargin === APPEARANCE_DEFAULTS.dashboardMargin
                        ? "lg:px-10 xl:px-12"
                        : "lg:px-[var(--dashboard-margin)]",
                    )
                  : isPlanner || isFocus
                    ? "max-w-none pb-2 pt-5 lg:px-8"
                    : cn("pb-2 pt-5", !isLibrary && "max-w-7xl"),
                hasWideContent && !isDashboard && !isPlanner && !isFocus && !isLibrary && "2xl:max-w-content",
              )}
            >
              <div className={isOffice ? HEADER_CONTROL_FLAT : HEADER_CONTROL}>
                <BugReportButton className={HEADER_BUTTON} />
              </div>
              <div className={isOffice ? HEADER_CONTROL_FLAT : HEADER_CONTROL}>
                <NotificationBell className={HEADER_BUTTON} />
              </div>
              {!isDashboard && (
                <div className={isOffice ? HEADER_CONTROL_FLAT : HEADER_CONTROL}>
                  <ThemeCycleButton className={HEADER_BUTTON} />
                </div>
              )}
              <div className={isOffice ? HEADER_CONTROL_FLAT : HEADER_CONTROL}>
                <Link
                  href="/settings"
                  aria-label={`Perfil de ${name}`}
                  title={name}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-black/[0.07] text-[10.5px] font-semibold text-foreground outline-none transition-colors hover:bg-black/[0.12] focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/[0.11] dark:hover:bg-white/[0.17]"
                >
                  {initials}
                </Link>
              </div>
            </header>
          ) : null}

          <OfflineStatus />

          <main
            className={cn(
              "min-w-0 flex-1 bg-transparent",
              // `clip` no convierte el eje Y en un scroller: con `hidden` el
              // navegador calcula `overflow-y: auto` y la rueda se queda atrapada
              // dentro de `main` en vez de mover la página.
              "overflow-x-clip",
              !isImmersive &&
                (isDashboard
                  ? "pb-[calc(var(--mobile-nav-offset)+3.5rem)] pt-3 md:pb-24 md:pt-1"
                  : "pb-[calc(var(--mobile-nav-offset)+4.5rem)] pt-4 md:pb-20 md:pt-5"),
            )}
          >
            <div
              className={cn(
                "mx-auto w-full",
                isChat && "px-4 py-4 md:pl-4 md:pr-5",
                isChat && "max-w-content",
                (isDashboard || isPlanner || isFocus) && "max-w-none",
                !isImmersive && !isPlanner && !isDashboard && !isFocus && !isLibrary && "max-w-7xl",
                hasWideContent && !isDashboard && !isPlanner && !isFocus && !isLibrary && "2xl:max-w-content",
              )}
            >
              <ErrorBoundary resetKey={pathname}>
                <PageTransition>{children}</PageTransition>
              </ErrorBoundary>
            </div>
          </main>
        </div>

        {!isDashboard && !isImmersive && !isPlanner ? <ContextPanel /> : null}

        {!isBookReader ? <MobileNavigationBar /> : null}
      </div>

      <GamificationToast key={`gamification-toast:${user.id}`} userId={user.id} reduceMotion={reduceMotion} />
      <GamificationThemeSync />

      {showOnboarding ? (
        <Suspense fallback={null}>
          <OnboardingModal onClose={finishOnboarding} />
        </Suspense>
      ) : null}
    </NotificationCenter>
  );
}
