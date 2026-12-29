'use client';

import { useId } from 'react';
import { motion, useMotionValue, useTransform, type MotionValue } from 'framer-motion';
import { cn } from '@/lib/utils';

interface BrandLogoProps {
  size?: number;
  className?: string;
  layerSpread?: MotionValue<number>;
  ariaLabel?: string;
}

export function BrandLogo({
  size = 40,
  className,
  layerSpread,
  ariaLabel = 'Atlantium',
}: BrandLogoProps) {
  const uid = useId().replace(/:/g, '');
  const zero = useMotionValue(0);
  const spread = layerSpread ?? zero;
  const topOffset = useTransform(spread, (v) => -v);
  const bottomOffset = useTransform(spread, (v) => v);

  const bgId = `bg-${uid}`;
  const bevelId = `bevel-${uid}`;
  const glowCenterId = `glowC-${uid}`;
  const glowCyanId = `glowCy-${uid}`;
  const plateTopId = `pTop-${uid}`;
  const plateMidId = `pMid-${uid}`;
  const plateBotId = `pBot-${uid}`;
  const rimId = `rim-${uid}`;
  const maskId = `maskA-${uid}`;

  const renderPlate = (fillId: string, y: number, edgeOpacity: number, lipFill: string) => (
    <g transform={`translate(64 ${y})`}>
      {/* Glass slab thickness lip */}
      <g transform="translate(0 3.6) scale(1 0.56) rotate(45)">
        <rect x="-29" y="-29" width="58" height="58" rx="11.5" fill={lipFill} />
      </g>
      {/* Top translucent surface */}
      <g transform="scale(1 0.56) rotate(45)">
        <rect
          x="-29"
          y="-29"
          width="58"
          height="58"
          rx="11.5"
          fill={`url(#${fillId})`}
          stroke={`url(#${rimId})`}
          strokeWidth="1.65"
          strokeOpacity={edgeOpacity}
        />
      </g>
    </g>
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      role="img"
      aria-label={ariaLabel}
      className={cn('shrink-0 select-none', className)}
    >
      <defs>
        <linearGradient id={bgId} x1="18" y1="8" x2="112" y2="122" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#143279" />
          <stop offset="48%" stopColor="#0B1B46" />
          <stop offset="100%" stopColor="#050D24" />
        </linearGradient>

        <linearGradient id={bevelId} x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.45" />
          <stop offset="50%" stopColor="#38BDF8" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#1E3A8A" stopOpacity="0.35" />
        </linearGradient>

        <radialGradient id={glowCenterId} cx="50%" cy="46%" r="48%">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.42" />
          <stop offset="48%" stopColor="#1D5EFF" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#0A1638" stopOpacity="0" />
        </radialGradient>

        <radialGradient id={glowCyanId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#67E8F9" stopOpacity="0.92" />
          <stop offset="45%" stopColor="#22D3EE" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0" />
        </radialGradient>

        <linearGradient id={plateTopId} x1="-29" y1="-29" x2="29" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#BAE6FD" stopOpacity="0.48" />
          <stop offset="52%" stopColor="#38BDF8" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.26" />
        </linearGradient>

        <linearGradient id={plateMidId} x1="-29" y1="-29" x2="29" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#67E8F9" stopOpacity="0.52" />
          <stop offset="55%" stopColor="#0EA5E9" stopOpacity="0.32" />
          <stop offset="100%" stopColor="#1E40AF" stopOpacity="0.24" />
        </linearGradient>

        <linearGradient id={plateBotId} x1="-29" y1="-29" x2="29" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.34" />
          <stop offset="60%" stopColor="#1D4ED8" stopOpacity="0.26" />
          <stop offset="100%" stopColor="#0F172A" stopOpacity="0.4" />
        </linearGradient>

        <linearGradient id={rimId} x1="-29" y1="-29" x2="29" y2="29" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.96" />
          <stop offset="45%" stopColor="#7DD3FC" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#E0F2FE" stopOpacity="0.55" />
        </linearGradient>

        {/* Clean diagonal slash mask for the stylized white "A" */}
        <mask id={maskId}>
          <rect x="-40" y="-40" width="80" height="80" fill="white" />
          <path
            d="M -22 10.5 L 24 -9.5 L 24 -4.2 L -22 15.8 Z"
            fill="black"
          />
        </mask>
      </defs>

      {/* Squircle Midnight Sapphire Base */}
      <rect width="128" height="128" rx="30" fill={`url(#${bgId})`} />
      <rect width="128" height="128" rx="30" fill={`url(#${glowCenterId})`} />
      <rect
        x="1"
        y="1"
        width="126"
        height="126"
        rx="29"
        fill="none"
        stroke={`url(#${bevelId})`}
        strokeWidth="1.5"
      />

      {/* Ambient cyan refraction glow between glass slabs */}
      <ellipse cx="64" cy="70" rx="34" ry="18" fill={`url(#${glowCyanId})`} opacity="0.65" />

      {/* Bottom Layer */}
      {layerSpread ? (
        <motion.g style={{ y: bottomOffset }}>
          {renderPlate(plateBotId, 81, 0.72, 'rgba(14, 116, 144, 0.36)')}
        </motion.g>
      ) : (
        renderPlate(plateBotId, 81, 0.72, 'rgba(14, 116, 144, 0.36)')
      )}

      {/* Inner core light glow */}
      <ellipse cx="64" cy="63" rx="28" ry="13" fill={`url(#${glowCyanId})`} opacity="0.72" />

      {/* Middle Layer */}
      {renderPlate(plateMidId, 63, 0.86, 'rgba(56, 189, 248, 0.34)')}

      {/* Top Layer + Integrated Stylized White "A" with Diagonal Slash */}
      {layerSpread ? (
        <motion.g style={{ y: topOffset }}>
          {renderPlate(plateTopId, 45, 0.98, 'rgba(125, 211, 252, 0.32)')}
          <g transform="translate(64 45.2) scale(1 0.6) rotate(-5)">
            <g mask={`url(#${maskId})`}>
              <path
                d="M -18 18 L -3.5 -19 L 4.6 -19 L 19 18 L 10.2 18 L 7 9.4 L -6.4 9.4 L -9.6 18 Z M -3.9 2.2 L 4.5 2.2 L 0.4 -10 Z"
                fill="#FFFFFF"
                fillRule="evenodd"
              />
            </g>
          </g>
        </motion.g>
      ) : (
        <g>
          {renderPlate(plateTopId, 45, 0.98, 'rgba(125, 211, 252, 0.32)')}
          <g transform="translate(64 45.2) scale(1 0.6) rotate(-5)">
            <g mask={`url(#${maskId})`}>
              <path
                d="M -18 18 L -3.5 -19 L 4.6 -19 L 19 18 L 10.2 18 L 7 9.4 L -6.4 9.4 L -9.6 18 Z M -3.9 2.2 L 4.5 2.2 L 0.4 -10 Z"
                fill="#FFFFFF"
                fillRule="evenodd"
              />
            </g>
          </g>
        </g>
      )}
    </svg>
  );
}
