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
import { SidebarLink } from "./sidebar-link";
import { cn } from "@/lib/utils";

export function Sidebar({ reduceMotion, logout, name, email }: { reduceMotion: boolean; logout: () => void; name: string; email: string }) {
  const pathname = usePathname();
  const { sidebar, updateSidebar } = useSidebarPreferences();
  const systemReduced = useReducedMotion();
  const reduced = reduceMotion || Boolean(systemReduced);
  const [hovered, setHovered] = useState<string | null>(null);
  useEffect(() => setHovered(null), [pathname, sidebar.collapsed]);
  const toggleLabel = sidebar.collapsed ? "Mostrar nombres de la barra" : "Ocultar nombres de la barra";

  return (
    <aside
      aria-label="Barra lateral"
      data-collapsed={sidebar.collapsed}
      data-side={sidebar.side}
      style={{ transitionProperty: "width", transitionDuration: reduced ? "0s" : "var(--duration-ultra)" }}
      className={cn(
        "app-glass !sticky top-0 hidden h-dvh shrink-0 flex-col !rounded-none !border-y-0 !shadow-none text-foreground md:flex",
        "[--v18-card-bg:rgb(247_246_243_/_0.9)] dark:[--v18-card-bg:rgb(32_32_32_/_0.92)]",
        sidebar.side === "right"
          ? "!border-r-0 border-l border-black/[0.06] dark:border-white/[0.07]"
          : "!border-l-0 border-r border-black/[0.06] dark:border-white/[0.07]",
        sidebar.collapsed ? "w-[64px]" : "w-[232px]",
      )}
    >
      <div
        className={cn(
          "app-drag flex shrink-0 items-center",
          sidebar.collapsed ? "h-9 justify-center px-1 pt-2 [&>span]:gap-0" : "h-8 justify-start px-3.5 pt-2",
        )}
      >
        <WindowControls compact />
      </div>

      <div className={cn("flex shrink-0 items-center justify-between gap-1.5 px-3 pb-2 pt-1", sidebar.collapsed && "flex-col px-2")}>
        <Link
          href="/"
          aria-label="Atlantium · Inicio"
          className={cn(
            "flex min-w-0 items-center gap-2 rounded-[7px] py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
            sidebar.collapsed ? "justify-center px-1" : "flex-1 px-1",
          )}
        >
          <Logo className="h-[22px] w-[22px]" />
          {!sidebar.collapsed && (
            <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-foreground">
              Atlantium
            </span>
          )}
        </Link>
        <button
          type="button"
          onClick={() => updateSidebar({ collapsed: !sidebar.collapsed })}
          aria-label={toggleLabel}
          title={toggleLabel}
          aria-expanded={!sidebar.collapsed}
          aria-controls="desktop-navigation"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/[0.06]"
        >
          {sidebar.collapsed ? <PanelLeftOpen className="h-4 w-4" strokeWidth={1.7} /> : <PanelLeftClose className="h-4 w-4" strokeWidth={1.7} />}
        </button>
      </div>

      <LayoutGroup id="desktop-sidebar">
        <nav
          id="desktop-navigation"
          aria-label="Navegación principal"
          className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
          onMouseLeave={() => setHovered(null)}
        >
          {NAV_GROUPS.map((group, groupIndex) => (
            <div key={group.label} className={cn(groupIndex === 0 ? "mt-1" : "mt-4", "space-y-0.5")}>
              {!sidebar.collapsed ? (
                <p className="px-2.5 pb-1 text-[11.5px] font-medium text-muted-foreground/85">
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
                  hovered={hovered === item.href}
                  onHighlight={setHovered}
                />
              ))}
            </div>
          ))}
        </nav>

        <div className="shrink-0 space-y-0.5 border-t border-black/[0.06] px-2 py-2 dark:border-white/[0.07]">
          <div className={cn("flex h-8 items-center gap-2.5 px-1.5", sidebar.collapsed && "justify-center px-0")}>
            <ThemeCycleButton className="h-7 w-7 shrink-0 rounded-[6px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.06]" />
            {!sidebar.collapsed && <span className="truncate text-[12.5px] text-muted-foreground">Tema de la app</span>}
          </div>
          <SidebarLink
            item={SETTINGS_ITEM}
            active={isActive(pathname, SETTINGS_ITEM.href)}
            collapsed={sidebar.collapsed}
            side={sidebar.side}
            reduced={reduced}
            hovered={hovered === SETTINGS_ITEM.href}
            onHighlight={setHovered}
          />
          <Link
            href="/settings"
            aria-label={`Perfil de ${name}`}
            title={name}
            className={cn(
              "flex min-w-0 items-center gap-2.5 rounded-[7px] px-2 py-1.5 transition-colors hover:bg-black/[0.04] focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/[0.05]",
              sidebar.collapsed && "justify-center px-0",
            )}
          >
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black/[0.07] text-[10.5px] font-semibold text-foreground dark:bg-white/[0.11]">
              {name.slice(0, 2).toUpperCase()}
            </span>
            {!sidebar.collapsed && (
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium leading-tight text-foreground">{name}</span>
                <span className="block truncate text-[11px] leading-tight text-muted-foreground">{email}</span>
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={logout}
            aria-label="Cerrar sesión"
            title="Cerrar sesión"
            className={cn(
              "flex h-8 w-full items-center gap-2.5 rounded-[7px] px-2.5 text-[13px] text-muted-foreground transition-colors hover:bg-black/[0.04] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/[0.05]",
              sidebar.collapsed && "justify-center px-0",
            )}
          >
            <LogOut aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.65} />
            {!sidebar.collapsed && "Cerrar sesión"}
          </button>
        </div>
      </LayoutGroup>
    </aside>
  );
}
