'use client';

import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

const FAQS = [
  {
    q: '¿Atlantium es gratis?',
    a: 'Sí. Atlantium está pensada para estudiantes y es completamente gratuita, sin planes de pago ni anuncios dentro de tu espacio de estudio.',
  },
  {
    q: '¿Por qué aparece un aviso de SmartScreen o Gatekeeper al instalar?',
    a: 'Porque los instaladores de escritorio todavía no cuentan con un certificado comercial de firma de código de Microsoft o Apple. Es seguro continuar: en Windows pulsa «Más información → Ejecutar de todas formas» y en macOS haz clic derecho sobre la app → «Abrir» la primera vez.',
  },
  {
    q: '¿Cómo llegan las actualizaciones?',
    a: 'Desde la propia app de escritorio. Cuando sale una versión nueva, Atlantium te avisa al abrirla para que actualices sin volver a buscar archivos en GitHub.',
  },
  {
    q: '¿Puedo usar Atlantium en el navegador sin instalar nada?',
    a: 'Sí. Tienes disponible la versión web en academicautopilot.vercel.app con tus mismas asignaturas, tareas, planificador, aulas y chat.',
  },
  {
    q: '¿Mis PDFs y apuntes funcionan sin conexión?',
    a: 'Tu Biblioteca PDF y tus subrayados se guardan localmente en el dispositivo con aislamiento por cuenta, así que puedes leer y repasar rápido incluso sin internet.',
  },
];

export function FaqSection() {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="ayuda" className="scroll-mt-24 bg-canvas px-4 py-20 text-ink sm:px-6 lg:py-28">
      <div className="mx-auto max-w-3xl">
        <div className="text-center">
          <h2 className="text-balance text-3xl font-bold tracking-[-0.03em] text-ink sm:text-4xl">
            Preguntas frecuentes
          </h2>
          <p className="mt-3 text-base text-slate-600">
            Respuestas rápidas antes de descargar tu primera versión.
          </p>
        </div>

        <div className="mt-10 space-y-3">
          {FAQS.map((item, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div
                key={item.q}
                className="liquid-card overflow-hidden rounded-2xl transition-colors"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left sm:px-6 sm:py-5"
                >
                  <span className="text-[15.5px] font-semibold text-ink">{item.q}</span>
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 text-slate-400 transition-transform duration-300',
                      isOpen && 'rotate-180 text-cobalt'
                    )}
                  />
                </button>

                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      key="content"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                      className="overflow-hidden"
                    >
                      <p className="px-5 pb-5 text-[14.5px] leading-relaxed text-slate-600 sm:px-6">
                        {item.a}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
