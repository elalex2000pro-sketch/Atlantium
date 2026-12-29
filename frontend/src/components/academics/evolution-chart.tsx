"use client";

import { memo } from "react";
import { motion } from "framer-motion";

import { cn, formatGradeEs } from "@/lib/utils";
import type { EvolutionPoint } from "./academics-helpers";

export const EvolutionChart = memo(function EvolutionChart({
  points,
  color,
  variant = "compact",
  allowMotion = true,
  duration = 0.42,
}: {
  points: EvolutionPoint[];
  color: string;
  variant?: "compact" | "full";
  allowMotion?: boolean;
  duration?: number;
}) {
  if (points.length < 2) return null;

  const isFull = variant === "full";
  const width = isFull ? 420 : 240;
  const height = isFull ? 148 : 48;
  const padLeft = isFull ? 32 : 6;
  const padRight = isFull ? 14 : 6;
  const padTop = isFull ? 12 : 6;
  const padBottom = isFull ? 24 : 6;

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const minScore = Math.min(...points.map((p) => p.scoreTen));
  const minVal = isFull
    ? Math.max(0, Math.floor(Math.min(minScore, 5) - 1))
    : Math.max(0, Math.floor(Math.min(minScore, 5) - 1.5));
  const maxVal = 10;
  const span = Math.max(1, maxVal - minVal);

  const coords = points.map((point, index) => {
    const x = padLeft + (points.length === 1 ? plotW / 2 : (index / (points.length - 1)) * plotW);
    const y = padTop + plotH - ((point.scoreTen - minVal) / span) * plotH;
    return { ...point, x, y };
  });

  const linePath = coords
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`;

  const passY = padTop + plotH - ((5 - minVal) / span) * plotH;
  const showPassLine = 5 >= minVal && 5 <= maxVal;

  const yTicks = isFull
    ? [maxVal, Number(((maxVal + minVal) / 2).toFixed(1)), minVal]
    : [];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn("w-full overflow-visible", isFull ? "h-[148px]" : "h-12")}
      role="img"
      aria-label={`Evolución de calificaciones (${points.length} evaluaciones)`}
    >
      {isFull &&
        yTicks.map((tick) => {
          const y = padTop + plotH - ((tick - minVal) / span) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padLeft}
                x2={width - padRight}
                y1={y}
                y2={y}
                className="stroke-slate-900/[0.07] dark:stroke-white/[0.08]"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[9.5px] tabular-nums dark:fill-white/40"
              >
                {formatGradeEs(tick, 1)}
              </text>
            </g>
          );
        })}

      {showPassLine ? (
        <line
          x1={padLeft}
          x2={width - padRight}
          y1={passY}
          y2={passY}
          strokeDasharray="3 3"
          className="stroke-foreground/20 dark:stroke-white/20"
          strokeWidth="1"
        />
      ) : null}

      <path d={areaPath} fill={color} fillOpacity={0.09} />

      <motion.path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth={isFull ? 2 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={allowMotion ? { pathLength: 0, opacity: 0.4 } : false}
        animate={{ pathLength: 1, opacity: 1 }}
        transition={
          allowMotion
            ? { duration, ease: [0.22, 1, 0.36, 1] }
            : { duration: 0 }
        }
      />

      {coords.map((pt, index) => (
        <g key={pt.id}>
          <circle
            cx={pt.x}
            cy={pt.y}
            r={isFull ? 3.5 : 2.5}
            fill={color}
            className="stroke-white dark:stroke-[#191919]"
            strokeWidth={isFull ? 1.5 : 1}
          >
            <title>{`${pt.title}: ${formatGradeEs(pt.scoreTen, 1)}/10 (${pt.dateLabel})`}</title>
          </circle>
          {isFull && (coords.length <= 8 || index === 0 || index === coords.length - 1 || index % Math.ceil(coords.length / 6) === 0) && (
            <text
              x={pt.x}
              y={height - 6}
              textAnchor="middle"
              className="fill-slate-400 text-[9px] tabular-nums dark:fill-white/40"
            >
              {`E${index + 1}`}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
});
