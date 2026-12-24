"use client";

import { Minus, Square, X } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { cn } from "@/lib/utils";

/** Controles solo para la ventana Electron cuyo marco efectivo es personalizado. */
export function WindowControls({ compact = false }: { compact?: boolean }) {
  const { useCustomTitlebar, desktopTitlebar, isDesktop } = usePreferences();
  if (!isDesktop || !(desktopTitlebar?.effectiveCustomTitlebar ?? useCustomTitlebar)) return null;

  const controls = [
    { label: "Minimizar ventana", icon: Minus, action: () => window.autopilotDesktop?.minimize() },
    { label: "Maximizar o restaurar ventana", icon: Square, action: () => window.autopilotDesktop?.toggleMaximize() },
    { label: "Cerrar ventana", icon: X, action: () => window.autopilotDesktop?.close() },
  ];

  return (
    <span className="app-no-drag flex items-center" role="group" aria-label="Controles de ventana">
      {controls.map(({ label, icon: Icon, action }) => (
        <button
          key={label}
          type="button"
          aria-label={label}
          title={label}
          onClick={action}
          className={cn(
            "flex shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-black/10 hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring dark:hover:bg-white/10",
            compact ? "h-7 w-7" : "h-8 w-9",
          )}
        >
          <Icon aria-hidden="true" className="h-3 w-3" strokeWidth={1.5} />
        </button>
      ))}
    </span>
  );
}
