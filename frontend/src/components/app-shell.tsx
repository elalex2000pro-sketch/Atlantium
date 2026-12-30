"use client";

import WorkspaceController, { WorkspaceButtons } from "./workspace/controller";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { Loader2, PanelRight, Search } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { CommandPalette } from "@/components/command-palette";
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
import { MaintenanceGate } from "@/components/maintenance-gate";
import { PlatformProvider } from "@/components/platform-provider";
import { SystemNotifications } from "@/components/system-notifications";
import { OverdueTaskPrompt } from "@/components/overdue-task-prompt";
import { ThemeCycleButton } from "@/components/theme-toggle";
import { WindowControls } from "@/components/window-controls";
import { Sidebar } from "@/components/navigation/sidebar";
import { useContextPanelPreference, useSidebarPreferences } from "@/lib/layout-preferences";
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
const FeedbackPrompt = lazy(() =>
  import("@/components/feedback-prompt").then((module) => ({
    default: module.FeedbackPrompt,
  })),
);

const WIDE_CONTENT_ROUTES = new Set(["/classes", "/academics", "/library", "/documents", "/review", "/localsend", "/admin"]);

const CONTEXT_PANEL_ROUTES = new Set(["/library", "/academics", "/documents", "/review"]);

const HEADER_BUTTON =
  "h-8 w-8 rounded-[7px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:text-white/65 dark:hover:bg-white/[0.08] dark:hover:text-white";

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const pathname = usePathname();
  const isBookReader = pathname.startsWith("/library/");
  const router = useRouter();
  const { animationLevel, isDesktop, desktopTitlebar, useCustomTitlebar } = usePreferences();
  const customFrame = isDesktop && (desktopTitlebar?.effectiveCustomTitlebar ?? useCustomTitlebar);
  const hasNativeWinOverlay = isDesktop && !customFrame;
  const { sidebar: sidebarLayout } = useSidebarPreferences();
  const { open: contextPanelOpen, toggle: toggleContextPanel, setOpen: setContextPanelOpen } =
    useContextPanelPreference();
  const prefersReducedMotion = useReducedMotion();
  const reduceMotion = animationLevel === "reduced" || Boolean(prefersReducedMotion);
  const isPublic = pathname === "/login";
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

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

  // Precarga escalonada en reposo de las rutas más frecuentes (una sola vez por sesión)
  // para que cambiar entre Inicio, Planificador, Académico, Biblioteca y Enfoque sea inmediato
  // sin cancelar peticiones RSC durante navegaciones rápidas o recargas.
  const corePrefetchedRef = useRef(false);
  useEffect(() => {
    if (loading || !user || isPublic || corePrefetchedRef.current) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const connection = (navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }).connection;
    if (connection?.saveData || connection?.effectiveType === "slow-2g" || connection?.effectiveType === "2g") {
      return;
    }
    const coreRoutes = ["/", "/planner", "/academics", "/library", "/focus"].filter(
      (route) => route !== pathname,
    );
    let cancelled = false;
    let idleId: number | ReturnType<typeof setTimeout> | null = null;
    const timers: number[] = [];
    const cancelAll = () => {
      cancelled = true;
      if (idleId !== null) {
        if (typeof window.cancelIdleCallback === "function") {
          window.cancelIdleCallback(idleId as number);
        } else {
          globalThis.clearTimeout(idleId as ReturnType<typeof setTimeout>);
        }
        idleId = null;
      }
      timers.forEach((id) => globalThis.clearTimeout(id));
      timers.length = 0;
    };
    const run = () => {
      if (cancelled || document.visibilityState !== "visible" || navigator.onLine === false) return;
      corePrefetchedRef.current = true;
      coreRoutes.forEach((route, index) => {
        const id = window.setTimeout(() => {
          if (cancelled || document.visibilityState !== "visible" || navigator.onLine === false) return;
          try {
            router.prefetch(route);
          } catch {
            // Ignora errores transitorios de precarga.
          }
        }, index * 250);
        timers.push(id);
      });
    };
    const startTimer = window.setTimeout(() => {
      if (cancelled) return;
      idleId =
        typeof window.requestIdleCallback === "function"
          ? window.requestIdleCallback(run, { timeout: 2500 })
          : globalThis.setTimeout(run, 600);
    }, 1500);
    timers.push(startTimer);
    window.addEventListener("pagehide", cancelAll);
    return () => {
      window.removeEventListener("pagehide", cancelAll);
      cancelAll();
    };
  }, [loading, user, isPublic, pathname, router]);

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

  // El lector de libros y Chat ocupan toda la altura disponible y ya
  // gestionan su propia cabecera; el inset del shell les haría desbordar.
  const isOffice = pathname === "/office";
  const isDashboard = pathname === "/";
  const isPlanner =
    pathname === "/planner" || pathname === "/calendar" || pathname === "/schedule";
  const isFocus = pathname === "/focus";
  const isChat = pathname === "/chat";
  const isLibrary = pathname === "/library";
  const isSettings = pathname === "/settings";
  const hasWideContent = WIDE_CONTENT_ROUTES.has(pathname) || pathname.startsWith("/classes/");
  const isImmersive = isBookReader || isChat;
  const supportsContextPanel = CONTEXT_PANEL_ROUTES.has(pathname);

  return (
    <PlatformProvider suppressEntrySurveys={showOnboarding}>
      <NotificationCenter>
        <SystemNotifications />
        <OverdueTaskPrompt key={`overdue:${user.id}`} />
        <Suspense fallback={null}><WorkspaceController key={user.id} owner={user.id}/></Suspense>
        <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />
        <div
          className={cn(
            "app-shell flex min-h-dvh flex-col bg-transparent md:flex-row",
            !isBookReader && (sidebarLayout.side === "right"
              ? "md:flex-row-reverse"
              : sidebarLayout.collapsed ? "md:[--shell-left-rail:var(--sidebar-collapsed-width)]" : "md:[--shell-left-rail:var(--sidebar-width)]"),
          )}
        >
          {!isBookReader && (
            <Sidebar
              reduceMotion={reduceMotion}
              logout={logout}
              name={name}
              email={user.email}
              isAdmin={Boolean(user.is_admin)}
              onOpenSearch={isChat ? () => setSearchOpen(true) : undefined}
            />
          )}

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
              <div className={cn("flex items-center justify-between gap-2 px-4 py-2", customFrame && "app-drag")}>
                {customFrame && <WindowControls />}
                <Link
                  href="/"
                  className="app-no-drag flex min-w-0 items-center gap-2 rounded-[8px] py-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Atlantium · Inicio"
                >
                  <Logo className="h-[22px] w-[22px] shrink-0" />
                  <span className="text-[15px] font-semibold leading-tight tracking-[-0.02em] text-foreground">
                    Atlantium
                  </span>
                </Link>
                <div className="app-no-drag flex shrink-0 items-center gap-0.5">
                <WorkspaceButtons />
                  <Suspense fallback={<span className="block h-8 w-8" />}>
                    <InstallAppButton compact />
                  </Suspense>
                  <BugReportButton
                    compact
                    className="h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.07]"
                  />
                  <NotificationBell className="h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.07]" />
                  <ThemeCycleButton className="h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.07]" />
                </div>
              </div>
            </header>
          ) : null}

          {/* Barra superior fija y compacta de escritorio: buscador rápido, avisos y panel opcional. */}
          {!isImmersive ? (
            <header
              className={cn(
                "sticky top-0 z-30 hidden h-11 w-full shrink-0 items-center justify-between gap-3 border-b border-black/[0.055] bg-[#fbfbfa]/85 px-6 backdrop-blur-xl dark:border-white/[0.06] dark:bg-[#191919]/85 md:flex lg:px-8",
                (customFrame || hasNativeWinOverlay) && "app-drag",
                hasNativeWinOverlay && "pr-[148px]",
              )}
            >
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Buscar en Atlantium (Ctrl+K)"
                className="app-no-drag inline-flex h-7 w-full max-w-[300px] items-center gap-2 rounded-[7px] border border-[var(--ws-border)] bg-black/[0.025] px-2.5 text-[12px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/[0.03] dark:hover:bg-white/[0.06]"
              >
                <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span className="flex-1 truncate text-left">Buscar tareas, apuntes o secciones…</span>
                <kbd className="rounded-[4px] border border-[var(--ws-border)] bg-background/60 px-1 py-px text-[10px] font-medium text-muted-foreground/80">
                  Ctrl K
                </kbd>
              </button>

              <div className="app-no-drag flex shrink-0 items-center gap-1">
                <WorkspaceButtons />
                {supportsContextPanel ? (
                  <button
                    type="button"
                    onClick={toggleContextPanel}
                    aria-pressed={contextPanelOpen}
                    aria-label={contextPanelOpen ? "Ocultar panel contextual" : "Mostrar panel contextual"}
                    title={contextPanelOpen ? "Ocultar panel contextual" : "Panel contextual"}
                    className={cn(
                      "flex h-8 w-8 items-center justify-center rounded-[7px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      contextPanelOpen
                        ? "bg-black/[0.07] text-foreground dark:bg-white/[0.12] dark:text-white"
                        : "text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:text-white/65 dark:hover:bg-white/[0.08] dark:hover:text-white",
                    )}
                  >
                    <PanelRight className="h-4 w-4" strokeWidth={1.7} />
                  </button>
                ) : null}
                <NotificationBell className={HEADER_BUTTON} />
              </div>
            </header>
          ) : null}

          <OfflineStatus />

          <div className="flex min-w-0 flex-1 items-start">
            <main
              className={cn(
                "min-w-0 flex-1 bg-transparent",
                // `clip` no convierte el eje Y en un scroller: con `hidden` el
                // navegador calcula `overflow-y: auto` y la rueda se queda atrapada
                // dentro de `main` en vez de mover la página.
                "overflow-x-clip",
                !isImmersive && !isSettings &&
                  "pb-[calc(var(--mobile-nav-offset)+2.5rem)] pt-3 md:pb-16 md:pt-4",
                isSettings && "pb-[calc(var(--mobile-nav-offset)+1rem)] md:pb-0",
              )}
            >
              <div
                className={cn(
                  "mx-auto w-full",
                  isChat && "max-w-none",
                  (isDashboard || isPlanner || isFocus || isSettings) && "max-w-none",
                  !isImmersive && !isPlanner && !isDashboard && !isFocus && !isLibrary && !isSettings && "max-w-7xl",
                  hasWideContent && !isDashboard && !isPlanner && !isFocus && !isLibrary && "2xl:max-w-content",
                )}
              >
                <ErrorBoundary resetKey={pathname}>
                  <MaintenanceGate>
                    <PageTransition>{children}</PageTransition>
                  </MaintenanceGate>
                </ErrorBoundary>
              </div>
            </main>

            {supportsContextPanel && contextPanelOpen ? (
              <ContextPanel onClose={() => setContextPanelOpen(false)} />
            ) : null}
          </div>
        </div>

        {!isBookReader ? (
          <MobileNavigationBar
            logout={logout}
            name={name}
            email={user.email}
            isAdmin={Boolean(user.is_admin)}
          />
        ) : null}
      </div>

      <GamificationToast key={`gamification-toast:${user.id}`} userId={user.id} reduceMotion={reduceMotion} />
      <GamificationThemeSync />

      {!showOnboarding && !isBookReader && !isImmersive ? (
        <Suspense fallback={null}>
          <FeedbackPrompt key={`feedback-prompt:${user.id}`} userId={user.id} reduceMotion={reduceMotion} />
        </Suspense>
      ) : null}

      {showOnboarding ? (
        <Suspense fallback={null}>
          <OnboardingModal onClose={finishOnboarding} />
        </Suspense>
      ) : null}
    </NotificationCenter>
    </PlatformProvider>
  );
}
