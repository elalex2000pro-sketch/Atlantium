'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, Menu, X } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { cn } from '@/lib/utils';

const NAV_LINKS = [
  { href: '#funciones', label: 'Funciones' },
  { href: '#modulos', label: 'Módulos' },
  { href: '#novedades', label: 'Novedades' },
  { href: '#ayuda', label: 'Ayuda' },
];

export function Navbar() {
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header className="fixed inset-x-0 top-0 z-50 flex flex-col items-center px-4 pt-4">
      <nav
        aria-label="Navegación principal"
        className={cn(
          'flex w-full max-w-5xl items-center justify-between rounded-full border px-3 py-2 transition-all duration-300',
          scrolled
            ? 'border-white/90 bg-white/80 shadow-glass-nav backdrop-blur-2xl'
            : 'border-white/60 bg-white/55 shadow-[0_6px_24px_-12px_rgba(15,23,42,0.08)] backdrop-blur-xl'
        )}
      >
        <a
          href="#inicio"
          className="flex items-center gap-2.5 rounded-full pl-1 pr-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cobalt/50"
        >
          <BrandLogo size={32} className="rounded-[8px] shadow-sm" />
          <span className="text-[15px] font-semibold tracking-tight text-ink">Atlantium</span>
        </a>

        <div className="hidden items-center gap-1 md:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-full px-3.5 py-1.5 text-[14px] font-medium text-slate-600 transition-colors hover:bg-slate-900/[0.04] hover:text-ink"
            >
              {link.label}
            </a>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <a
            href="#descargar"
            className="hidden items-center gap-1.5 rounded-full bg-cobalt px-4 py-2 text-[13.5px] font-semibold text-white shadow-cobalt transition-all hover:-translate-y-px hover:bg-cobalt-dark sm:inline-flex"
          >
            <Download className="h-3.5 w-3.5" />
            Descargar
          </a>

          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label={menuOpen ? 'Cerrar menú' : 'Abrir menú'}
            aria-expanded={menuOpen}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-slate-200/80 bg-white/80 text-slate-700 transition-colors hover:bg-white md:hidden"
          >
            {menuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </nav>

      <AnimatePresence>
        {menuOpen && (
          <motion.div
            key="mobile-nav"
            initial={{ opacity: 0, y: -10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="mt-2.5 w-full max-w-sm rounded-3xl border border-white/85 bg-white/90 p-3 shadow-glass-lg backdrop-blur-2xl md:hidden"
          >
            <div className="flex flex-col gap-1">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMenuOpen(false)}
                  className="rounded-2xl px-4 py-2.5 text-[15px] font-medium text-slate-700 transition-colors hover:bg-slate-900/[0.04] hover:text-ink"
                >
                  {link.label}
                </a>
              ))}
              <a
                href="#descargar"
                onClick={() => setMenuOpen(false)}
                className="mt-2 inline-flex items-center justify-center gap-2 rounded-2xl bg-cobalt px-4 py-3 text-[15px] font-semibold text-white shadow-cobalt"
              >
                <Download className="h-4 w-4" />
                Descargar Atlantium
              </a>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
