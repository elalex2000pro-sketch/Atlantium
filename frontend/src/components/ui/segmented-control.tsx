"use client";

import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";

import { cn } from "@/lib/utils";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  layoutId: string;
  size?: "sm" | "md";
  ariaLabel?: string;
  className?: string;
}

/**
 * Selector segmentado unificado con relleno activo neutro elevado y layoutId.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  size = "sm",
  ariaLabel,
  className,
}: SegmentedControlProps<T>) {
  const prefersReducedMotion = useReducedMotion();

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    const enabledIndexes = options
      .map((opt, i) => (opt.disabled ? -1 : i))
      .filter((i) => i >= 0);
    if (!enabledIndexes.length) return;
    const pos = enabledIndexes.indexOf(index);
    let nextIndex = -1;
    if (event.key === "ArrowRight") nextIndex = enabledIndexes[(pos + 1) % enabledIndexes.length];
    else if (event.key === "ArrowLeft") nextIndex = enabledIndexes[(pos - 1 + enabledIndexes.length) % enabledIndexes.length];
    else if (event.key === "Home") nextIndex = enabledIndexes[0];
    else if (event.key === "End") nextIndex = enabledIndexes[enabledIndexes.length - 1];
    else return;

    event.preventDefault();
    const target = options[nextIndex];
    onChange(target.value);
    const tablist = event.currentTarget.parentElement;
    window.requestAnimationFrame(() => {
      const buttons = tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      buttons?.[nextIndex]?.focus();
    });
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex shrink-0 items-center rounded-[7px] border border-[var(--ws-border)] bg-black/[0.03] p-0.5 dark:bg-white/[0.04]",
        size === "sm" ? "h-8" : "h-9",
        className,
      )}
    >
      {options.map((option, index) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={option.ariaLabel}
            tabIndex={active ? 0 : -1}
            disabled={option.disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
            className={cn(
              "relative inline-flex h-full items-center justify-center gap-1.5 whitespace-nowrap rounded-[5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-not-allowed disabled:opacity-45",
              size === "sm" ? "px-2.5 text-[12px]" : "px-3 text-[12.5px]",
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
            {option.icon ? <span className="relative z-10 inline-flex shrink-0">{option.icon}</span> : null}
            <span className="relative z-10">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
