import { useId, type SVGProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Isotipo oficial de Atlantium (F2.2 · Zafiro Glow).
 *
 * Squircle azul noche/zafiro con tres capas isométricas translúcidas
 * iluminadas en cian y una "A" blanca estilizada con corte diagonal limpio.
 */
export function Logo({ className, ...props }: SVGProps<SVGSVGElement>) {
  const uid = useId().replace(/:/g, "");
  const bgId = `atl-bg-${uid}`;
  const bevelId = `atl-bevel-${uid}`;
  const glowCenterId = `atl-glowC-${uid}`;
  const glowCyanId = `atl-glowCy-${uid}`;
  const plateTopId = `atl-pTop-${uid}`;
  const plateMidId = `atl-pMid-${uid}`;
  const plateBotId = `atl-pBot-${uid}`;
  const rimId = `atl-rim-${uid}`;
  const maskId = `atl-maskA-${uid}`;

  return (
    <svg
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className={cn("shrink-0", className)}
      {...props}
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
        <mask id={maskId}>
          <rect x="-40" y="-40" width="80" height="80" fill="white" />
          <path d="M -22 10.5 L 24 -9.5 L 24 -4.2 L -22 15.8 Z" fill="black" />
        </mask>
      </defs>

      <rect width="128" height="128" rx="30" fill={`url(#${bgId})`} />
      <rect width="128" height="128" rx="30" fill={`url(#${glowCenterId})`} />
      <rect x="1" y="1" width="126" height="126" rx="29" fill="none" stroke={`url(#${bevelId})`} strokeWidth="1.5" />

      <ellipse cx="64" cy="70" rx="34" ry="18" fill={`url(#${glowCyanId})`} opacity="0.65" />

      <g transform="translate(64 81)">
        <g transform="translate(0 3.6) scale(1 0.56) rotate(45)">
          <rect x="-29" y="-29" width="58" height="58" rx="11.5" fill="rgba(14,116,144,0.36)" />
        </g>
        <g transform="scale(1 0.56) rotate(45)">
          <rect x="-29" y="-29" width="58" height="58" rx="11.5" fill={`url(#${plateBotId})`} stroke={`url(#${rimId})`} strokeWidth="1.65" strokeOpacity="0.72" />
        </g>
      </g>

      <ellipse cx="64" cy="63" rx="28" ry="13" fill={`url(#${glowCyanId})`} opacity="0.72" />

      <g transform="translate(64 63)">
        <g transform="translate(0 3.6) scale(1 0.56) rotate(45)">
          <rect x="-29" y="-29" width="58" height="58" rx="11.5" fill="rgba(56,189,248,0.34)" />
        </g>
        <g transform="scale(1 0.56) rotate(45)">
          <rect x="-29" y="-29" width="58" height="58" rx="11.5" fill={`url(#${plateMidId})`} stroke={`url(#${rimId})`} strokeWidth="1.65" strokeOpacity="0.86" />
        </g>
      </g>

      <g transform="translate(64 45)">
        <g transform="translate(0 3.6) scale(1 0.56) rotate(45)">
          <rect x="-29" y="-29" width="58" height="58" rx="11.5" fill="rgba(125,211,252,0.32)" />
        </g>
        <g transform="scale(1 0.56) rotate(45)">
          <rect x="-29" y="-29" width="58" height="58" rx="11.5" fill={`url(#${plateTopId})`} stroke={`url(#${rimId})`} strokeWidth="1.65" strokeOpacity="0.98" />
        </g>
      </g>

      <g transform="translate(64 45.2) scale(1 0.6) rotate(-5)">
        <g mask={`url(#${maskId})`}>
          <path
            d="M -18 18 L -3.5 -19 L 4.6 -19 L 19 18 L 10.2 18 L 7 9.4 L -6.4 9.4 L -9.6 18 Z M -3.9 2.2 L 4.5 2.2 L 0.4 -10 Z"
            fill="#FFFFFF"
            fillRule="evenodd"
          />
        </g>
      </g>
    </svg>
  );
}
