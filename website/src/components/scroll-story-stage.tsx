'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AnimatePresence,
  motion,
  useMotionValueEvent,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
} from 'framer-motion';
import { CalendarDays, CheckCircle2, LayoutDashboard, Timer } from 'lucide-react';
import { MediaSlot } from '@/components/media-slot';
import { useSmoothScroll } from '@/components/smooth-scroll-provider';
import { cn } from '@/lib/utils';

interface StoryChapter {
  id: 'inicio' | 'planificador' | 'enfoque';
  label: string;
  eyebrow: string;
  title: string;
  description: string;
  highlights: string[];
  imageSrc: string;
  videoSrc: string;
  windowTitle: string;
  icon: typeof LayoutDashboard;
}

const CHAPTERS: StoryChapter[] = [
  {
    id: 'inicio',
    label: 'Inicio',
    eyebrow: 'Todo en un vistazo',
    title: 'Empieza el día con claridad absoluta',
    description:
      'Al abrir Atlantium ves solo lo importante: próximas entregas, exámenes cercanos, tareas urgentes y tu bloque de estudio listo para arrancar.',
    highlights: [
      'Resumen diario con tus horas planificadas y nota media',
      'Pestañas limpias para separar pendientes y entregas',
      'Acceso directo al temporizador Pomodoro desde la portada',
    ],
    imageSrc: '/screenshots/inicio.png',
    videoSrc: '/demos/flujo-inicio.webm',
    windowTitle: 'Atlantium — Inicio',
    icon: LayoutDashboard,
  },
  {
    id: 'planificador',
    label: 'Planificador',
    eyebrow: 'Semana y horario',
    title: 'Tu semana entera bajo control',
    description:
      'Alterna al instante entre calendario semanal, mes, día y horario de clases. Cada asignatura tiene su color para que detectes picos de trabajo al segundo.',
    highlights: [
      'Replanificación inteligente según tu disponibilidad real',
      'Exámenes, tareas e hitos reunidos en una sola vista',
      'Compatible con sincronización de Moodle y Google Classroom',
    ],
    imageSrc: '/screenshots/planificador.png',
    videoSrc: '/demos/flujo-planificador.webm',
    windowTitle: 'Atlantium — Planificador',
    icon: CalendarDays,
  },
  {
    id: 'enfoque',
    label: 'Enfoque',
    eyebrow: 'Modo inmersivo',
    title: 'Concéntrate sin pestañas ni ruido',
    description:
      'Activa sesiones Pomodoro de 25 minutos, sonido ambiente y modo pantalla completa para avanzar en tus bloques del día sin distraerte.',
    highlights: [
      'Modos Habitual, Inmersivo y Pantalla completa',
      'Plan de hoy integrado junto al reloj y estadísticas reales',
      'Ambiente de estudio y descansos configurables',
    ],
    imageSrc: '/screenshots/enfoque.png',
    videoSrc: '/demos/flujo-enfoque.webm',
    windowTitle: 'Atlantium — Enfoque',
    icon: Timer,
  },
];

export function ScrollStoryStage() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isDesktop, setIsDesktop] = useState(true);
  const prefersReducedMotion = useReducedMotion();
  const { scrollTo } = useSmoothScroll();

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 768px)');
    const update = () => setIsDesktop(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start start', 'end end'],
  });

  const smooth = useSpring(scrollYProgress, { stiffness: 110, damping: 24, mass: 0.5 });

  useMotionValueEvent(smooth, 'change', (latest) => {
    if (latest < 0.34) setActiveIndex(0);
    else if (latest < 0.68) setActiveIndex(1);
    else setActiveIndex(2);
  });

  // Smooth crossfade & subtle zoom per layer
  const op0 = useTransform(smooth, [0, 0.28, 0.38], [1, 1, 0]);
  const sc0 = useTransform(smooth, [0, 0.34, 0.42], [1, 1.03, 0.96]);

  const op1 = useTransform(smooth, [0.28, 0.38, 0.62, 0.72], [0, 1, 1, 0]);
  const sc1 = useTransform(smooth, [0.28, 0.42, 0.68, 0.76], [0.95, 1, 1.03, 0.96]);

  const op2 = useTransform(smooth, [0.62, 0.72, 1], [0, 1, 1]);
  const sc2 = useTransform(smooth, [0.62, 0.76, 1], [0.95, 1, 1.01]);

  const focusGlowOp = useTransform(smooth, [0.58, 0.82, 1], [0.18, 0.65, 0.52]);

  const opacities = [op0, op1, op2];
  const scales = [sc0, sc1, sc2];

  const handleJump = (index: number) => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const startTop = rect.top + window.scrollY;
    const scrollable = containerRef.current.offsetHeight - window.innerHeight;
    const ratios = [0.06, 0.5, 0.88];
    scrollTo(startTop + scrollable * ratios[index], 0);
  };

  // Stacked clean fallback for mobile or reduced motion
  if (!isDesktop || prefersReducedMotion) {
    return (
      <section id="funciones" className="bg-canvas px-4 py-20 text-ink sm:px-6">
        <div className="mx-auto max-w-5xl">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="text-balance text-3xl font-bold tracking-[-0.03em] text-ink sm:text-4xl">
              Tu día en tres movimientos
            </h2>
            <p className="mt-3 text-base text-slate-600">
              Desde organizar tus entregas hasta entrar en concentración total, sin saltar entre
              aplicaciones.
            </p>
          </div>

          <div className="mt-12 space-y-12">
            {CHAPTERS.map((chapter) => {
              const Icon = chapter.icon;
              return (
                <article
                  key={chapter.id}
                  className="liquid-card overflow-hidden rounded-3xl p-5 sm:p-7"
                >
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-cobalt">
                    <Icon className="h-4 w-4" />
                    <span>{chapter.eyebrow}</span>
                  </div>
                  <h3 className="mt-2 text-2xl font-bold tracking-tight text-ink">
                    {chapter.title}
                  </h3>
                  <p className="mt-2 text-[15px] leading-relaxed text-slate-600">
                    {chapter.description}
                  </p>
                  <div className="mt-5">
                    <MediaSlot
                      imageSrc={chapter.imageSrc}
                      videoSrc={chapter.videoSrc}
                      alt={chapter.title}
                      title={chapter.windowTitle}
                      variant="dark"
                    />
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>
    );
  }

  const activeChapter = CHAPTERS[activeIndex];

  return (
    <section id="funciones" ref={containerRef} className="relative h-[340vh] bg-canvas text-ink">
      <div className="sticky top-0 flex h-screen items-center overflow-hidden px-6 pt-14">
        <div className="mx-auto grid w-full max-w-7xl grid-cols-12 items-center gap-10 lg:gap-12">
          {/* Editorial Left Column */}
          <div className="col-span-12 lg:col-span-4">
            <h2 className="text-balance text-3xl font-bold tracking-[-0.03em] text-ink xl:text-[2.45rem] xl:leading-[1.08]">
              Tu día en tres movimientos
            </h2>

            {/* Interactive pill switcher (NO progress line, NO numeric counter) */}
            <div
              role="tablist"
              aria-label="Capítulos del recorrido"
              className="mt-6 inline-flex rounded-full border border-white/85 bg-white/65 p-1 shadow-sm ring-1 ring-slate-900/[0.05] backdrop-blur-xl"
            >
              {CHAPTERS.map((chapter, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => handleJump(idx)}
                    className={cn(
                      'relative rounded-full px-4 py-1.5 text-[13.5px] font-semibold transition-colors',
                      isActive ? 'text-white' : 'text-slate-600 hover:text-ink'
                    )}
                  >
                    {isActive && (
                      <motion.span
                        layoutId="story-tab-pill"
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                        className="absolute inset-0 -z-10 rounded-full bg-cobalt shadow-cobalt"
                      />
                    )}
                    {chapter.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-7 min-h-[250px]">
              <AnimatePresence mode="wait">
                <motion.div
                  key={activeChapter.id}
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -12 }}
                  transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
                >
                  <p className="text-[13px] font-semibold text-cobalt">{activeChapter.eyebrow}</p>
                  <h3 className="mt-2 text-2xl font-bold tracking-[-0.025em] text-ink xl:text-[1.8rem] xl:leading-tight">
                    {activeChapter.title}
                  </h3>
                  <p className="mt-3 text-[15px] leading-relaxed text-slate-600">
                    {activeChapter.description}
                  </p>
                  <ul className="mt-5 space-y-2.5">
                    {activeChapter.highlights.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2.5 text-[14px] leading-snug text-slate-700"
                      >
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-cobalt" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

          {/* Right Pinned Stage with Real Looping Webm Clips */}
          <div className="relative col-span-12 lg:col-span-8">
            <motion.div
              aria-hidden="true"
              style={{ opacity: focusGlowOp }}
              className="pointer-events-none absolute -inset-8 -z-10 rounded-[40px] bg-[radial-gradient(ellipse_at_center,rgba(29,94,255,0.28),rgba(56,189,248,0.18)_45%,transparent_75%)] blur-3xl"
            />

            <div className="relative aspect-[16/10] w-full">
              {CHAPTERS.map((chapter, idx) => (
                <motion.div
                  key={chapter.id}
                  style={{ opacity: opacities[idx], scale: scales[idx] }}
                  className={cn(
                    'absolute inset-0 will-change-transform',
                    idx === activeIndex ? 'z-20' : 'pointer-events-none z-10'
                  )}
                >
                  <MediaSlot
                    imageSrc={chapter.imageSrc}
                    videoSrc={chapter.videoSrc}
                    alt={chapter.title}
                    title={chapter.windowTitle}
                    className="h-full"
                  />
                </motion.div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
