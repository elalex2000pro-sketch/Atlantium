'use client';

import { useRef, type PointerEvent } from 'react';
import { motion, useReducedMotion, useScroll, useTransform, type MotionValue } from 'framer-motion';
import {
  CloudCog,
  Globe,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { cn } from '@/lib/utils';

const MANIFESTO =
  'Menos pestañas abiertas. Más claridad para estudiar, organizar tu semana y sacar el curso sin agobios.';

const BENTO_ITEMS = [
  {
    title: '100% gratis para estudiantes',
    description:
      'Sin suscripciones escondidas ni límites artificiales en tus asignaturas, tareas, aulas o sesiones de enfoque.',
    icon: Sparkles,
    span: 'md:col-span-2',
    accent: 'bg-cobalt-soft text-cobalt ring-cobalt/15',
  },
  {
    title: 'Biblioteca PDF sin conexión',
    description:
      'Tus libros y subrayados viven en tu dispositivo. Abre apuntes pesados en segundos aunque no tengas internet.',
    icon: WifiOff,
    span: 'md:col-span-1',
    accent: 'bg-sky-50 text-sky-600 ring-sky-100',
  },
  {
    title: 'Actualizaciones automáticas',
    description:
      'La app de escritorio te avisa cuando hay una versión nueva y se actualiza sin complicarte con GitHub.',
    icon: RefreshCw,
    span: 'md:col-span-1',
    accent: 'bg-indigo-50 text-indigo-600 ring-indigo-100',
  },
  {
    title: 'Privacidad aislada por cuenta',
    description:
      'Biblioteca PDF, pizarras, borradores y horarios separados por usuario, con copia local en .zip y borrado total desde Ajustes.',
    icon: ShieldCheck,
    span: 'md:col-span-2',
    accent: 'bg-emerald-50 text-emerald-600 ring-emerald-100',
  },
  {
    title: 'Sincronización con Moodle y Classroom',
    description:
      'Centraliza entregas y fechas desde tus plataformas académicas para tener un único plan diario actualizado.',
    icon: CloudCog,
    span: 'md:col-span-2',
    accent: 'bg-amber-50 text-amber-600 ring-amber-100',
  },
  {
    title: 'Envío local y app web',
    description:
      'Pasa archivos al instante entre tus dispositivos o entra desde el navegador cuando uses otro ordenador.',
    icon: Globe,
    span: 'md:col-span-1',
    accent: 'bg-slate-100 text-slate-700 ring-slate-200',
  },
];

function RevealWord({
  word,
  range,
  progress,
}: {
  word: string;
  range: [number, number];
  progress: MotionValue<number>;
}) {
  const opacity = useTransform(progress, range, [0.16, 1]);
  return (
    <motion.span style={{ opacity }} className="mr-[0.26em] inline-block">
      {word}
    </motion.span>
  );
}

function SpotlightCard({
  item,
  index,
}: {
  item: (typeof BENTO_ITEMS)[number];
  index: number;
}) {
  const Icon = item.icon;
  const prefersReducedMotion = useReducedMotion();

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty('--spot-x', `${e.clientX - rect.left}px`);
    e.currentTarget.style.setProperty('--spot-y', `${e.clientY - rect.top}px`);
  };

  return (
    <motion.div
      onPointerMove={handlePointerMove}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.25 }}
      transition={{ duration: 0.5, delay: index * 0.05, ease: [0.22, 1, 0.36, 1] }}
      className={cn(
        'liquid-card spotlight-card group flex flex-col justify-between rounded-[28px] p-6 sm:p-8',
        item.span
      )}
    >
      <div className="relative z-10">
        <div
          className={cn(
            'inline-flex h-11 w-11 items-center justify-center rounded-2xl ring-1 transition-transform duration-300 group-hover:scale-105',
            item.accent
          )}
        >
          <Icon className="h-5 w-5" />
        </div>
        <h3 className="mt-5 text-xl font-bold tracking-tight text-ink">{item.title}</h3>
        <p className="mt-2.5 max-w-xl text-[15px] leading-relaxed text-slate-600">
          {item.description}
        </p>
      </div>
    </motion.div>
  );
}

export function ScrollTextReveal() {
  const textRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();
  const words = MANIFESTO.split(' ');

  const { scrollYProgress } = useScroll({
    target: textRef,
    offset: ['start 0.85', 'end 0.42'],
  });

  return (
    <section className="relative bg-canvas px-4 py-24 text-ink sm:px-6 lg:py-32">
      <div className="mx-auto max-w-6xl">
        {/* Word-by-word scroll reveal manifesto */}
        <div ref={textRef} className="mx-auto max-w-4xl py-8 text-center lg:py-14">
          <p className="text-balance text-[2rem] font-bold leading-[1.15] tracking-[-0.035em] text-ink sm:text-5xl lg:text-[3.4rem]">
            {prefersReducedMotion
              ? MANIFESTO
              : words.map((word, index) => {
                  const start = index / words.length;
                  const end = Math.min(1, start + 1 / words.length + 0.04);
                  return (
                    <RevealWord
                      key={`${word}-${index}`}
                      word={word}
                      range={[start, end]}
                      progress={scrollYProgress}
                    />
                  );
                })}
          </p>
        </div>

        {/* Asymmetric Bento Liquid Glass Grid with Cursor Spotlight */}
        <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-3 lg:mt-16">
          {BENTO_ITEMS.map((item, index) => (
            <SpotlightCard key={item.title} item={item} index={index} />
          ))}
        </div>
      </div>
    </section>
  );
}
