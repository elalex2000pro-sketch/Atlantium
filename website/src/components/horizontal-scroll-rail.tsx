'use client';

import { useEffect, useRef, useState } from 'react';
import {
  motion,
  useMotionValue,
  useReducedMotion,
  useScroll,
  useSpring,
  useTransform,
  type MotionValue,
} from 'framer-motion';
import { BookOpen, CalendarRange, FileText, Timer, Users } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ModuleItem {
  id: string;
  tag: string;
  title: string;
  description: string;
  imageSrc: string;
  secondaryImageSrc?: string;
  icon: typeof CalendarRange;
  tint: string;
  offsetRange: [number, number];
}

const MODULES: ModuleItem[] = [
  {
    id: 'planificador',
    tag: 'Organización',
    title: 'Planificador y Horario',
    description:
      'Vista semanal, mensual y diaria conectada a tu horario escolar, exámenes y sincronización con Moodle o Google Classroom.',
    imageSrc: '/screenshots/planificador.png',
    icon: CalendarRange,
    tint: 'bg-cobalt/20 text-sky-200 ring-sky-400/30',
    offsetRange: [18, -18],
  },
  {
    id: 'enfoque',
    tag: 'Concentración',
    title: 'Enfoque Inmersivo',
    description:
      'Temporizador Pomodoro con descansos, sonido ambiente, modo pantalla completa y seguimiento diario de tus bloques.',
    imageSrc: '/screenshots/enfoque.png',
    icon: Timer,
    tint: 'bg-indigo-500/20 text-indigo-200 ring-indigo-400/30',
    offsetRange: [-18, 18],
  },
  {
    id: 'aulas',
    tag: 'Colaboración',
    title: 'Aulas y Chat entre alumnos',
    description:
      'Crea o únete con un código permanente, comparte apuntes y tareas, consulta quién trabaja en cada entrega y chatea en tiempo real.',
    imageSrc: '/screenshots/aulas.png',
    icon: Users,
    tint: 'bg-emerald-500/20 text-emerald-200 ring-emerald-400/30',
    offsetRange: [22, -20],
  },
  {
    id: 'biblioteca',
    tag: 'Estudio activo',
    title: 'Biblioteca PDF y Repaso',
    description:
      'Lector PDF local con subrayados incluso sin conexión, junto a mazos de tarjetas, minijuegos y modo examen para memorizar mejor.',
    imageSrc: '/screenshots/biblioteca.png',
    secondaryImageSrc: '/screenshots/repaso.png',
    icon: BookOpen,
    tint: 'bg-sky-500/20 text-sky-200 ring-sky-400/30',
    offsetRange: [-14, 20],
  },
  {
    id: 'documentos',
    tag: 'Creación',
    title: 'Documentos, Office y Envío local',
    description:
      'Cuadernos, editor de texto y hojas de cálculo integrados, pizarras y transferencia instantánea de archivos en tu red local.',
    imageSrc: '/screenshots/documentos.png',
    icon: FileText,
    tint: 'bg-amber-500/20 text-amber-200 ring-amber-400/30',
    offsetRange: [16, -16],
  },
];

function RailCard({
  item,
  progress,
}: {
  item: ModuleItem;
  progress?: MotionValue<number>;
}) {
  const Icon = item.icon;
  const fallbackProgress = useMotionValue(0);
  const y = useTransform(progress ?? fallbackProgress, [0, 1], item.offsetRange);

  return (
    <motion.article
      style={progress ? { y } : undefined}
      className="liquid-card-dark flex w-[85vw] max-w-[490px] shrink-0 snap-center flex-col overflow-hidden rounded-[28px] p-5 sm:p-6 lg:w-[500px] xl:w-[540px]"
    >
      <div className="flex items-center justify-between gap-3">
        <span
          className={cn(
            'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-semibold ring-1',
            item.tint
          )}
        >
          <Icon className="h-3.5 w-3.5" />
          {item.tag}
        </span>
      </div>

      <h3 className="mt-3.5 text-xl font-bold tracking-tight text-white sm:text-[1.4rem]">
        {item.title}
      </h3>
      <p className="mt-2 text-[14.5px] leading-relaxed text-slate-300">{item.description}</p>

      <div className="relative mt-5 overflow-hidden rounded-2xl border border-white/15 bg-[#0a0d14] shadow-lg">
        <div className="aspect-[16/10] w-full overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={item.imageSrc}
            alt={item.title}
            className="h-full w-full object-cover object-top transition-transform duration-500 hover:scale-[1.03]"
          />
        </div>

        {item.secondaryImageSrc && (
          <div className="absolute bottom-3 right-3 w-[44%] overflow-hidden rounded-xl border border-white/25 bg-[#0a0d14] shadow-[0_18px_40px_-10px_rgba(0,0,0,0.8)] ring-1 ring-white/10">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.secondaryImageSrc}
              alt="Vista de Repaso en modo oscuro"
              className="aspect-[16/10] w-full object-cover object-top"
            />
          </div>
        )}
      </div>
    </motion.article>
  );
}

export function HorizontalScrollRail() {
  const sectionRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [maxShift, setMaxShift] = useState(0);
  const [isDesktop, setIsDesktop] = useState(true);
  const prefersReducedMotion = useReducedMotion();

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const updateMode = () => setIsDesktop(mq.matches);
    updateMode();
    mq.addEventListener('change', updateMode);
    return () => mq.removeEventListener('change', updateMode);
  }, []);

  useEffect(() => {
    if (!isDesktop || prefersReducedMotion) return;
    const measure = () => {
      if (!trackRef.current || !viewportRef.current) return;
      const shift = Math.max(0, trackRef.current.scrollWidth - viewportRef.current.clientWidth);
      setMaxShift(shift);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (trackRef.current) ro.observe(trackRef.current);
    if (viewportRef.current) ro.observe(viewportRef.current);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [isDesktop, prefersReducedMotion]);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start start', 'end end'],
  });

  const smooth = useSpring(scrollYProgress, { stiffness: 105, damping: 24, mass: 0.45 });
  const x = useTransform(smooth, [0, 1], [0, -maxShift]);

  if (!isDesktop || prefersReducedMotion) {
    return (
      <section
        id="modulos"
        className="relative bg-gradient-to-b from-[#07112E] via-[#09163A] to-[#0B1C47] py-20 text-white"
      >
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-balance text-3xl font-bold tracking-[-0.03em] text-white sm:text-4xl">
              Un flujo continuo para todo tu curso
            </h2>
            <p className="mt-3 text-base text-slate-300">
              Desliza hacia los lados para explorar cada módulo real de Atlantium.
            </p>
          </div>
        </div>

        <div className="no-scrollbar mt-10 flex snap-x snap-mandatory gap-5 overflow-x-auto px-4 pb-6 sm:px-6">
          {MODULES.map((item) => (
            <RailCard key={item.id} item={item} />
          ))}
        </div>
      </section>
    );
  }

  return (
    <section
      id="modulos"
      ref={sectionRef}
      className="relative h-[300vh] bg-gradient-to-b from-[#07112E] via-[#09163A] to-[#0B1C47] text-white"
    >
      <div className="sticky top-0 flex h-screen flex-col justify-center overflow-hidden pt-16">
        <div className="pointer-events-none absolute inset-x-0 top-1/2 -z-0 h-[560px] -translate-y-1/2 bg-[radial-gradient(ellipse_at_center,rgba(56,189,248,0.18),rgba(29,94,255,0.14)_40%,transparent_72%)] blur-3xl" />

        <div className="relative z-10 mx-auto w-full max-w-7xl px-6">
          <div className="max-w-2xl">
            <h2 className="text-balance text-4xl font-bold tracking-[-0.035em] text-white xl:text-[2.85rem]">
              Un flujo continuo para todo tu curso
            </h2>
            <p className="mt-3 text-lg text-slate-300">
              Todo conectado dentro de la misma ventana, listo para acompañarte desde el primer
              apunte hasta el examen final.
            </p>
          </div>
        </div>

        <div ref={viewportRef} className="relative z-10 mt-10 w-full overflow-hidden">
          <motion.div
            ref={trackRef}
            style={{ x }}
            className="flex w-max items-stretch gap-7 px-6 py-8 lg:px-[max(1.5rem,calc((100vw-80rem)/2+1.5rem))] xl:gap-8"
          >
            {MODULES.map((item) => (
              <RailCard key={item.id} item={item} progress={smooth} />
            ))}
          </motion.div>
        </div>
      </div>
    </section>
  );
}
