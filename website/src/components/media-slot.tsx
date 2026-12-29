'use client';

import { useReducedMotion } from 'framer-motion';
import { cn } from '@/lib/utils';

interface MediaSlotProps {
  imageSrc: string;
  videoSrc?: string;
  alt: string;
  title?: string;
  variant?: 'dark' | 'light';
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
  variant = 'dark',
  className,
  imgClassName,
  showChrome = true,
  priority = false,
}: MediaSlotProps) {
  const prefersReducedMotion = useReducedMotion();
  const shouldPlayVideo = Boolean(videoSrc) && !prefersReducedMotion;
  const isDark = variant === 'dark';

  return (
    <div
      className={cn(
        'group relative overflow-hidden rounded-[22px] backdrop-blur-xl',
        isDark
          ? 'border border-white/15 bg-[#0b101a]/95 shadow-[0_36px_95px_-24px_rgba(0,0,0,0.72)] ring-1 ring-white/10'
          : 'border border-white/80 bg-white/85 shadow-glass-lg ring-1 ring-slate-900/[0.06]',
        className
      )}
    >
      {/* Subtle top specular glass gleam */}
      <div
        className={cn(
          'pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent to-transparent',
          isDark ? 'via-sky-200/45 opacity-80' : 'via-white opacity-90'
        )}
      />

      {showChrome && (
        <div
          className={cn(
            'flex h-9 items-center justify-between border-b px-4 backdrop-blur-md',
            isDark
              ? 'border-white/10 bg-[#101622]/90'
              : 'border-slate-200/70 bg-white/80'
          )}
        >
          <div className="flex items-center gap-1.5">
            <span
              className={cn(
                'h-2.5 w-2.5 rounded-full transition-colors group-hover:bg-[#FF5F57]',
                isDark ? 'bg-white/20' : 'bg-slate-300/90'
              )}
            />
            <span
              className={cn(
                'h-2.5 w-2.5 rounded-full transition-colors group-hover:bg-[#FEBC2E]',
                isDark ? 'bg-white/20' : 'bg-slate-300/90'
              )}
            />
            <span
              className={cn(
                'h-2.5 w-2.5 rounded-full transition-colors group-hover:bg-[#28C840]',
                isDark ? 'bg-white/20' : 'bg-slate-300/90'
              )}
            />
          </div>
          <span
            className={cn(
              'text-[11px] font-medium tracking-wide',
              isDark ? 'text-slate-400' : 'text-slate-500'
            )}
          >
            {title}
          </span>
          <div className="w-10" aria-hidden="true" />
        </div>
      )}

      <div
        className={cn(
          'relative aspect-[16/10] w-full overflow-hidden',
          isDark ? 'bg-[#0a0d14]' : 'bg-[#F8FAFC]'
        )}
      >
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
