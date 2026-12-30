"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "framer-motion";
import {
  Bug,
  ChevronsUpDown,
  LogOut,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
} from "lucide-react";

import { BugReportButton } from "@/components/bug-report-button";
import { Logo } from "@/components/logo";
import { usePreferences } from "@/components/preferences-provider";
import { SyncStatus } from "@/components/sync-status";
import { useTheme } from "@/components/theme-provider";
import { WindowControls } from "@/components/window-controls";
import { motionAllowed } from "@/lib/interface-preferences";
import { useSidebarPreferences } from "@/lib/layout-preferences";
import { ADMIN_ITEM, NAV_GROUPS, isActive } from "@/lib/navigation";
import { cn, getAvatarInitials } from "@/lib/utils";
import { SidebarLink } from "./sidebar-link";

export function Sidebar({
  reduceMotion,
  logout,
  name,
  email,
  isAdmin = false,
  onOpenSearch,
}: {
  reduceMotion: boolean;
  logout: () => void;
  name: string;
  email: string;
  isAdmin?: boolean;
  onOpenSearch?: () => void;
}) {
  const pathname = usePathname();
  const { sidebar, updateSidebar } = useSidebarPreferences();
  const { theme, setTheme } = useTheme();
  const {
    animationLevel,
    animationSpeed,
    effectivePerformanceProfile,
    performanceProfile,
    navigationMotion,
    systemReducedMotion,
    isDesktop,
    useCustomTitlebar,
    desktopTitlebar,
  } = usePreferences();
  const systemReduced = useReducedMotion();
  const reduced =
    reduceMotion ||
    Boolean(systemReduced) ||
    !motionAllowed(
      animationLevel,
      systemReducedMotion,
      effectivePerformanceProfile,
      navigationMotion,
      performanceProfile,
    );
  const showDesktopTitlebar =
    isDesktop && (desktopTitlebar?.effectiveCustomTitlebar ?? useCustomTitlebar);
  const [mounted, setMounted] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [bugOpen, setBugOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ bottom: number; left?: number; right?: number }>({
    bottom: 64,
    left: 12,
  });
  const profileRef = useRef<HTMLDivElement>(null);
  const profileTriggerRef = useRef<HTMLButtonElement>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const updateMenuPosition = useCallback(() => {
    const trigger = profileTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = 224; // w-56
    const bottom = Math.max(12, window.innerHeight - rect.top + 8);
    if (sidebar.side === "right") {
      const right = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, window.innerWidth - rect.right));
      setMenuPos({ bottom, right });
    } else {
      const left = Math.max(12, Math.min(window.innerWidth - menuWidth - 12, rect.left));
      setMenuPos({ bottom, left });
    }
  }, [sidebar.side]);

  useEffect(() => {
    setHovered(null);
    setProfileOpen(false);
  }, [pathname, sidebar.collapsed]);

  useEffect(() => {
    if (!profileOpen) return;
    updateMenuPosition();
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (profileRef.current?.contains(target) || profileMenuRef.current?.contains(target)) {
        return;
      }
      setProfileOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setProfileOpen(false);
        profileTriggerRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [profileOpen, updateMenuPosition]);

  const toggleLabel = sidebar.collapsed
    ? "Mostrar nombres de la barra"
    : "Ocultar nombres de la barra";
  const avatarInitials = getAvatarInitials(name || email.split("@")[0] || "U");

  return (
    <aside
      aria-label="Barra lateral"
      data-collapsed={sidebar.collapsed}
      data-side={sidebar.side}
      className={cn(
        "app-glass !sticky top-0 hidden h-dvh shrink-0 flex-col overflow-x-hidden !rounded-none !border-y-0 !shadow-none text-foreground md:flex",
        "[--v18-card-bg:rgb(247_246_243_/_0.9)] dark:[--v18-card-bg:rgb(32_32_32_/_0.92)]",
        sidebar.side === "right"
          ? "!border-r-0 border-l border-black/[0.06] dark:border-white/[0.07]"
          : "!border-l-0 border-r border-black/[0.06] dark:border-white/[0.07]",
        sidebar.collapsed ? "w-[var(--sidebar-collapsed-width)]" : "w-[var(--sidebar-width)]",
      )}
    >
      {showDesktopTitlebar ? (
        <div
          className={cn(
            "app-drag flex h-[var(--sidebar-row-height)] shrink-0 items-center pt-2",
            sidebar.collapsed
              ? "justify-center px-1 [&>span]:max-w-full [&>span]:gap-0 [&>span>*]:!w-[min(1.25rem,calc(var(--sidebar-collapsed-width)*0.28))]"
              : "justify-start px-[var(--sidebar-item-px)]",
          )}
        >
          <WindowControls compact />
        </div>
      ) : null}

      <div
        className={cn(
          "flex h-[calc(var(--sidebar-item-min-height)+var(--sidebar-pad-x)*1.5)] shrink-0 items-center pb-[var(--sidebar-pad-x)]",
          showDesktopTitlebar
            ? "pt-[calc(var(--sidebar-pad-x)*0.5)]"
            : "pt-[calc(var(--sidebar-pad-x)*1.25)]",
          sidebar.collapsed
            ? "justify-center px-[var(--sidebar-pad-x)]"
            : "justify-between gap-[calc(var(--sidebar-gap)*0.6)] px-[calc(var(--sidebar-pad-x)*1.25)]",
        )}
      >
        {!sidebar.collapsed && (
          <Link
            href="/"
            aria-label="Atlantium · Inicio"
            className="flex min-w-0 flex-1 items-center gap-[calc(var(--sidebar-gap)*0.8)] rounded-[7px] px-1 py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Logo className="h-[var(--sidebar-logo-size)] w-[var(--sidebar-logo-size)] shrink-0" />
            <span className="truncate text-[length:var(--sidebar-brand-font-size)] font-semibold tracking-[-0.015em] text-foreground">
              Atlantium
            </span>
          </Link>
        )}
        <button
          type="button"
          onClick={() => updateSidebar({ collapsed: !sidebar.collapsed })}
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!sidebar.collapsed}
          aria-controls="desktop-navigation"
          className="flex h-[var(--sidebar-control-size)] w-[var(--sidebar-control-size)] shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/[0.06]"
        >
          {sidebar.collapsed ? (
            <PanelLeftOpen className="h-[var(--sidebar-icon-size)] w-[var(--sidebar-icon-size)]" strokeWidth={1.7} />
          ) : (
            <PanelLeftClose className="h-[var(--sidebar-icon-size)] w-[var(--sidebar-icon-size)]" strokeWidth={1.7} />
          )}
        </button>
      </div>

      {onOpenSearch ? (
        <div className="shrink-0 px-[var(--sidebar-pad-x)] pb-1">
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Buscar (Ctrl+K)"
            title="Buscar (Ctrl+K)"
            className={cn(
              "flex h-8 w-full items-center gap-2 rounded-[7px] border border-[var(--ws-border)] bg-black/[0.025] text-[length:var(--sidebar-meta-font-size)] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:bg-white/[0.03] dark:hover:bg-white/[0.06]",
              sidebar.collapsed ? "justify-center px-0" : "px-2.5",
            )}
          >
            <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            {!sidebar.collapsed ? (
              <>
                <span className="flex-1 truncate text-left">Buscar…</span>
                <kbd className="rounded-[4px] border border-[var(--ws-border)] bg-background/60 px-1 py-px text-[10px] font-medium text-muted-foreground/80">
                  Ctrl K
                </kbd>
              </>
            ) : null}
          </button>
        </div>
      ) : null}

      <LayoutGroup id="desktop-sidebar">
        <nav
          id="desktop-navigation"
          aria-label="Navegación principal"
          className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-[var(--sidebar-pad-x)] pb-[var(--sidebar-pad-x)]"
          onMouseLeave={() => setHovered(null)}
        >
          {NAV_GROUPS.map((group, groupIndex) => (
            <div
              key={group.label}
              style={{
                marginTop: groupIndex === 0 ? "calc(var(--sidebar-pad-x) * 0.5)" : "var(--sidebar-group-gap)",
                gap: "var(--sidebar-row-gap)",
              }}
              className="flex flex-col"
            >
              {!sidebar.collapsed ? (
                <p className="truncate px-[var(--sidebar-item-px)] pb-[calc(var(--sidebar-pad-x)*0.4)] text-[length:var(--sidebar-group-font-size)] font-medium leading-tight text-muted-foreground/85">
                  {group.label}
                </p>
              ) : (
                groupIndex > 0 && (
                  <div
                    aria-hidden="true"
                    className="mx-2.5 my-2 border-t border-black/[0.06] dark:border-white/[0.07]"
                  />
                )
              )}
              {group.items.map((item) => (
                <SidebarLink
                  key={item.href}
                  item={item}
                  active={isActive(pathname, item.href)}
                  collapsed={sidebar.collapsed}
                  side={sidebar.side}
                  reduced={reduced}
                  animationLevel={animationLevel}
                  animationSpeed={animationSpeed}
                  hovered={hovered === item.href}
                  onHighlight={setHovered}
                />
              ))}
            </div>
          ))}
          {isAdmin ? (
            <div
              key="Administración"
              style={{
                marginTop: "var(--sidebar-group-gap)",
                gap: "var(--sidebar-row-gap)",
              }}
              className="flex flex-col"
            >
              {!sidebar.collapsed ? (
                <p className="truncate px-[var(--sidebar-item-px)] pb-[calc(var(--sidebar-pad-x)*0.4)] text-[length:var(--sidebar-group-font-size)] font-medium leading-tight text-muted-foreground/85">
                  Administración
                </p>
              ) : (
                <div
                  aria-hidden="true"
                  className="mx-2.5 my-2 border-t border-black/[0.06] dark:border-white/[0.07]"
                />
              )}
              <SidebarLink
                key={ADMIN_ITEM.href}
                item={ADMIN_ITEM}
                active={isActive(pathname, ADMIN_ITEM.href)}
                collapsed={sidebar.collapsed}
                side={sidebar.side}
                reduced={reduced}
                animationLevel={animationLevel}
                animationSpeed={animationSpeed}
                hovered={hovered === ADMIN_ITEM.href}
                onHighlight={setHovered}
              />
            </div>
          ) : null}
        </nav>

        <div
          ref={profileRef}
          className="relative flex shrink-0 flex-col gap-1 border-t border-black/[0.06] px-[var(--sidebar-pad-x)] py-[var(--sidebar-pad-x)] dark:border-white/[0.07]"
        >
          <SyncStatus compact collapsed={sidebar.collapsed} />

          {mounted
            ? createPortal(
                <AnimatePresence>
                  {profileOpen ? (
                    <motion.div
                      ref={profileMenuRef}
                      key="sidebar-profile-menu"
                      role="menu"
                      aria-label="Menú de cuenta"
                      initial={reduced ? false : { opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={reduced ? { opacity: 0 } : { opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: reduced ? 0 : 0.14, ease: [0.22, 1, 0.36, 1] }}
                      style={{
                        position: "fixed",
                        bottom: menuPos.bottom,
                        left: menuPos.left,
                        right: menuPos.right,
                        zIndex: 85,
                      }}
                      className="ws-surface w-56 rounded-[10px] border border-black/[0.09] !bg-white/[0.96] p-1.5 shadow-xl backdrop-blur-xl dark:border-white/[0.11] dark:!bg-[#242424]/[0.98]"
                    >
                      <div className="mb-1 border-b border-[var(--ws-border)] px-2 pb-2 pt-1">
                        <p className="truncate text-[12.5px] font-semibold text-foreground">{name}</p>
                        <p className="truncate text-[11px] text-muted-foreground">{email}</p>
                      </div>

                      <div className="mb-1 px-1.5 py-1">
                        <p className="mb-1 px-1 text-[11px] font-medium text-muted-foreground">Tema</p>
                        <div className="grid grid-cols-3 gap-0.5 rounded-[6px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]">
                          {[
                            { id: "light" as const, label: "Claro", Icon: Sun },
                            { id: "dark" as const, label: "Oscuro", Icon: Moon },
                            { id: "system" as const, label: "Auto", Icon: Monitor },
                          ].map(({ id, label, Icon }) => {
                            const selected = theme === id;
                            return (
                              <button
                                key={id}
                                type="button"
                                onClick={() => setTheme(id)}
                                aria-pressed={selected}
                                className={cn(
                                  "flex h-7 items-center justify-center gap-1 rounded-[4px] text-[11px] font-medium transition-colors",
                                  selected
                                    ? "bg-white text-foreground shadow-sm dark:bg-white/[0.14] dark:text-white"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                <Icon className="h-3 w-3 shrink-0" />
                                <span>{label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <Link
                        href="/settings"
                        role="menuitem"
                        onClick={() => setProfileOpen(false)}
                        className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-[12.5px] font-medium text-foreground/90 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                      >
                        <Settings className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.7} />
                        <span>Ajustes</span>
                      </Link>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProfileOpen(false);
                          setBugOpen(true);
                        }}
                        className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-[12.5px] font-medium text-foreground/90 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.07]"
                      >
                        <Bug className="h-3.5 w-3.5 text-muted-foreground" strokeWidth={1.7} />
                        <span>Reportar problema</span>
                      </button>

                      <div className="my-1 border-t border-[var(--ws-border)]" />

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProfileOpen(false);
                          logout();
                        }}
                        className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-[12.5px] font-medium text-rose-600 transition-colors hover:bg-rose-500/10 dark:text-rose-400"
                      >
                        <LogOut className="h-3.5 w-3.5" strokeWidth={1.7} />
                        <span>Cerrar sesión</span>
                      </button>
                    </motion.div>
                  ) : null}
                </AnimatePresence>,
                document.body,
              )
            : null}

          <button
            ref={profileTriggerRef}
            type="button"
            onClick={() => setProfileOpen((prev) => !prev)}
            aria-haspopup="menu"
            aria-expanded={profileOpen}
            aria-label={`Cuenta de ${name}`}
            title={sidebar.collapsed ? name : "Opciones de cuenta"}
            className={cn(
              "flex min-h-[var(--sidebar-item-min-height)] w-full min-w-0 items-center gap-[var(--sidebar-gap)] rounded-[7px] px-[var(--sidebar-item-px)] py-[calc(var(--sidebar-pad-x)*0.55)] text-left transition-colors hover:bg-black/[0.045] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/[0.06]",
              profileOpen && "bg-black/[0.05] dark:bg-white/[0.07]",
              sidebar.collapsed && "justify-center px-0",
            )}
          >
            <span className="flex h-[var(--sidebar-avatar-size)] w-[var(--sidebar-avatar-size)] shrink-0 items-center justify-center rounded-full bg-black/[0.08] text-[length:var(--sidebar-submeta-font-size)] font-semibold text-foreground dark:bg-white/[0.12]">
              {avatarInitials}
            </span>
            {!sidebar.collapsed && (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[length:var(--sidebar-meta-font-size)] font-medium leading-tight text-foreground">
                    {name}
                  </span>
                  <span className="block truncate text-[length:var(--sidebar-submeta-font-size)] leading-tight text-muted-foreground">
                    {email}
                  </span>
                </span>
                <ChevronsUpDown aria-hidden className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              </>
            )}
          </button>

          <BugReportButton hideTrigger open={bugOpen} onOpenChange={setBugOpen} returnFocus={profileTriggerRef} />
        </div>
      </LayoutGroup>
    </aside>
  );
}
