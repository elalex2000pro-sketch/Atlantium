"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Loader2, LogOut } from "lucide-react";
import { CookieButton, CookieOrb } from "@/components/cookie-button";
import { CookieWelcome } from "@/components/cookie-welcome";

import { useAuth } from "@/components/auth-provider";
import { ContextPanel } from "@/components/context-panel";
import { ErrorBoundary } from "@/components/error-boundary";
import { GamificationThemeSync } from "@/components/gamification-theme-sync";
import { GamificationToast } from "@/components/gamification-toast";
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
import { AI_DRAWER_EVENT, QUICK_AI_DRAWER_EVENT, type CookieCard } from "@/lib/ai-drawer";
import { COOKIE_OUTFIT_EVENT, getEquippedCookieRewards, XP_EVENT } from "@/lib/gamification";
import { lockBodyScroll } from "@/lib/scroll-lock";
import {
  SECONDARY_NAV_ITEMS,
  isActive,
} from "@/lib/navigation";
import { useSidebarPreferences } from "@/lib/layout-preferences";
import { animationDuration, APPEARANCE_DEFAULTS, motionAllowed } from "@/lib/interface-preferences";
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
// El drawer de IA se descarga solo cuando se abre por primera vez.
const IAStudio = lazy(() =>
  import("@/components/ia-studio").then((module) => ({ default: module.IAStudio })),
);
let quickAiPanelModule: ReturnType<typeof importQuickAiPanel> | undefined;

function importQuickAiPanel() {
  return import("@/components/studio/quick-ai-panel").then((module) => ({ default: module.QuickAiPanel }));
}

function loadQuickAiPanel() {
  return quickAiPanelModule ??= importQuickAiPanel().catch((error: unknown) => {
    quickAiPanelModule = undefined;
    throw error;
  });
}

function preloadQuickAiPanel() {
  void loadQuickAiPanel().catch(() => { /* La apertura puede volver a solicitar el módulo. */ });
}

const QuickAiPanel = lazy(loadQuickAiPanel);

const HEADER_CONTROL =
  "flex items-center justify-center rounded-[8px] transition-colors";

// En Academic-Office los controles flotan sobre el lienzo, sin la píldora
// blanca que rompía la continuidad del fondo.
const HEADER_CONTROL_FLAT = "flex items-center justify-center";

const WIDE_CONTENT_ROUTES = new Set(["/classes", "/academics", "/library", "/documents", "/review"]);

const HEADER_BUTTON =
  "h-8 w-8 rounded-[8px] text-muted-foreground hover:bg-black/[0.045] hover:text-foreground dark:text-white/60 dark:hover:bg-white/[0.06] dark:hover:text-white";

const READER_COOKIE_DOCK = "(min-width: 1280px)";
const DESKTOP_COOKIE_MEDIA = "(min-width: 768px)";

function subscribeReaderCookieDock(onChange: () => void) {
  const media = window.matchMedia(READER_COOKIE_DOCK);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function canDockReaderCookie() {
  return window.matchMedia(READER_COOKIE_DOCK).matches;
}

function subscribeDesktopCookie(onChange: () => void) {
  const media = window.matchMedia(DESKTOP_COOKIE_MEDIA);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function isDesktopCookieViewport() {
  return window.matchMedia(DESKTOP_COOKIE_MEDIA).matches;
}

function subscribeCookieOutfit(onChange: () => void) {
  const events = [COOKIE_OUTFIT_EVENT, XP_EVENT, "storage"];
  events.forEach((event) => window.addEventListener(event, onChange));
  return () => events.forEach((event) => window.removeEventListener(event, onChange));
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, logout } = useAuth();
  const userId = user?.id ?? "";
  const readOutfit = useCallback(() => getEquippedCookieRewards(userId).join(","), [userId]);
  const outfitKey = useSyncExternalStore(subscribeCookieOutfit, readOutfit, () => "");
  const cookieOutfit = outfitKey ? outfitKey.split(",") : [];
  const pathname = usePathname();
  const isBookReader = pathname.startsWith("/library/");
  const router = useRouter();
  const { animationLevel, animationSpeed, systemReducedMotion, effectivePerformanceProfile, panelMotion,
    interfaceStyle, dashboardMargin, dashboardMaxWidth } = usePreferences();
  const { sidebar: sidebarLayout } = useSidebarPreferences();
  const prefersReducedMotion = useReducedMotion();
  const reduceMotion = animationLevel === "reduced" || Boolean(prefersReducedMotion);
  const cookieMotion = motionAllowed(animationLevel, systemReducedMotion, effectivePerformanceProfile, true);
  const quickPanelMotion = cookieMotion && panelMotion;
  const isPublic = pathname === "/login";
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [aiMode, setAiMode] = useState<"cookie" | "quick" | "studio" | null>(null);
  const [cookieCard, setCookieCard] = useState<CookieCard | null>(null);
  const [cookieCelebrating, setCookieCelebrating] = useState(false);
  const [toastSlot, setToastSlot] = useState<HTMLDivElement | null>(null);
  const [cookieOrigin, setCookieOrigin] = useState<{ right: number; bottom: number; compact: boolean } | null>(null);
  const [cookieWelcoming, setCookieWelcoming] = useState(false);
  const [cookieTransition, setCookieTransition] = useState(false);
  const aiDialog = useRef<HTMLElement>(null);
  const cookieAnchor = useRef<HTMLButtonElement>(null);
  const cookieTrigger = useRef<HTMLButtonElement | null>(null);
  const pendingCookieFocus = useRef<HTMLButtonElement | null>(null);
  const wasBookReader = useRef(isBookReader);
  const quickAiExpanded = aiMode === "cookie" || aiMode === "quick";
  const readerQuickPanel = isBookReader && quickAiExpanded;
  const wideReader = useSyncExternalStore(subscribeReaderCookieDock, canDockReaderCookie, () => false);
  const desktopCookie = useSyncExternalStore(subscribeDesktopCookie, isDesktopCookieViewport, () => true);
  const cookieInMobileHeader = !isBookReader && !desktopCookie;
  const dockedReaderAi = readerQuickPanel && wideReader;
  const quickDuration = animationDuration(readerQuickPanel ? 0.16 : 0.3, animationSpeed);
  const quickFadeDuration = animationDuration(0.12, animationSpeed);
  const quickExitDuration = animationDuration(readerQuickPanel ? 0.16 : 0.23, animationSpeed);
  const expandQuickPanel = quickAiExpanded && quickPanelMotion && !readerQuickPanel;
  const quickOffset = { x: readerQuickPanel && quickPanelMotion ? 16 : 0, scale: expandQuickPanel ? 0.18 : 1, opacity: 0 };
  const cookieCanOpen = !aiMode && !cookieTransition;
  const closeAi = () => setAiMode(null);
  const handleCookieClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    if (!cookieCanOpen) return;
    const orb = event.currentTarget.querySelector<HTMLElement>("[data-cookie-orb]");
    const rect = (orb ?? event.currentTarget).getBoundingClientRect();
    setCookieOrigin({
      right: document.documentElement.clientWidth - rect.right + rect.width / 2,
      bottom: document.documentElement.clientHeight - rect.bottom + rect.height / 2,
      compact: cookieInMobileHeader,
    });
    cookieTrigger.current = event.currentTarget;
    setCookieTransition(true);
    setCookieCard(null);
    setAiMode("cookie");
  };

  useEffect(() => {
    const dialog = toastSlot?.parentElement;
    if (!dialog || dockedReaderAi) return;
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]',
      )).filter((item) => item.getClientRects().length > 0);
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last || (event.shiftKey
        ? document.activeElement === first || document.activeElement === dialog
        : document.activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    dialog.addEventListener("keydown", trapTab);
    return () => dialog.removeEventListener("keydown", trapTab);
  }, [dockedReaderAi, toastSlot]);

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

  // El drawer de IA se abre desde cualquier pantalla mediante un evento.
  useEffect(() => {
    const open = () => {
      setCookieOrigin(null);
      setAiMode("studio");
    };
    const openQuick = (event: Event) => {
      const detail = (event as CustomEvent<{ card: CookieCard; trigger: HTMLButtonElement }>).detail;
      setCookieCard(detail?.card ?? null);
      setCookieOrigin(null);
      cookieTrigger.current = detail?.trigger ?? null;
      if (detail) setCookieTransition(true);
      setAiMode(detail ? "cookie" : "quick");
    };
    window.addEventListener(AI_DRAWER_EVENT, open);
    window.addEventListener(QUICK_AI_DRAWER_EVENT, openQuick);
    return () => {
      window.removeEventListener(AI_DRAWER_EVENT, open);
      window.removeEventListener(QUICK_AI_DRAWER_EVENT, openQuick);
    };
  }, []);

  useEffect(() => {
    if (!aiMode) return;
    pendingCookieFocus.current = null;
    const previousFocus = aiMode === "cookie" ? cookieTrigger.current : document.activeElement;
    if (!aiDialog.current?.contains(document.activeElement)) {
      aiDialog.current?.focus({ preventScroll: true });
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAiMode(null);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (previousFocus instanceof HTMLButtonElement && aiMode === "cookie") {
        pendingCookieFocus.current = previousFocus;
      } else if (previousFocus instanceof HTMLElement) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [aiMode]);

  useLayoutEffect(() => {
    if (aiMode || cookieTransition) return;
    const trigger = pendingCookieFocus.current;
    pendingCookieFocus.current = null;
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    else if (trigger?.matches(".cookie-launcher")) cookieAnchor.current?.focus({ preventScroll: true });
  }, [aiMode, cookieTransition]);

  useEffect(() => {
    if (aiMode && !dockedReaderAi) return lockBodyScroll();
  }, [aiMode, dockedReaderAi]);

  useEffect(() => {
    if (wasBookReader.current && !isBookReader) setAiMode(null);
    wasBookReader.current = isBookReader;
  }, [isBookReader]);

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
  const firstName = user.full_name?.trim().split(/\s+/)[0];
  const initials = name.slice(0, 2).toUpperCase();

  // Studio y el lector de libros ocupan toda la altura disponible y ya
  // gestionan su propia cabecera; el inset del shell les haría desbordar.
  const isOffice = pathname === "/office";
  const isDashboard = pathname === "/";
  const isPlanner =
    pathname === "/planner" || pathname === "/calendar" || pathname === "/schedule";
  const isFocus = pathname === "/focus";
  const isChat = pathname === "/chat";
  const isLibrary = pathname === "/library";
  const hasWideContent = WIDE_CONTENT_ROUTES.has(pathname) || pathname.startsWith("/classes/");
  const isImmersive = pathname === "/studio" || isBookReader || isChat;

  return (
    <NotificationCenter>
      <SystemNotifications />
      <OverdueTaskPrompt key={`overdue:${user.id}`} />
      <div
        data-reader-cookie-open={dockedReaderAi || undefined}
        className={cn(
          "app-shell flex min-h-dvh flex-col bg-transparent md:flex-row",
          !isBookReader && (sidebarLayout.side === "right"
            ? cn("md:flex-row-reverse", sidebarLayout.collapsed ? "md:[--shell-right-rail:var(--sidebar-collapsed-width)]" : "md:[--shell-right-rail:var(--sidebar-width)]")
            : sidebarLayout.collapsed ? "md:[--shell-left-rail:var(--sidebar-collapsed-width)]" : "md:[--shell-left-rail:var(--sidebar-width)]"),
        )}
      >
        {!isBookReader && <Sidebar reduceMotion={reduceMotion} logout={logout} name={name} email={user.email} />}

        <div className="flex min-w-0 flex-1 flex-col bg-transparent">
          {/* Cabecera móvil estilo iOS: limpia, sin truncar marca y con Cookie integrada. */}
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
                  {cookieInMobileHeader && !showOnboarding ? (
                    <CookieButton
                      ref={cookieAnchor}
                      variant="header-pill"
                      reduceMotion={!cookieMotion}
                      speed={animationSpeed}
                      celebrating={cookieCelebrating}
                      outfit={cookieOutfit}
                      active={cookieCanOpen}
                      welcoming={cookieWelcoming}
                      onIntent={preloadQuickAiPanel}
                      onClick={handleCookieClick}
                      className={cn("cookie-launcher mr-1", !cookieCanOpen && "invisible")}
                    />
                  ) : null}
                  <Suspense fallback={<span className="block h-8 w-8" />}>
                    <InstallAppButton compact />
                  </Suspense>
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
        {!showOnboarding && !cookieInMobileHeader && (
          <CookieButton
            ref={cookieAnchor}
            reduceMotion={!cookieMotion}
            speed={animationSpeed}
            celebrating={cookieCelebrating}
            outfit={cookieOutfit}
            active={cookieCanOpen}
            welcoming={cookieWelcoming}
            onIntent={preloadQuickAiPanel}
            onClick={handleCookieClick}
            className={cn(
              "cookie-launcher fixed right-[calc(var(--shell-right-rail,0px)+1.25rem+env(safe-area-inset-right,0px))] z-[35] h-12 w-12",
              isBookReader ? "bottom-[calc(1rem+env(safe-area-inset-bottom,0px))]" : "bottom-[calc(var(--mobile-nav-offset)+0.5rem)]",
              "md:bottom-[calc(1.25rem+env(safe-area-inset-bottom,0px))]",
              !cookieCanOpen && "invisible",
            )}
          />
        )}
        {!showOnboarding && (
          <CookieWelcome key={user.id} userId={user.id} name={firstName} anchor={cookieAnchor}
            reduced={!cookieMotion} speed={animationSpeed} panelOpen={Boolean(aiMode)} outfit={cookieOutfit}
            onMovingChange={setCookieWelcoming} />
        )}
      </div>

      <GamificationToast key={`gamification-toast:${user.id}`} userId={user.id} reduceMotion={reduceMotion} panelOpen={Boolean(aiMode)}
        onCelebrate={setCookieCelebrating} outfit={cookieOutfit} panelSlot={aiMode ? toastSlot : null} />
      <GamificationThemeSync />

      <AnimatePresence custom={quickPanelMotion} onExitComplete={() => {
        if (!aiMode) setCookieTransition(false);
      }}>
        {aiMode ? (
          <motion.div
            key="ai-drawer"
            className={cn(
              "fixed inset-0 z-[95] flex justify-end",
              dockedReaderAi ? "pdf-reader-cookie-dock" : quickAiExpanded ? "bg-black/10 dark:bg-black/20" : "bg-slate-950/35",
              !quickAiExpanded && "backdrop-blur-sm",
              quickAiExpanded && !dockedReaderAi && "items-end pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]",
            )}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: quickAiExpanded
              ? { duration: quickPanelMotion ? quickExitDuration : quickFadeDuration }
              : undefined }}
            transition={quickAiExpanded ? { duration: quickPanelMotion ? quickDuration : quickFadeDuration } : undefined}
            onClick={dockedReaderAi ? undefined : closeAi}
          >
            <motion.aside
              ref={aiDialog}
              data-cookie-ai-dialog
              role="dialog"
              aria-modal={dockedReaderAi ? undefined : true}
              aria-label={quickAiExpanded ? "Panel de IA" : "IA Studio"}
              tabIndex={-1}
              className={cn(
                "flex w-full min-w-0 max-w-[480px] flex-col overflow-hidden border-white/15 shadow-[shadow:var(--elevation-app-shell-4)] outline-none dark:border-white/10",
                quickAiExpanded && "[&_:is(.app-glass-strong,button)]:![backdrop-filter:none] [&_:is(.app-glass-strong,button)]:![-webkit-backdrop-filter:none]",
                dockedReaderAi
                  ? cn("pdf-reader-cookie-panel", interfaceStyle !== "glass" && "!bg-[var(--interface-surface)]")
                  : quickAiExpanded
                  ? cn(
                      "h-full origin-bottom-right rounded-[24px] border !border-border/60 !shadow-xl md:max-h-[44rem] min-[1800px]:max-h-[48rem]",
                      interfaceStyle !== "glass" ? "bg-[var(--interface-surface)]"
                        : effectivePerformanceProfile === "efficiency" ? "bg-background"
                        : "bg-background/95 backdrop-blur-[calc(4px*var(--user-crystal-scale,1)*var(--profile-crystal-scale,1))]",
                    )
                  : "h-dvh border-l bg-literal-f4f4f7/92 backdrop-blur-3xl dark:bg-literal-0b0f18/94",
              )}
              style={expandQuickPanel && cookieOrigin ? {
                transformOrigin: `calc(100% + max(0.75rem, env(safe-area-inset-right)) - ${cookieOrigin.right}px) calc(100% + max(0.75rem, env(safe-area-inset-bottom)) - ${cookieOrigin.bottom}px)`,
              } : undefined}
              initial={quickAiExpanded
                ? quickOffset
                : reduceMotion ? { opacity: 0 } : { x: 64, opacity: 0 }}
              animate={quickAiExpanded
                ? { x: 0, scale: expandQuickPanel ? [null, 1.025, 1] : 1, opacity: 1 }
                : reduceMotion ? { opacity: 1 } : { x: 0, opacity: 1 }}
              exit={quickAiExpanded
                ? { ...quickOffset, transition: { duration: quickPanelMotion ? quickExitDuration : quickFadeDuration, ease: "easeIn" } }
                : reduceMotion ? { opacity: 0 } : { x: 64, opacity: 0 }}
              transition={quickAiExpanded
                ? { duration: quickPanelMotion ? quickDuration : quickFadeDuration, ease: [0.22, 1, 0.36, 1],
                    times: expandQuickPanel ? [0, 0.82, 1] : undefined }
                : reduceMotion ? { duration: 0.12 } : { type: "spring", stiffness: 320, damping: 34 }}
              onClick={(event) => event.stopPropagation()}
            >
              <div ref={setToastSlot} className="shrink-0" />
              <Suspense
                fallback={
                  <div className="flex h-full items-center justify-center gap-2 text-[12px] text-slate-500 dark:text-white/45">
                    <Loader2 className="h-4 w-4 animate-spin" /> Abriendo IA…
                  </div>
                }
              >
                {quickAiExpanded ? (
                  <QuickAiPanel onClose={closeAi} fromCookie={aiMode === "cookie"} card={aiMode === "cookie" ? cookieCard : null}
                    userId={user.id} reduceMotion={animationLevel === "reduced" || systemReducedMotion} animateOrb={cookieMotion}
                    speed={animationSpeed} celebrating={cookieCelebrating} outfit={cookieOutfit} />
                ) : <IAStudio embedded onClose={closeAi} />}
              </Suspense>
            </motion.aside>
          </motion.div>
        ) : null}
        {aiMode === "cookie" && cookieOrigin && quickPanelMotion && !isBookReader && (
          <motion.div key="cookie-panel-flight" data-cookie-panel-flight aria-hidden="true"
            className="pointer-events-none fixed z-[96] flex h-14 w-14 translate-x-1/2 translate-y-1/2 items-center justify-center"
            style={{ right: cookieOrigin.right, bottom: cookieOrigin.bottom }}>
            <motion.div
              initial={{ x: 0, y: 0, scaleX: 1, scaleY: 1, opacity: 1 }}
              animate={{ x: [null, 0, -26, -62], y: [null, cookieOrigin.compact ? -4 : 4, cookieOrigin.compact ? 54 : -104, cookieOrigin.compact ? 88 : -138],
                scaleX: [1, 1.16, 0.96, 1], scaleY: [1, 0.82, 1.18, 1], opacity: [1, 1, 1, 0] }}
              transition={{ duration: animationDuration(0.33, animationSpeed), times: [0, 0.16, 0.63, 1], ease: "easeOut" }}
              exit="returnToLauncher"
              variants={{ returnToLauncher: (allowMotion: boolean) => allowMotion ? {
                x: [null, -22, 0, 0], y: [null, cookieOrigin.compact ? 42 : -75, 0, 0], opacity: [null, 1, 1, 1],
                scaleX: [null, 0.94, 1.12, 1], scaleY: [null, 1.13, 0.86, 1],
                transition: { duration: animationDuration(0.23, animationSpeed), times: [0, 0.35, 0.81, 1], ease: "easeInOut" },
              } : { opacity: 0, transition: { duration: 0 } } }}>
              <CookieOrb expression="happy" reduceMotion={false} idle={false} size={cookieOrigin.compact ? "compact" : "floating"} outfit={cookieOutfit} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {showOnboarding ? (
        <Suspense fallback={null}>
          <OnboardingModal onClose={finishOnboarding} />
        </Suspense>
      ) : null}
    </NotificationCenter>
  );
}
