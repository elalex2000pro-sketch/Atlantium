import type { SVGProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Isotipo de MiiBoo.
 *
 * Flor geométrica de seis pétalos alrededor de un hexágono, trazada en SVG
 * puro sin fondo ni dependencias para adaptarse al rail, la cabecera y el login.
 */
export function Logo({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0", className)}
      {...props}
    >
      <g
        transform="translate(32 32) scale(0.92) translate(-32 -32)"
        stroke="var(--ws-brand-mark, #2383e2)"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M42 32L37 40.66L27 40.66L22 32L27 23.34L37 23.34Z" />
        <path d="M27 23.34C23.8 16 26 9.6 32 5.6C38 9.6 40.2 16 37 23.34" />
        <path d="M27 23.34C23.8 16 26 9.6 32 5.6C38 9.6 40.2 16 37 23.34" transform="rotate(60 32 32)" />
        <path d="M27 23.34C23.8 16 26 9.6 32 5.6C38 9.6 40.2 16 37 23.34" transform="rotate(120 32 32)" />
        <path d="M27 23.34C23.8 16 26 9.6 32 5.6C38 9.6 40.2 16 37 23.34" transform="rotate(180 32 32)" />
        <path d="M27 23.34C23.8 16 26 9.6 32 5.6C38 9.6 40.2 16 37 23.34" transform="rotate(240 32 32)" />
        <path d="M27 23.34C23.8 16 26 9.6 32 5.6C38 9.6 40.2 16 37 23.34" transform="rotate(300 32 32)" />
      </g>
    </svg>
  );
}
