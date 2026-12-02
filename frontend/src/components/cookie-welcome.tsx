"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { animationDuration } from "@/lib/interface-preferences";
import { COOKIE_FLOATING_ORB_SIZE, CookieOrb } from "@/components/cookie-button";

const seenInMemory = new Set<string>();
// Mantiene el saludo oculto en el mismo pintado en que aparezca un diálogo.
const hideUnderOverlay = "[body:has(:is([data-boot-splash],[data-cookie-startup-overlay],[aria-modal=true],dialog[open]))_&]:hidden";
type Landing = { x: number; y: number; dx: number; dy: number; scale: number };

export function CookieWelcome({ anchor, userId, name, centered, animationSpeed, panelOpen, outfit }: {
  anchor: RefObject<HTMLButtonElement>;
  userId: string;
  name?: string;
  centered: boolean;
  animationSpeed: number;
  panelOpen: boolean;
  outfit: readonly string[];
}) {
  const key = `atlantium:cookie-welcome:${userId}`;
  const [phase, setPhase] = useState<"waiting" | "greeting" | "flight" | "done">("waiting");
  const [landing, setLanding] = useState<Landing | null>(null);
  const scene = useRef<HTMLDivElement>(null);
  const skipButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const finished = useRef(false);

  const finish = useCallback((focusLauncher = false) => {
    if (finished.current) return;
    finished.current = true;
    restoreFocus.current = focusLauncher || skipButton.current === document.activeElement;
    seenInMemory.add(key);
    try { sessionStorage.setItem(key, "1"); } catch { /* La sesión actual conserva el aviso en memoria. */ }
    setPhase("done");
  }, [key]);

  useEffect(() => {
    if (phase === "done") {
      if (restoreFocus.current && !panelOpen) anchor.current?.focus({ preventScroll: true });
      restoreFocus.current = false;
      return;
    }
    if (panelOpen) finish();
  }, [anchor, finish, panelOpen, phase]);

  const measureLanding = useCallback(() => {
    const wrapper = scene.current;
    const orb = anchor.current?.querySelector<HTMLElement>("[data-cookie-orb]");
    if (!wrapper || !orb) return false;
    const rect = orb.getBoundingClientRect();
    const bounds = wrapper.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const dx = x - bounds.x - bounds.width / 2;
    const dy = y - bounds.y - bounds.height / 2;
    const scale = orb.offsetWidth / COOKIE_FLOATING_ORB_SIZE;
    setLanding((current) => current?.dx === dx && current.dy === dy && current.x === x &&
      current.y === y && current.scale === scale ? current : { x, y, dx, dy, scale });
    return true;
  }, [anchor]);

  const done = phase === "done";
  useEffect(() => {
    const wrapper = scene.current;
    if (done || !wrapper) return;

    let seen = seenInMemory.has(key);
    try { seen ||= sessionStorage.getItem(key) === "1"; } catch { /* Almacenamiento no disponible. */ }
    if (seen) {
      setPhase("done");
      return;
    }

    const check = () => {
      if (!wrapper.getClientRects().length) {
        setPhase((current) => current === "done" ? current : "waiting");
        return;
      }
      if (!document.documentElement.dataset.cookieStartupReady || !measureLanding()) return;
      startup.disconnect();
      setPhase((current) => current === "waiting" ? "greeting" : current);
    };

    // El selector CSS detecta también portales y diálogos nativos. Solo se
    // observa el tamaño de la escena y la señal de arranque del documento.
    const visibility = new ResizeObserver(check);
    visibility.observe(wrapper);
    const startup = new MutationObserver(check);
    startup.observe(document.documentElement, { attributeFilter: ["data-cookie-startup-ready"] });
    window.addEventListener("resize", check);
    check();
    return () => {
      startup.disconnect();
      visibility.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [done, key, measureLanding]);

  useEffect(() => {
    if (phase !== "greeting") return;
    // La velocidad afecta al movimiento, no al tiempo de lectura del saludo.
    const timer = window.setTimeout(() => {
      if (!scene.current?.getClientRects().length) return;
      if (centered && measureLanding()) setPhase("flight");
      else finish();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [phase, centered, finish, measureLanding]);

  const active = phase === "greeting" || phase === "flight";
  useEffect(() => {
    if (!active) return;
    const skip = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !scene.current?.getClientRects().length) return;
      event.preventDefault();
      finish();
    };
    window.addEventListener("keydown", skip);
    return () => window.removeEventListener("keydown", skip);
  }, [active, finish]);

  useEffect(() => {
    if (!centered && phase === "flight") finish();
  }, [centered, phase, finish]);

  if (done) return null;
  const greeting = phase === "greeting";
  const hasHeadwear = outfit.includes("crown") || outfit.includes("graduation-cap");
  return (
    <div ref={scene} data-cookie-welcome={active ? centered ? "center" : "corner" : undefined}
      className={`pointer-events-none fixed inset-0 z-[36] ${hideUnderOverlay}`}>
      {active && landing && (
        <div className="absolute h-14 w-14 -translate-x-1/2 -translate-y-1/2"
          style={centered ? { left: "50%", top: "50%" } : { left: landing.x, top: landing.y }}>
          <AnimatePresence>
            {greeting && (
              <motion.div role="status" initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                exit={{ opacity: 0 }} transition={{ duration: animationDuration(0.2, animationSpeed) }}
                className={`absolute w-max max-w-[calc(100vw-2rem)] ${
                  centered
                    ? `bottom-full left-1/2 -translate-x-1/2 ${hasHeadwear ? "mb-12" : "mb-6"}`
                    : landing.y < 120 ? "top-full right-0 mt-3" : "bottom-full right-0 mb-6"
                }`}>
                <div className="app-glass rounded-2xl px-4 py-2 text-center text-sm font-medium shadow-lg [overflow-wrap:anywhere]">
                  Hola{name ? `, ${name}` : ""}, ¿qué tal?
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {centered && (
            <motion.button ref={skipButton} type="button" aria-label="Saltar saludo de Cookie"
              className="pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
              initial={{ x: 0, y: 0, scaleX: 0, scaleY: 0 }}
              animate={greeting
                ? { scaleX: [0, 2.35, 2.05, 2.15], scaleY: [0, 2.35, 2.05, 2.15] }
                : { x: [null, 0, landing.dx * 0.45, landing.dx, landing.dx, landing.dx],
                    y: [null, 5, landing.dy * 0.45 - 95, landing.dy, landing.dy - 7, landing.dy],
                    scaleX: [null, 2.37, 1.48, landing.scale * 1.16, landing.scale * 0.97, landing.scale],
                    scaleY: [null, 1.86, 1.7, landing.scale * 0.86, landing.scale * 1.05, landing.scale] }}
              transition={greeting
                ? { duration: animationDuration(0.5, animationSpeed), ease: "easeOut" }
                : { duration: animationDuration(0.66, animationSpeed), times: [0, 0.12, 0.46, 0.79, 0.91, 1], ease: "easeInOut" }}
              onAnimationComplete={() => {
                if (!greeting && scene.current?.getClientRects().length) finish();
              }}
              onClick={() => finish(true)}>
              <CookieOrb reduceMotion={false} idle={false} greet={greeting} size="floating"
                animationSpeed={animationSpeed} outfit={outfit} />
            </motion.button>
          )}
        </div>
      )}
    </div>
  );
}
