'use client';

import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion';
import { ArrowDown, CalendarClock, Download, Timer, Users } from 'lucide-react';
import type { ReleaseInfo } from '@/lib/releases';
import { MediaSlot } from '@/components/media-slot';

type DetectedOs = 'windows' | 'mac';

interface ParallaxHeroProps {
  release: ReleaseInfo;
}

export function ParallaxHero({ release }: ParallaxHeroProps) {
  const [os, setOs] = useState<DetectedOs>('windows');
  const stageRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    const ua = `${navigator.userAgent} ${navigator.platform}`.toLowerCase();
    if (ua.includes('mac')) setOs('mac');
  }, []);

  const { scrollYProgress } = useScroll({
    target: stageRef,
    offset: ['start start', 'end start'],
  });

  const smooth = useSpring(scrollYProgress, { stiffness: 120, damping: 24, mass: 0.45 });

  // 3D desktop window flatten and lift
  const rotateX = useTransform(smooth, [0, 0.55], [14, 0]);
  const scale = useTransform(smooth, [0, 0.55], [0.92, 1]);
  const windowY = useTransform(smooth, [0, 0.55], [24, 0]);

  // Independent parallax layers
  const phoneY = useTransform(smooth, [0, 0.85], [48, -56]);
  const cardLeftTopY = useTransform(smooth, [0, 0.85], [10, -72]);
  const cardLeftBottomY = useTransform(smooth, [0, 0.85], [30, -34]);
  const cardRightTopY = useTransform(smooth, [0, 0.85], [-6, -84]);
  const haloY = useTransform(smooth, [0, 1], [0, 140]);

  const primaryAsset = os === 'mac' ? release.macDmg : release.windows;
  const primaryLabel =
    os === 'mac' ? 'Descargar para macOS (.dmg)' : 'Descargar para Windows (.exe)';
  const altLabel = os === 'mac' ? 'También para Windows (.exe)' : 'También para macOS (.dmg)';

  return (
    <section
      id="inicio"
      ref={stageRef}
      className="relative overflow-x-clip bg-gradient-to-b from-[#07112E] via-[#0A183D] to-[#0D1E4B] px-4 pb-24 pt-28 text-white sm:px-6 md:pt-36 lg:pb-32"
    >
      {/* Ambient midnight sapphire & cyan halos */}
      <motion.div
        aria-hidden="true"
        style={prefersReducedMotion ? undefined : { y: haloY }}
        className="pointer-events-none absolute inset-x-0 top-0 -z-0 h-[960px] overflow-hidden"
      >
        <div className="absolute left-1/2 top-4 h-[560px] w-[960px] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(56,189,248,0.22),rgba(29,94,255,0.24)_38%,transparent_72%)] blur-3xl" />
        <div className="absolute -left-24 top-64 h-[440px] w-[440px] rounded-full bg-[radial-gradient(circle,rgba(34,211,238,0.16),transparent_68%)] blur-3xl" />
        <div className="absolute -right-24 top-48 h-[460px] w-[460px] rounded-full bg-[radial-gradient(circle,rgba(99,102,241,0.22),transparent_68%)] blur-3xl" />
      </motion.div>

      <div className="relative z-10 mx-auto max-w-6xl text-center">
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-[13px] font-medium text-sky-100 shadow-sm backdrop-blur-xl"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-cyanGlow" aria-hidden="true" />
          <span>
            Atlantium v{release.version} · Windows y macOS · Gratis
          </span>
        </motion.div>

        <motion.h1
          initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto mt-7 max-w-4xl text-balance text-[2.65rem] font-bold leading-[1.03] tracking-[-0.04em] text-white sm:text-6xl lg:text-[4.65rem]"
        >
          Tu estudio,
          <br className="hidden sm:block" /> por fin{' '}
          <span className="bg-gradient-to-r from-[#60A5FA] via-[#38BDF8] to-[#93C5FD] bg-clip-text text-transparent">
            en orden
          </span>
        </motion.h1>

        <motion.p
          initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto mt-6 max-w-2xl text-pretty text-base leading-relaxed text-slate-300 sm:text-lg lg:text-[1.16rem]"
        >
          Reúne Inicio, Planificador, Enfoque, Aulas, Biblioteca PDF y Documentos en una sola app
          de escritorio rápida, clara y hecha para estudiantes.
        </motion.p>

        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.22, ease: [0.22, 1, 0.36, 1] }}
          className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row"
        >
          <a
            href={primaryAsset?.url ?? '#descargar'}
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-full bg-cobalt px-7 py-3.5 text-[15px] font-semibold text-white shadow-[0_14px_38px_-10px_rgba(29,94,255,0.65)] transition-all hover:-translate-y-0.5 hover:bg-[#2B6BFF] sm:w-auto"
          >
            <Download className="h-4 w-4" />
            {primaryLabel}
          </a>

          <a
            href="#funciones"
            className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/20 bg-white/10 px-6 py-3.5 text-[15px] font-semibold text-white backdrop-blur-xl transition-all hover:-translate-y-0.5 hover:bg-white/15 sm:w-auto"
          >
            Ver recorrido
            <ArrowDown className="h-4 w-4 text-sky-200" />
          </a>
        </motion.div>

        <motion.p
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.32 }}
          className="mt-4 text-[13px] text-slate-400"
        >
          <a
            href="#descargar"
            className="text-sky-200 underline decoration-sky-400/40 underline-offset-4 transition-colors hover:text-white"
          >
            {altLabel}
          </a>
          <span className="mx-2 text-slate-600">·</span>
          <span>Descarga directa sin pasar por GitHub</span>
          {primaryAsset?.sizeLabel ? (
            <>
              <span className="mx-2 text-slate-600">·</span>
              <span>{primaryAsset.sizeLabel}</span>
            </>
          ) : null}
        </motion.p>
      </div>

      {/* 3D Scroll Parallax Stage with Dark-mode App Capture */}
      <div className="relative z-10 mx-auto mt-14 max-w-6xl lg:mt-20" style={{ perspective: '1400px' }}>
        <motion.div
          style={
            prefersReducedMotion
              ? undefined
              : {
                  rotateX,
                  scale,
                  y: windowY,
                  transformStyle: 'preserve-3d',
                }
          }
          className="relative mx-auto max-w-[1040px]"
        >
          <MediaSlot
            imageSrc="/screenshots/inicio.png"
            alt="Vista real en modo oscuro del panel Inicio de Atlantium"
            title="Atlantium — Inicio"
            variant="dark"
            priority
          />
        </motion.div>

        {/* Floating real dark-mode mobile capture */}
        <motion.div
          style={prefersReducedMotion ? undefined : { y: phoneY }}
          className="pointer-events-none absolute -bottom-12 right-2 z-20 hidden w-[190px] sm:block md:right-4 md:w-[215px] lg:-right-6 lg:w-[235px]"
        >
          <div className="overflow-hidden rounded-[34px] border-[6px] border-slate-800 bg-slate-950 shadow-[0_32px_80px_-20px_rgba(0,0,0,0.8)] ring-1 ring-white/20">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/screenshots/inicio-movil.png"
              alt="Vista real móvil de Atlantium en modo oscuro"
              className="block w-full rounded-[28px] object-cover"
            />
          </div>
        </motion.div>

        {/* Micro-card 1: Next deadline */}
        <motion.div
          style={prefersReducedMotion ? undefined : { y: cardLeftTopY }}
          className="liquid-card-dark pointer-events-none absolute -left-2 top-14 z-20 hidden items-center gap-3 rounded-2xl px-4 py-3 text-left lg:flex xl:-left-10"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/25">
            <CalendarClock className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[12.5px] font-semibold text-white">Próxima entrega · Hoy 19:00</p>
            <p className="text-[11.5px] text-slate-300">Redes de área local</p>
          </div>
        </motion.div>

        {/* Micro-card 2: Pomodoro focus */}
        <motion.div
          style={prefersReducedMotion ? undefined : { y: cardLeftBottomY }}
          className="liquid-card-dark pointer-events-none absolute -bottom-6 left-4 z-20 hidden items-center gap-3 rounded-2xl px-4 py-3 text-left md:flex lg:left-2 xl:-left-6"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/25">
            <Timer className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[12.5px] font-semibold text-white">Sesión Pomodoro · 25:00</p>
            <p className="text-[11.5px] text-slate-300">Enfoque sin distracciones</p>
          </div>
        </motion.div>

        {/* Micro-card 3: Shared classes */}
        <motion.div
          style={prefersReducedMotion ? undefined : { y: cardRightTopY }}
          className="liquid-card-dark pointer-events-none absolute -right-2 top-10 z-20 hidden items-center gap-3 rounded-2xl px-4 py-3 text-left lg:flex xl:-right-10"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/25">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[12.5px] font-semibold text-white">Aulas · Código permanente</p>
            <p className="text-[11.5px] text-slate-300">ASIR 1º · Redes y SO</p>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
