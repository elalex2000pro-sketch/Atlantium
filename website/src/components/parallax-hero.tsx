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
      className="relative overflow-x-clip px-4 pb-20 pt-28 sm:px-6 md:pt-36 lg:pb-28"
    >
      {/* Ambient Liquid Glass aurora halos */}
      <motion.div
        aria-hidden="true"
        style={prefersReducedMotion ? undefined : { y: haloY }}
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[920px] overflow-hidden"
      >
        <div className="absolute left-1/2 top-8 h-[560px] w-[900px] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(29,94,255,0.16),rgba(56,189,248,0.11)_42%,transparent_72%)] blur-3xl" />
        <div className="absolute -left-24 top-56 h-[420px] w-[420px] rounded-full bg-[radial-gradient(circle,rgba(56,189,248,0.16),transparent_68%)] blur-3xl" />
        <div className="absolute -right-20 top-40 h-[460px] w-[460px] rounded-full bg-[radial-gradient(circle,rgba(99,102,241,0.14),transparent_68%)] blur-3xl" />
      </motion.div>

      <div className="mx-auto max-w-6xl text-center">
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
          className="inline-flex items-center gap-2 rounded-full border border-white/85 bg-white/70 px-4 py-1.5 text-[13px] font-medium text-slate-600 shadow-sm backdrop-blur-xl ring-1 ring-slate-900/[0.04]"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-cobalt" aria-hidden="true" />
          <span>
            Atlantium v{release.version} · Windows y macOS · Gratis
          </span>
        </motion.div>

        <motion.h1
          initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.06, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto mt-7 max-w-4xl text-balance text-[2.65rem] font-bold leading-[1.03] tracking-[-0.04em] text-ink sm:text-6xl lg:text-[4.65rem]"
        >
          Tu estudio,
          <br className="hidden sm:block" /> por fin <span className="text-cobalt">en orden</span>
        </motion.h1>

        <motion.p
          initial={prefersReducedMotion ? false : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
          className="mx-auto mt-6 max-w-2xl text-pretty text-base leading-relaxed text-slate-600 sm:text-lg lg:text-[1.16rem]"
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
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-full bg-cobalt px-7 py-3.5 text-[15px] font-semibold text-white shadow-cobalt transition-all hover:-translate-y-0.5 hover:bg-cobalt-dark sm:w-auto"
          >
            <Download className="h-4 w-4" />
            {primaryLabel}
          </a>

          <a
            href="#funciones"
            className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-white/85 bg-white/75 px-6 py-3.5 text-[15px] font-semibold text-slate-700 shadow-sm ring-1 ring-slate-900/[0.06] backdrop-blur-xl transition-all hover:-translate-y-0.5 hover:bg-white hover:text-ink sm:w-auto"
          >
            Ver recorrido
            <ArrowDown className="h-4 w-4 text-slate-400" />
          </a>
        </motion.div>

        <motion.p
          initial={prefersReducedMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.6, delay: 0.32 }}
          className="mt-4 text-[13px] text-slate-500"
        >
          <a href="#descargar" className="underline decoration-slate-300 underline-offset-4 transition-colors hover:text-ink">
            {altLabel}
          </a>
          <span className="mx-2 text-slate-300">·</span>
          <span>Descarga directa sin pasar por GitHub</span>
          {primaryAsset?.sizeLabel ? (
            <>
              <span className="mx-2 text-slate-300">·</span>
              <span>{primaryAsset.sizeLabel}</span>
            </>
          ) : null}
        </motion.p>
      </div>

      {/* 3D Scroll Parallax Stage */}
      <div className="relative mx-auto mt-14 max-w-6xl lg:mt-20" style={{ perspective: '1400px' }}>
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
            alt="Vista real del panel Inicio de Atlantium con próximas fechas, tareas pendientes, agenda de hoy y temporizador Pomodoro"
            title="Atlantium — Inicio"
            priority
          />
        </motion.div>

        {/* Floating real mobile capture */}
        <motion.div
          style={prefersReducedMotion ? undefined : { y: phoneY }}
          className="pointer-events-none absolute -bottom-12 right-2 z-20 hidden w-[190px] sm:block md:right-4 md:w-[215px] lg:-right-6 lg:w-[235px]"
        >
          <div className="overflow-hidden rounded-[34px] border-[6px] border-slate-900 bg-slate-900 shadow-[0_32px_80px_-20px_rgba(10,22,56,0.4)] ring-1 ring-white/25">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/screenshots/inicio-movil.png"
              alt="Vista real móvil de Atlantium"
              className="block w-full rounded-[28px] object-cover"
            />
          </div>
        </motion.div>

        {/* Micro-card 1: Next deadline */}
        <motion.div
          style={prefersReducedMotion ? undefined : { y: cardLeftTopY }}
          className="liquid-card pointer-events-none absolute -left-2 top-14 z-20 hidden items-center gap-3 rounded-2xl px-4 py-3 text-left lg:flex xl:-left-10"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-50 text-rose-600 ring-1 ring-rose-100">
            <CalendarClock className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[12.5px] font-semibold text-ink">Próxima entrega · Hoy 19:00</p>
            <p className="text-[11.5px] text-slate-500">Redes de área local</p>
          </div>
        </motion.div>

        {/* Micro-card 2: Pomodoro focus */}
        <motion.div
          style={prefersReducedMotion ? undefined : { y: cardLeftBottomY }}
          className="liquid-card pointer-events-none absolute -bottom-6 left-4 z-20 hidden items-center gap-3 rounded-2xl px-4 py-3 text-left md:flex lg:left-2 xl:-left-6"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cobalt-soft text-cobalt ring-1 ring-cobalt/15">
            <Timer className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[12.5px] font-semibold text-ink">Sesión Pomodoro · 25:00</p>
            <p className="text-[11.5px] text-slate-500">Enfoque sin distracciones</p>
          </div>
        </motion.div>

        {/* Micro-card 3: Shared classes */}
        <motion.div
          style={prefersReducedMotion ? undefined : { y: cardRightTopY }}
          className="liquid-card pointer-events-none absolute -right-2 top-10 z-20 hidden items-center gap-3 rounded-2xl px-4 py-3 text-left lg:flex xl:-right-10"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-100">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <p className="text-[12.5px] font-semibold text-ink">Aulas · Código permanente</p>
            <p className="text-[11.5px] text-slate-500">ASIR 1º · Redes y SO</p>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
