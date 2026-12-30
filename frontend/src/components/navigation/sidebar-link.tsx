"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import type { NavItem } from "@/lib/navigation";
import type { SidebarSide } from "@/lib/layout-preferences";
import type { AnimationLevel } from "@/components/preferences-provider";
import { APPLE_EASE, animationDuration, motionSpring } from "@/lib/interface-preferences";
import { cn } from "@/lib/utils";

export function SidebarLink({ item, active, collapsed, side, reduced, hovered, onHighlight, animationLevel = "standard", animationSpeed = 100 }: {
  item: NavItem; active: boolean; collapsed: boolean; side: SidebarSide; reduced: boolean;
  hovered: boolean; onHighlight: (href: string | null) => void;
  animationLevel?: AnimationLevel; animationSpeed?: number;
}) {
  const { href, label, icon: Icon } = item;
  const router = useRouter();
  const link = useRef<HTMLAnchorElement>(null);
  const prefetchedRef = useRef(false);
  const tooltipId = useId();
  const [tooltip, setTooltip] = useState<{ top: number; edge: number } | null>(null);
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    if (!collapsed || !hovered) return;
    const dismiss = () => setTooltip(null);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [collapsed, hovered]);
  const triggerPrefetch = () => {
    if (prefetchedRef.current || active) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    prefetchedRef.current = true;
    try {
      router.prefetch(href);
    } catch {
      // Ignora errores transitorios de precarga.
    }
  };
  const show = () => {
    onHighlight(href);
    triggerPrefetch();
    setDismissed(false);
    const rect = link.current?.getBoundingClientRect();
    if (rect) setTooltip({ top: rect.top + rect.height / 2, edge: side === "left" ? rect.right + 16 : innerWidth - rect.left + 16 });
  };
  const hide = () => { setTooltip(null); onHighlight(null); };
  const visible = collapsed && hovered && tooltip && !dismissed;
  return (
    <>
      <Link
        ref={link}
        href={href}
        prefetch={false}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        aria-describedby={visible ? tooltipId : undefined}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
        onKeyDown={(event) => {
          if (event.key === "Escape") setDismissed(true);
        }}
        className={cn(
          "relative flex min-h-[var(--sidebar-item-min-height)] w-full shrink-0 items-center gap-[var(--sidebar-gap)] rounded-[7px] px-[var(--sidebar-item-px)] py-1 text-[length:var(--sidebar-font-size)] leading-snug outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
          collapsed && "justify-center px-0",
          active ? "font-medium text-foreground" : "text-foreground/75 hover:text-foreground",
        )}
      >
        {active && (
          <>
            <motion.span
              aria-hidden="true"
              layoutId="sidebar-active"
              className="absolute inset-0 rounded-[9px] bg-primary/[0.11] shadow-[0_2px_10px_-3px_hsl(var(--primary)/0.28)] ring-1 ring-primary/20 dark:bg-primary/[0.18] dark:ring-primary/35"
              transition={
                reduced
                  ? { duration: 0 }
                  : animationLevel === "ultra"
                    ? motionSpring(380, 28, animationSpeed)
                    : { duration: animationDuration(0.2, animationSpeed), ease: APPLE_EASE }
              }
            />
            <motion.span
              aria-hidden="true"
              layoutId="sidebar-active-bar"
              className={cn(
                "absolute bottom-1.5 top-1.5 w-[3px] rounded-full bg-primary",
                side === "right" ? "right-0.5" : "left-0.5",
              )}
              transition={
                reduced
                  ? { duration: 0 }
                  : animationLevel === "ultra"
                    ? motionSpring(420, 32, animationSpeed)
                    : { duration: animationDuration(0.2, animationSpeed), ease: APPLE_EASE }
              }
            />
          </>
        )}
        <AnimatePresence>
          {hovered && !active && (
            <motion.span
              aria-hidden="true"
              layoutId="sidebar-hover"
              className="absolute inset-0 rounded-[9px] bg-primary/[0.05] dark:bg-white/[0.06]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={
                reduced
                  ? { duration: 0 }
                  : animationLevel === "ultra"
                    ? motionSpring(420, 30, animationSpeed)
                    : { duration: animationDuration(0.14, animationSpeed), ease: APPLE_EASE }
              }
            />
          )}
        </AnimatePresence>
        <Icon
          aria-hidden="true"
          className={cn(
            "relative z-10 h-[var(--sidebar-icon-size)] w-[var(--sidebar-icon-size)] shrink-0 transition-colors",
            active ? "text-primary" : "text-muted-foreground",
          )}
          strokeWidth={active ? 2 : 1.7}
        />
        {!collapsed && <span className={cn("relative z-10 truncate", active && "text-primary")}>{label}</span>}
      </Link>
      {visible &&
        createPortal(
          <span
            id={tooltipId}
            role="tooltip"
            className="pointer-events-none fixed z-[100] -translate-y-1/2 rounded-[7px] border border-border bg-popover px-2.5 py-1.5 text-[12px] font-medium text-popover-foreground shadow-sm"
            style={{ top: tooltip.top, [side === "left" ? "left" : "right"]: tooltip.edge }}
          >
            {label}
          </span>,
          document.body,
        )}
    </>
  );
}
