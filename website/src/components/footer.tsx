'use client';

import { useRef } from 'react';
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion';
import { ArrowUpRight, Download } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import type { ReleaseInfo } from '@/lib/releases';

interface FooterProps {
  release: ReleaseInfo;
}

export function Footer({ release }: FooterProps) {
  const ctaRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  const { scrollYProgress } = useScroll({
    target: ctaRef,
    offset: ['start end', 'end end'],
  });

  const smooth = useSpring(scrollYProgress, { stiffness: 120, damping: 24, mass: 0.5 });
  const logoSpread = useTransform(smooth, [0, 1], [0, 9]);

  return (
    <footer className="bg-canvas px-4 pb-10 pt-8 sm:px-6">
      <div className="mx-auto max-w-6xl">
        {/* Monumental Midnight Sapphire closing CTA with scroll-separating F2.2 logo */}
        <motion.div
          ref={ctaRef}
          initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.2 }}
          transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
          className="relative overflow-hidden rounded-[36px] bg-gradient-to-br from-[#07112E] via-[#0B1E4E] to-[#112A6B] px-6 py-16 text-center text-white shadow-[0_40px_100px_-30px_rgba(7,17,46,0.55)] ring-1 ring-white/10 sm:px-12 sm:py-20"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-0 h-[420px] w-[720px] -translate-x-1/2 -translate-y-1/3 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(56,189,248,0.28),rgba(29,94,255,0.18)_45%,transparent_72%)] blur-3xl"
          />

          <div className="relative z-10 flex flex-col items-center">
            <div className="rounded-[28px] shadow-[0_24px_60px_-14px_rgba(34,211,238,0.35)] ring-1 ring-white/15">
              <BrandLogo
                size={108}
                layerSpread={prefersReducedMotion ? undefined : logoSpread}
                ariaLabel="Logo oficial Atlantium"
              />
            </div>

            <h2 className="mt-8 max-w-2xl text-balance text-3xl font-bold tracking-[-0.035em] text-white sm:text-5xl">
              Empieza hoy con todo tu curso bajo control
            </h2>
            <p className="mt-4 max-w-xl text-base leading-relaxed text-sky-100/80 sm:text-lg">
              Gratis para Windows y macOS. Descarga directa de la versión v{release.version} o entra
              directamente desde tu navegador.
            </p>

            <div className="mt-9 flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
              <a
                href="#descargar"
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-white px-7 py-3.5 text-[15px] font-semibold text-sapphire-900 shadow-lg transition-all hover:-translate-y-0.5 hover:bg-sky-50 sm:w-auto"
              >
                <Download className="h-4 w-4 text-cobalt" />
                Descargar Atlantium
              </a>
              <a
                href="https://academicautopilot.vercel.app"
                target="_blank"
                rel="noreferrer"
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-6 py-3.5 text-[15px] font-semibold text-white backdrop-blur-md transition-all hover:-translate-y-0.5 hover:bg-white/15 sm:w-auto"
              >
                Abrir versión web
                <ArrowUpRight className="h-4 w-4 text-sky-200" />
              </a>
            </div>
          </div>
        </motion.div>

        {/* Quiet bottom line */}
        <div className="mt-8 flex flex-col items-center justify-between gap-4 px-2 text-[13px] text-slate-500 sm:flex-row">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={24} className="rounded-[6px]" />
            <span className="font-semibold text-slate-700">Atlantium</span>
            <span className="text-slate-300">·</span>
            <span>© {new Date().getFullYear()}</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-5">
            <a href="#funciones" className="transition-colors hover:text-ink">
              Funciones
            </a>
            <a href="#modulos" className="transition-colors hover:text-ink">
              Módulos
            </a>
            <a href="#descargar" className="transition-colors hover:text-ink">
              Descargar
            </a>
            <a
              href={release.allReleasesUrl}
              target="_blank"
              rel="noreferrer"
              className="transition-colors hover:text-ink"
            >
              Releases
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
}
