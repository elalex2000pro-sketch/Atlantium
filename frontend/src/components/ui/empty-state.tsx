import type { DragEventHandler, ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
  secondaryAction?: ReactNode;
  variant?: "default" | "dropzone";
  dragging?: boolean;
  onDragOver?: DragEventHandler<HTMLDivElement>;
  onDragLeave?: DragEventHandler<HTMLDivElement>;
  onDrop?: DragEventHandler<HTMLDivElement>;
  className?: string;
}

/**
 * Estado vacío centrado y discreto, con variante interactiva para arrastrar y soltar.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  secondaryAction,
  variant = "default",
  dragging = false,
  onDragOver,
  onDragLeave,
  onDrop,
  className,
}: EmptyStateProps) {
  const isDropzone = variant === "dropzone";
  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        "flex flex-col items-center justify-center rounded-[12px] px-6 py-12 text-center transition-colors",
        isDropzone
          ? dragging
            ? "border border-dashed border-primary bg-primary/[0.05]"
            : "border border-dashed border-[var(--ws-border)] bg-black/[0.015] hover:border-foreground/20 dark:bg-white/[0.015] dark:hover:border-white/20"
          : "border border-[var(--ws-border)] bg-black/[0.01] dark:bg-white/[0.01]",
        className,
      )}
    >
      {icon ? (
        <div
          className={cn(
            "mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--ws-border)] bg-background/70 text-muted-foreground dark:bg-white/[0.04]",
            dragging && "border-primary/40 text-primary",
          )}
        >
          {icon}
        </div>
      ) : null}
      <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">{title}</h2>
      {description ? (
        <p className="mt-1 max-w-md text-[12.5px] leading-relaxed text-muted-foreground">
          {description}
        </p>
      ) : null}
      {(action || secondaryAction) ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {action}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}
