'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  ArrowUpRight,
  CheckCircle2,
  Download,
  Laptop,
  Monitor,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { ReleaseInfo } from '@/lib/releases';
import { cn } from '@/lib/utils';

type OsKey = 'windows' | 'mac';

interface DownloadHubProps {
  release: ReleaseInfo;
}

const INSTALL_STEPS: Record<OsKey, { title: string; detail: string }[]> = {
  windows: [
    {
      title: 'Descarga el instalador',
      detail: 'Pulsa el botón superior para bajar el archivo .exe directamente a tu PC.',
    },
    {
      title: 'Acepta el aviso de SmartScreen',
      detail:
        'Al ser una app sin firma comercial, Windows puede mostrar un aviso azul. Pulsa «Más información» → «Ejecutar de todas formas».',
    },
    {
      title: 'Inicia sesión y empieza',
      detail:
        'En unos segundos tendrás Atlantium en el escritorio, listo para sincronizar tus tareas y estudiar.',
    },
  ],
  mac: [
    {
      title: 'Abre el archivo .dmg',
      detail: 'Descarga el instalador y arrastra el icono de Atlantium a tu carpeta Aplicaciones.',
    },
    {
      title: 'Permite la primera apertura',
      detail:
        'Como aún no está notarizada por Apple, haz clic derecho sobre la app → «Abrir» la primera vez.',
    },
    {
      title: 'Listo para todo el curso',
      detail:
        'Compatible con Mac Intel y con Apple Silicon (M1–M4) funcionando de forma fluida mediante Rosetta.',
    },
  ],
};

export function DownloadHub({ release }: DownloadHubProps) {
  const [detectedOs, setDetectedOs] = useState<OsKey>('windows');
  const [guideTab, setGuideTab] = useState<OsKey>('windows');
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    const ua = `${navigator.userAgent} ${navigator.platform}`.toLowerCase();
    if (ua.includes('mac')) {
      setDetectedOs('mac');
      setGuideTab('mac');
    }
  }, []);

  return (
    <section
      id="descargar"
      className="relative bg-gradient-to-b from-[#07112E] via-[#09163A] to-[#0B1C47] px-4 py-24 text-white sm:px-6 lg:py-32"
    >
      <div className="pointer-events-none absolute inset-x-0 top-1/2 -z-0 h-[620px] -translate-y-1/2 bg-[radial-gradient(ellipse_at_center,rgba(56,189,248,0.18),rgba(29,94,255,0.16)_45%,transparent_72%)] blur-3xl" />

      <div className="relative z-10 mx-auto max-w-5xl">
        <div className="mx-auto max-w-2xl text-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 py-1.5 text-[13px] font-medium text-sky-100 backdrop-blur-xl">
            <Sparkles className="h-3.5 w-3.5 text-cyanGlow" />
            <span>Última versión · v{release.version} · Gratis</span>
          </div>

          <h2 className="mt-5 text-balance text-3xl font-bold tracking-[-0.035em] text-white sm:text-5xl">
            Descarga Atlantium
          </h2>
          <p className="mt-4 text-base leading-relaxed text-slate-300 sm:text-lg">
            Un solo clic para instalar la app de escritorio en Windows o macOS, sin perderte por
            páginas técnicas ni listas de archivos.
          </p>
        </div>

        {/* Download cards */}
        <div className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* Windows card */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className={cn(
              'liquid-card-dark relative flex flex-col justify-between rounded-[28px] p-7 sm:p-8',
              detectedOs === 'windows' && 'ring-2 ring-sky-400/50'
            )}
          >
            <div>
              <div className="flex items-center justify-between gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-cobalt/25 text-sky-200 ring-1 ring-sky-400/30">
                  <Monitor className="h-6 w-6" />
                </div>
                {detectedOs === 'windows' && (
                  <span className="rounded-full bg-cobalt/30 px-3 py-1 text-[12px] font-semibold text-sky-100 ring-1 ring-sky-400/35">
                    Recomendado para ti
                  </span>
                )}
              </div>

              <h3 className="mt-5 text-2xl font-bold tracking-tight text-white">
                Windows 10 / 11
              </h3>
              <p className="mt-1.5 text-[14.5px] text-slate-300">
                Arquitectura 64-bit · Instalador directo con actualizaciones automáticas.
              </p>
            </div>

            <div className="mt-8">
              <a
                href={release.windows?.url ?? release.allReleasesUrl}
                className={cn(
                  'inline-flex w-full items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-[15px] font-semibold transition-all hover:-translate-y-0.5',
                  detectedOs === 'windows'
                    ? 'bg-cobalt text-white shadow-[0_14px_38px_-10px_rgba(29,94,255,0.65)] hover:bg-[#2B6BFF]'
                    : 'border border-white/20 bg-white/10 text-white hover:bg-white/15'
                )}
              >
                <Download className="h-4 w-4" />
                Descargar para Windows (.exe)
              </a>
              <p className="mt-3 text-center text-[12.5px] text-slate-400">
                {release.windows?.sizeLabel ?? 'Instalador directo'} ·{' '}
                <span className="font-medium text-slate-200">
                  {release.windows?.name ?? 'Atlantium-Setup.exe'}
                </span>
              </p>
            </div>
          </motion.div>

          {/* macOS card */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.25 }}
            transition={{ duration: 0.5, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className={cn(
              'liquid-card-dark relative flex flex-col justify-between rounded-[28px] p-7 sm:p-8',
              detectedOs === 'mac' && 'ring-2 ring-sky-400/50'
            )}
          >
            <div>
              <div className="flex items-center justify-between gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-slate-100 ring-1 ring-white/20">
                  <Laptop className="h-6 w-6" />
                </div>
                {detectedOs === 'mac' && (
                  <span className="rounded-full bg-cobalt/30 px-3 py-1 text-[12px] font-semibold text-sky-100 ring-1 ring-sky-400/35">
                    Recomendado para ti
                  </span>
                )}
              </div>

              <h3 className="mt-5 text-2xl font-bold tracking-tight text-white">macOS</h3>
              <p className="mt-1.5 text-[14.5px] text-slate-300">
                Intel / Apple Silicon vía Rosetta · Imagen de disco lista para Aplicaciones.
              </p>
            </div>

            <div className="mt-8">
              <a
                href={release.macDmg?.url ?? release.allReleasesUrl}
                className={cn(
                  'inline-flex w-full items-center justify-center gap-2 rounded-2xl px-6 py-3.5 text-[15px] font-semibold transition-all hover:-translate-y-0.5',
                  detectedOs === 'mac'
                    ? 'bg-cobalt text-white shadow-[0_14px_38px_-10px_rgba(29,94,255,0.65)] hover:bg-[#2B6BFF]'
                    : 'border border-white/20 bg-white/10 text-white hover:bg-white/15'
                )}
              >
                <Download className="h-4 w-4" />
                Descargar para macOS (.dmg)
              </a>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[12.5px] text-slate-400">
                <span>{release.macDmg?.sizeLabel ?? 'Instalador .dmg'}</span>
                {release.macZip && (
                  <>
                    <span className="text-slate-600">·</span>
                    <a
                      href={release.macZip.url}
                      className="font-medium text-sky-200 underline decoration-sky-400/40 underline-offset-4 transition-colors hover:text-white"
                    >
                      Descargar .zip ({release.macZip.sizeLabel})
                    </a>
                  </>
                )}
              </div>
            </div>
          </motion.div>
        </div>

        {/* 30-second installation guide */}
        <motion.div
          initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="liquid-card-dark mt-8 rounded-[28px] p-6 sm:p-8"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/25">
                <ShieldAlert className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Instalación en 30 segundos</h3>
                <p className="text-[13px] text-slate-300">
                  Qué hacer si aparece un aviso de seguridad en el primer arranque.
                </p>
              </div>
            </div>

            <div
              role="tablist"
              aria-label="Instrucciones por sistema operativo"
              className="inline-flex self-start rounded-full border border-white/15 bg-white/[0.06] p-1 sm:self-auto"
            >
              {(['windows', 'mac'] as const).map((key) => {
                const isActive = guideTab === key;
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setGuideTab(key)}
                    className={cn(
                      'relative rounded-full px-4 py-1.5 text-[13px] font-semibold transition-colors',
                      isActive ? 'text-sapphire-950' : 'text-slate-300 hover:text-white'
                    )}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="install-os-tab"
                        transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                        className="absolute inset-0 -z-0 rounded-full bg-white shadow-sm"
                      />
                    )}
                    <span className="relative z-10">{key === 'windows' ? 'Windows' : 'macOS'}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <AnimatePresence mode="wait">
            <motion.ol
              key={guideTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3"
            >
              {INSTALL_STEPS[guideTab].map((step, idx) => (
                <li
                  key={step.title}
                  className="rounded-2xl border border-white/10 bg-white/[0.05] p-4"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-sky-400/20 text-[12px] font-bold text-sky-200 ring-1 ring-sky-300/30">
                      {idx + 1}
                    </span>
                    <p className="text-[14px] font-semibold text-white">{step.title}</p>
                  </div>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-slate-300">{step.detail}</p>
                </li>
              ))}
            </motion.ol>
          </AnimatePresence>
        </motion.div>

        {/* Latest release notes */}
        <motion.div
          id="novedades"
          initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="liquid-card-dark mt-6 scroll-mt-24 rounded-[28px] p-6 sm:p-8"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="text-lg font-bold tracking-tight text-white">
                Novedades en v{release.version}
              </h3>
              {release.publishedLabel && (
                <p className="mt-0.5 text-[13px] text-slate-400">
                  Publicada el {release.publishedLabel}
                </p>
              )}
            </div>

            <a
              href={release.allReleasesUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-sky-200 transition-colors hover:text-white"
            >
              Ver historial en GitHub
              <ArrowUpRight className="h-4 w-4" />
            </a>
          </div>

          <ul className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2">
            {release.notes.map((note) => (
              <li
                key={note}
                className="flex items-start gap-2.5 text-[14px] leading-relaxed text-slate-200"
              >
                <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-cyanGlow" />
                <span>{note}</span>
              </li>
            ))}
          </ul>
        </motion.div>
      </div>
    </section>
  );
}
