"use client";

import { memo } from "react";
import { motion } from "framer-motion";

import { cn } from "@/lib/utils";
import { gradeOverTen, toneForAverage } from "./academics-helpers";

export const ProgressRing = memo(function ProgressRing({
  value,
  size = 64,
  stroke = 5.5,
  allowMotion = true,
  duration = 0.4,
}: {
  value: number | null;
  size?: number;
  stroke?: number;
  allowMotion?: boolean;
  duration?: number;
}) {
  const hasValue = value !== null && Number.isFinite(value);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const percent = hasValue ? Math.max(0, Math.min(100, value)) : 0;
  const targetOffset = circumference - (percent / 100) * circumference;

  return (
    <div
      className="relative inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      aria-label={hasValue ? `Media ${gradeOverTen(value)} sobre 10` : "Sin calificaciones"}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="text-slate-900/[0.08] dark:text-white/[0.11]"
          stroke="currentColor"
        />
        {hasValue && (
          <motion.circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            stroke="currentColor"
            className={toneForAverage(value)}
            strokeDasharray={circumference}
            initial={allowMotion ? { strokeDashoffset: circumference } : false}
            animate={{ strokeDashoffset: targetOffset }}
            transition={
              allowMotion
                ? { duration, ease: [0.22, 1, 0.36, 1] }
                : { duration: 0 }
            }
          />
        )}
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span
          className={cn(
            "font-semibold tabular-nums tracking-[-0.03em]",
            size >= 72 ? "text-[18px]" : "text-[15px]",
            hasValue ? "text-foreground" : "text-muted-foreground/60",
          )}
        >
          {hasValue ? gradeOverTen(value) : "—"}
        </span>
      </span>
    </div>
  );
});
