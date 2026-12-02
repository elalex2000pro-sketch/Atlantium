"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CookieOrb } from "@/components/cookie-button";
import { animationDuration } from "@/lib/interface-preferences";

const seenInMemory = new Set<string>();
const startupOverlay = '[data-boot-splash], [data-cookie-startup-overlay], [aria-modal="true"], dialog[open]';

export function CookieWelcome({ anchor, userId, name, reduced, speed, panelOpen, outfit, onMovingChange }: {
  anchor: RefObject<HTMLButtonElement>;
  userId: string;
  name?: string;
  reduced: boolean;
  speed: number;
  panelOpen: boolean;
  outfit: readonly string[];
  onMovingChange: (moving: boolean) => void;
}) {
  const key = `atlantium:cookie-welcome:${userId}`;
  const [phase, setPhase] = useState<"waiting" | "greeting" | "flight" | "done">("waiting");
  const [place, setPlace] = useState<{ x: number; y: number; scale: number } | null>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const moving = !reduced && !panelOpen && (phase === "greeting" || phase === "flight") && place !== null;

  const finish = useCallback(() => {
    const restoreFocus = document.activeElement === skipButton.current;
    seenInMemory.add(key);
    try { sessionStorage.setItem(key, "1"); } catch { /* La sesión actual conserva el aviso en memoria. */ }
    setPhase("done");
    if (restoreFocus) anchor.current?.focus({ preventScroll: true });
  }, [anchor, key]);

  useLayoutEffect(() => {
    onMovingChange(moving);
    return () => onMovingChange(false);
  }, [moving, onMovingChange]);

  useEffect(() => {
    let seen = seenInMemory.has(key);
    try { seen ||= sessionStorage.getItem(key) === "1"; } catch { /* Almacenamiento no disponible. */ }
    if (seen) setPhase("done");
  }, [key]);

  const done = phase === "done";
  useEffect(() => {
    if (done) return;
    if (panelOpen) {
      finish();
      return;
    }
    const root = document.documentElement;
    const check = () => {
      if (document.querySelector(startupOverlay)) {
        setPhase((current) => current === "done" ? current : "waiting");
      } else if (anchor.current) {
        setPhase((current) => current === "waiting" ? "greeting" : current);
      }
    };
    // Los diálogos pueden montarse en portales o abrirse cambiando atributos.
    // Una comprobación acotada al saludo evita reaccionar a cada mutación de la página.
    let timer: number | undefined;
    const start = () => {
      if (!root.dataset.cookieStartupReady) return;
      observer.disconnect();
      check();
      timer = window.setInterval(check, 100);
    };
    const observer = new MutationObserver(start);
    observer.observe(root, { attributes: true, attributeFilter: ["data-cookie-startup-ready"] });
    start();
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
    };
  }, [anchor, done, finish, panelOpen]);

  const visible = phase === "greeting" || phase === "flight";
  useLayoutEffect(() => {
    if (!visible || panelOpen) return;
    const measure = () => {
      const orb = anchor.current?.querySelector<HTMLElement>("[data-cookie-orb]");
      if (!orb) return;
      const rect = orb.getBoundingClientRect();
      const next = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, scale: orb.offsetWidth / 48 };
      setPlace((current) => current?.x === next.x && current.y === next.y && current.scale === next.scale ? current : next);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [anchor, panelOpen, phase, visible]);

  useEffect(() => {
    if (phase !== "greeting" || !reduced) return;
    const timer = window.setTimeout(finish, 2500);
    return () => window.clearTimeout(timer);
  }, [phase, reduced, finish]);

  useEffect(() => {
    if (phase !== "greeting" && phase !== "flight") return;
    const skip = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector(startupOverlay)) return;
      event.preventDefault();
      finish();
    };
    window.addEventListener("keydown", skip);
    return () => window.removeEventListener("keydown", skip);
  }, [phase, finish]);

  useEffect(() => {
    if (reduced && phase === "flight") finish();
  }, [reduced, phase, finish]);

  if (!visible || panelOpen || !place) return null;
  const greeting = phase === "greeting";
  const hasHeadwear = outfit.includes("crown") || outfit.includes("graduation-cap");
  const x = place.x - document.documentElement.clientWidth / 2;
  const y = place.y - document.documentElement.clientHeight / 2;
  return (
    <div data-cookie-welcome={reduced ? "corner" : "center"} className="pointer-events-none fixed inset-0 z-[41]">
      <div className="absolute h-14 w-14 -translate-x-1/2 -translate-y-1/2"
        style={reduced ? { left: place.x, top: place.y } : { left: "50%", top: "50%" }}>
        <AnimatePresence>
          {greeting && (
            <motion.div role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
              exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : animationDuration(0.2, speed) }}
              className={`absolute w-max max-w-[calc(100vw-2rem)] ${
                reduced
                  ? place.y < 120
                    ? "top-full right-0 mt-3"
                    : "bottom-full right-0 mb-6"
                  : `bottom-full left-1/2 -translate-x-1/2 ${hasHeadwear ? "mb-12" : "mb-6"}`
              }`}>
              <div className="app-glass rounded-2xl px-4 py-2 text-center text-sm font-medium shadow-lg [overflow-wrap:anywhere]">
                Hola{name ? `, ${name}` : ""}, ¿qué tal?
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        {!reduced && (
          <motion.button ref={skipButton} type="button" aria-label="Saltar saludo de Cookie"
            className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
            initial={{ scaleX: 0, scaleY: 0 }}
            animate={greeting
              ? { scaleX: [0, 2.35, 2.05, 2.15, 2.15, 2.23, 2.15, 2.15],
                  scaleY: [0, 2.35, 2.05, 2.15, 2.15, 2.23, 2.15, 2.15],
                  y: [0, 0, 0, 0, 0, -4, 0, 0] }
              : { x: [null, 0, x * 0.45, x, x, x], y: [null, 5, y * 0.45 - 95, y, y - 7, y],
                  scaleX: [null, 2.37, 1.48, place.scale * 1.16, place.scale * 0.97, place.scale],
                  scaleY: [null, 1.86, 1.7, place.scale * 0.86, place.scale * 1.05, place.scale] }}
            transition={greeting
              ? { duration: animationDuration(2.5, speed), times: [0, 0.07, 0.14, 0.2, 0.36, 0.5, 0.65, 1], ease: "easeInOut" }
              : { duration: animationDuration(0.66, speed), times: [0, 0.12, 0.46, 0.79, 0.91, 1], ease: "easeInOut" }}
            onAnimationComplete={() => {
              if (document.querySelector(startupOverlay)) {
                setPhase((current) => current === "done" ? current : "waiting");
              } else if (greeting) {
                setPhase((current) => current === "greeting" ? "flight" : current);
              } else {
                finish();
              }
            }}
            onClick={() => {
              finish();
              anchor.current?.focus({ preventScroll: true });
            }}>
            <CookieOrb reduceMotion={false} expression={greeting ? "neutral" : "happy"} idle={greeting} greet={greeting} speed={speed} size="floating" outfit={outfit} />
          </motion.button>
        )}
      </div>
    </div>
  );
}
