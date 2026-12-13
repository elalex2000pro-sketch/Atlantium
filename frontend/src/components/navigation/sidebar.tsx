"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { LayoutGroup, useReducedMotion } from "framer-motion";
import { PanelLeftClose, PanelLeftOpen, LogOut } from "lucide-react";
import { Logo } from "@/components/logo";
import { WindowControls } from "@/components/window-controls";
import { ThemeCycleButton } from "@/components/theme-toggle";
import { useSidebarPreferences } from "@/lib/layout-preferences";
import { NAV_GROUPS, SETTINGS_ITEM, isActive } from "@/lib/navigation";
import { usePreferences } from "@/components/preferences-provider";
import { motionAllowed } from "@/lib/interface-preferences";
import { SidebarLink } from "./sidebar-link";
import { cn } from "@/lib/utils";

export function Sidebar({ reduceMotion, logout, name, email }: { reduceMotion: boolean; logout: () => void; name: string; email: string }) {
  const pathname = usePathname();
  const { sidebar, updateSidebar } = useSidebarPreferences();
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
  const [hovered, setHovered] = useState<string | null>(null);
  useEffect(() => setHovered(null), [pathname, sidebar.collapsed]);
  const toggleLabel = sidebar.collapsed ? "Mostrar nombres de la barra" : "Ocultar nombres de la barra";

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
                groupIndex > 0 && <div aria-hidden="true" className="mx-2.5 my-2 border-t border-black/[0.06] dark:border-white/[0.07]" />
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
        </nav>

        <div className="flex shrink-0 flex-col gap-[var(--sidebar-row-gap)] border-t border-black/[0.06] px-[var(--sidebar-pad-x)] py-[var(--sidebar-pad-x)] dark:border-white/[0.07]">
          <div
            className={cn(
              "flex min-h-[var(--sidebar-item-min-height)] items-center gap-[var(--sidebar-gap)] px-[calc(var(--sidebar-pad-x)*0.75)]",
              sidebar.collapsed && "justify-center px-0",
            )}
          >
            <ThemeCycleButton className="h-[var(--sidebar-control-size)] w-[var(--sidebar-control-size)] shrink-0 rounded-[6px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.06]" />
            {!sidebar.collapsed && (
              <span className="truncate text-[length:var(--sidebar-meta-font-size)] text-muted-foreground">
                Tema de la app
              </span>
            )}
          </div>
          <SidebarLink
            item={SETTINGS_ITEM}
            active={isActive(pathname, SETTINGS_ITEM.href)}
            collapsed={sidebar.collapsed}
            side={sidebar.side}
            reduced={reduced}
            animationLevel={animationLevel}
            animationSpeed={animationSpeed}
            hovered={hovered === SETTINGS_ITEM.href}
            onHighlight={setHovered}
          />
          <Link
            href="/settings"
            aria-label={`Perfil de ${name}`}
            title={name}
            className={cn(
              "flex min-h-[var(--sidebar-item-min-height)] min-w-0 items-center gap-[var(--sidebar-gap)] rounded-[7px] px-[var(--sidebar-item-px)] py-[calc(var(--sidebar-pad-x)*0.55)] transition-colors hover:bg-black/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/[0.05]",
              sidebar.collapsed && "justify-center px-0",
            )}
          >
            <span className="flex h-[var(--sidebar-avatar-size)] w-[var(--sidebar-avatar-size)] shrink-0 items-center justify-center rounded-full bg-black/[0.07] text-[length:var(--sidebar-submeta-font-size)] font-semibold text-foreground dark:bg-white/[0.11]">
              {name.slice(0, 2).toUpperCase()}
            </span>
            {!sidebar.collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[length:var(--sidebar-meta-font-size)] font-medium leading-tight text-foreground">{name}</span>
                <span className="block truncate text-[length:var(--sidebar-submeta-font-size)] leading-tight text-muted-foreground">{email}</span>
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={logout}
            aria-label="Cerrar sesión"
            title="Cerrar sesión"
            className={cn(
              "flex min-h-[var(--sidebar-item-min-height)] w-full items-center gap-[var(--sidebar-gap)] rounded-[7px] px-[var(--sidebar-item-px)] py-1 text-[length:var(--sidebar-button-font-size)] text-muted-foreground transition-colors hover:bg-black/[0.04] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/[0.05]",
              sidebar.collapsed && "justify-center px-0",
            )}
          >
            <LogOut aria-hidden="true" className="h-[var(--sidebar-icon-size)] w-[var(--sidebar-icon-size)] shrink-0" strokeWidth={1.65} />
            {!sidebar.collapsed && <span className="truncate">Cerrar sesión</span>}
          </button>
        </div>
      </LayoutGroup>
    </aside>
  );
}
