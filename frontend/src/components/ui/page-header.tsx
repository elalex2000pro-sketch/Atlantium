import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface PageHeaderProps {
  eyebrow?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  className?: string;
  headingLevel?: "h1" | "h2";
}

/**
 * Plantilla única de cabecera para mantener alineados margen izquierdo,
 * escala tipográfica y eje vertical al navegar entre secciones.
 */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  badge,
  actions,
  className,
  headingLevel = "h1",
}: PageHeaderProps) {
  const Heading = headingLevel;
  return (
    <header
      className={cn(
        "flex flex-col gap-3 border-b border-[var(--ws-border)] pb-4 sm:flex-row sm:items-end sm:justify-between sm:gap-4",
        className,
      )}
    >
      <div className="min-w-0 flex-1 space-y-1">
        {eyebrow ? (
          <div className="text-[12px] font-medium text-muted-foreground">{eyebrow}</div>
        ) : null}
        <div className="flex flex-wrap items-center gap-2.5">
          <Heading
            className={cn(
              "min-w-0 font-semibold leading-[1.15] tracking-[-0.025em] text-foreground",
              headingLevel === "h1" ? "text-[26px] sm:text-[28px]" : "text-[20px] sm:text-[22px]",
            )}
          >
            {title}
          </Heading>
          {badge}
        </div>
        {subtitle ? (
          <p className="text-[13px] leading-snug text-muted-foreground">{subtitle}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex min-w-0 max-w-full shrink-0 flex-wrap items-center gap-2 sm:justify-end">{actions}</div>
      ) : null}
    </header>
  );
}
