"use client";

import { MODES, type StudioMode } from "@/lib/studio";
import { cn } from "@/lib/utils";

export function ModeTabs({
  mode,
  onChange,
}: {
  mode: StudioMode;
  onChange: (mode: StudioMode) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Herramientas de IA Studio"
      className="inline-flex items-center gap-1 rounded-lg border border-[color:var(--studio-edge)] bg-[color:var(--studio-canvas)] p-0.5"
    >
      {MODES.map(({ id, label, shortLabel, icon: Icon, hint }) => {
        const active = mode === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={active}
            title={hint}
            onClick={() => onChange(id)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors",
              active
                ? "bg-[color:var(--studio-control)] text-[color:var(--studio-ink)] shadow-sm"
                : "text-[color:var(--studio-ink-muted)] hover:text-[color:var(--studio-ink)]",
            )}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
            <span className="hidden sm:inline">{label}</span>
            <span className="sm:hidden">{shortLabel}</span>
          </button>
        );
      })}
    </div>
  );
}
