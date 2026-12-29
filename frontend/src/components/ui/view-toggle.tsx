"use client";

import { motion, useReducedMotion } from "framer-motion";
import { LayoutGrid, List } from "lucide-react";

import { cn } from "@/lib/utils";

export interface ViewToggleProps {
  value: "grid" | "list";
  onChange: (value: "grid" | "list") => void;
  showLabels?: boolean;
  ariaLabel?: string;
  layoutId?: string;
  className?: string;
}

const OPTIONS = [
  { value: "grid" as const, label: "Cuadrícula", icon: LayoutGrid },
  { value: "list" as const, label: "Lista", icon: List },
];

/**
 * Conmutador único Cuadrícula / Lista con indicador neutro elevado
 * que nunca compite visualmente con la acción primaria.
 */
export function ViewToggle({
  value,
  onChange,
  showLabels = false,
  ariaLabel = "Modo de vista",
  layoutId = "shared-view-toggle",
  className,
}: ViewToggleProps) {
  const prefersReducedMotion = useReducedMotion();

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex shrink-0 items-stretch rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]",
        className,
      )}
    >
      {OPTIONS.map((option) => {
        const Icon = option.icon;
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            aria-label={option.label}
            title={option.label}
            onClick={() => onChange(option.value)}
            className={cn(
              "relative inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[5px] text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 md:min-h-[26px]",
              showLabels ? "px-2.5" : "w-7",
              active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {active ? (
              <motion.span
                layoutId={prefersReducedMotion ? undefined : layoutId}
                transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 rounded-[5px] bg-white shadow-sm ring-1 ring-black/[0.05] dark:bg-white/[0.13] dark:ring-white/[0.06]"
              />
            ) : null}
            <Icon aria-hidden className="relative z-10 h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
            {showLabels ? <span className="relative z-10 whitespace-nowrap">{option.label}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
