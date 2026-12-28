'use client';

import { useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface MediaSlotProps {
  imageSrc: string;
  videoSrc?: string;
  alt: string;
  title?: string;
  className?: string;
  imgClassName?: string;
  showChrome?: boolean;
  priority?: boolean;
}

export function MediaSlot({
  imageSrc,
  videoSrc,
  alt,
  title = 'Atlantium',
  className,
  imgClassName,
  showChrome = true,
  priority = false,
}: MediaSlotProps) {
  const prefersReducedMotion = useReducedMotion();
  const shouldPlayVideo = Boolean(videoSrc) && !prefersReducedMotion;

  return (
    <div
      className={cn(
        'group relative overflow-hidden rounded-[22px] border border-white/80 bg-white/85 shadow-glass-lg ring-1 ring-slate-900/[0.06] backdrop-blur-xl',
        className
      )}
    >
      {/* Subtle top specular glass gleam */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-white to-transparent opacity-90" />

      {showChrome && (
        <div className="flex h-9 items-center justify-between border-b border-slate-200/70 bg-white/80 px-4 backdrop-blur-md">
          <div className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300/90 transition-colors group-hover:bg-[#FF5F57]" />
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300/90 transition-colors group-hover:bg-[#FEBC2E]" />
            <span className="h-2.5 w-2.5 rounded-full bg-slate-300/90 transition-colors group-hover:bg-[#28C840]" />
          </div>
          <span className="text-[11px] font-medium tracking-wide text-slate-400">{title}</span>
          <div className="w-10" aria-hidden="true" />
        </div>
      )}

      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#F8FAFC]">
        {shouldPlayVideo ? (
          <video
            src={videoSrc}
            poster={imageSrc}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            aria-label={alt}
            className={cn('h-full w-full object-cover object-top', imgClassName)}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={imageSrc}
            alt={alt}
            loading={priority ? 'eager' : 'lazy'}
            decoding={priority ? 'sync' : 'async'}
            className={cn('h-full w-full object-cover object-top', imgClassName)}
          />
        )}
      </div>
    </div>
  );
}
