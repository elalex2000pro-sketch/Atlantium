"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  ArrowRight,
  CalendarRange,
  Check,
  GraduationCap,
  Settings,
  X,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { DensityPicker } from "@/components/settings/density-picker";
import { usePreferences, type InterfaceStyle } from "@/components/preferences-provider";
import { InterfaceStylePicker } from "@/components/settings/interface-style-picker";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { cn } from "@/lib/utils";

const STEPS = [
  {
    title: "Planificador",
    icon: CalendarRange,
    instruction: "Añade la entrega más próxima y elige su fecha. Si sabes cuánto vas a tardar, indica también la duración.",
    example: "Comentario de texto",
    detail: "Literatura · Mañana · 30 min",
    hint: "Abre un día del calendario para ver las clases y tareas que coinciden.",
  },
  {
    title: "Académico",
    icon: GraduationCap,
    instruction: "Crea tus asignaturas y apunta las fechas de examen. Puedes dejar la nota en blanco hasta que la recibas.",
    example: "Examen de genética",
    detail: "Biología · Pendiente de nota",
    hint: "Cuando tengas la nota, edita el examen para actualizar tu media.",
  },
  {
    title: "Ajustes",
    icon: Settings,
    instruction: "En Apariencia puedes cambiar el estilo y elegir cuánta información ves en cada pantalla.",
    example: "Vista esencial",
    detail: "Menos detalles en pantalla",
    hint: "Si usas un ordenador compartido, cierra la sesión al terminar.",
  },
];

interface OnboardingModalProps {
  /**
   * Se llama al completar o saltar. El padre es quien guarda la marca
   * persistente (`hasCompletedOnboarding_v1`) y desmonta el modal.
   */
  onClose: () => void;
}

export function OnboardingModal({ onClose }: OnboardingModalProps) {
  const { showAppearanceIntro, interfaceStyle, setInterfaceStyle, density, setVisualPreferences } = usePreferences();
  const [showStyleQuestion, setShowStyleQuestion] = useState(showAppearanceIntro);
  const [selectedStyle, setSelectedStyle] = useState<InterfaceStyle>(interfaceStyle);
  const [selectedDensity, setSelectedDensity] = useState(density);
  const [stepIndex, setStepIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const step = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;

  const finishStyleQuestion = (apply: boolean) => {
    setInterfaceStyle(apply ? selectedStyle : interfaceStyle);
    if (apply) setVisualPreferences({ density: selectedDensity });
    setShowStyleQuestion(false);
  };

  const next = useCallback(() => {
    setStepIndex((current) => Math.min(current + 1, STEPS.length - 1));
  }, []);

  const previous = useCallback(() => {
    setStepIndex((current) => Math.max(current - 1, 0));
  }, []);

  const finish = useCallback(() => {
    onClose();
  }, [onClose]);

  // Bloquea el scroll de la página y devuelve el foco al cerrar.
  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // El diálogo está en un portal. Ocultar el resto del espacio de estudio
    // a la navegación por teclado y lector de pantalla mientras dure el tour.
    const workspace = document.querySelector<HTMLElement>(".app-shell");
    const wasInert = workspace?.inert ?? false;
    if (workspace) workspace.inert = true;
    const releaseScrollLock = lockBodyScroll();

    return () => {
      if (workspace) workspace.inert = wasInert;
      releaseScrollLock();
      previousFocusRef.current?.focus?.();
    };
  }, []);

  // Escape = saltar (y persistir). Tab queda atrapado; las flechas mueven
  // entre pasos sin robar el foco a los botones.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finish();
        return;
      }

      if (event.key === "Tab") {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusable = Array.from(
          dialog.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((element) => element.offsetParent !== null);

        if (focusable.length === 0) {
          event.preventDefault();
          dialog.focus();
          return;
        }

        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement === dialog)
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
        return;
      }

      if (
        showStyleQuestion ||
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }

      if (event.key === "ArrowRight") {
        event.preventDefault();
        next();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        previous();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [finish, next, previous, showStyleQuestion]);

  useEffect(() => {
    primaryRef.current?.focus({ preventScroll: true });
    dialogRef.current?.parentElement?.scrollTo(0, 0);
  }, [showStyleQuestion]);

  if (typeof document === "undefined") return null;

  const Icon = step.icon;

  return createPortal(
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center overflow-y-auto bg-slate-950/45 p-3 backdrop-blur-md dark:bg-black/55 sm:p-6"
      role="presentation"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        aria-describedby="onboarding-description"
        tabIndex={-1}
        data-onboarding
        className="animate-pop relative my-auto w-full max-w-[500px] rounded-[26px] border border-white/60 bg-[#fafbfd]/[0.985] p-5 text-slate-900 shadow-2xl backdrop-blur-xl focus:outline-none dark:border-white/15 dark:bg-[#101b30]/[0.985] dark:text-slate-50 sm:p-7"
      >
        {showStyleQuestion ? (
          <div className="space-y-5">
            <div>
              <h2 id="onboarding-title" className="text-[22px] font-semibold tracking-tight">
                ¿Qué estilo prefieres?
              </h2>
              <p id="onboarding-description" className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                Puedes cambiarlo después en Ajustes, en Apariencia.
              </p>
            </div>
            <InterfaceStylePicker label="Estilo de interfaz" value={selectedStyle} onChange={setSelectedStyle} />
            <div className="space-y-2">
              <p className="text-sm font-semibold">Densidad de interfaz</p>
              <DensityPicker value={selectedDensity} onChange={setSelectedDensity} />
              <p className="text-[13px] leading-5 text-slate-600 dark:text-slate-300">
                {selectedDensity === "essential"
                  ? "La vista compacta muestra solo lo esencial para centrarte en una tarea."
                  : "La vista completa muestra más información de un vistazo."}
              </p>
            </div>
            <div className="flex items-center justify-between gap-2">
              <Button variant="ghost" className="min-h-11" onClick={() => finishStyleQuestion(false)}>
                Omitir
              </Button>
              <Button ref={primaryRef} className="min-h-11 bg-[#1956c8] px-5 text-white hover:bg-[#1549af]"
                onClick={() => finishStyleQuestion(true)}>
                Continuar <ArrowRight aria-hidden="true" />
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-medium text-slate-600 dark:text-slate-300">
                Atlantium · Paso {stepIndex + 1} de {STEPS.length}
              </span>
              <button type="button" className="flex min-h-11 items-center gap-1 rounded-lg px-1 text-[13px] font-medium text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"
                onClick={finish}>
                Saltar tour <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="flex items-center gap-1" role="group" aria-label="Progreso del tour">
              {STEPS.map((item, index) => (
                <button key={item.title} type="button" onClick={() => setStepIndex(index)}
                  aria-label={`Ir al paso ${index + 1}: ${item.title}`}
                  aria-current={index === stepIndex ? "step" : undefined}
                  className="group flex h-9 flex-1 items-center rounded-lg">
                  <span className={cn("h-1.5 w-full rounded-full transition-colors",
                    index === stepIndex ? "bg-blue-600 dark:bg-blue-400"
                      : "bg-slate-200 group-hover:bg-blue-300 dark:bg-slate-700 dark:group-hover:bg-blue-800")} />
                </button>
              ))}
            </div>
            <div aria-live="polite" aria-atomic="true">
              <div key={step.title} className="animate-fade-up mt-3">
                <h2 id="onboarding-title" className="flex items-center gap-3 text-2xl font-semibold tracking-tight">
                  <Icon aria-hidden="true" className="h-6 w-6 text-blue-700 dark:text-blue-300" />
                  {step.title}
                </h2>
                <p id="onboarding-description" className="mt-3 text-[15px] leading-6">
                  {step.instruction}
                </p>
                <div className="my-5 rounded-2xl border border-blue-200/70 bg-blue-50/80 px-4 py-3 dark:border-blue-300/15 dark:bg-blue-400/10">
                  <span className="text-xs font-medium text-blue-800 dark:text-blue-200">Ejemplo</span>
                  <p className="mt-0.5 font-semibold">{step.example}</p>
                  <span className="text-[13px] text-slate-600 dark:text-slate-300">{step.detail}</span>
                </div>
                <p className="text-sm leading-5 text-slate-600 dark:text-slate-300">{step.hint}</p>
              </div>
            </div>
            <div className="mt-6 flex items-center justify-between gap-2">
              <Button variant="ghost" onClick={previous} disabled={stepIndex === 0} className="min-h-11 px-2">
                <ArrowLeft aria-hidden="true" /> Anterior
              </Button>
              <Button ref={primaryRef} onClick={isLast ? finish : next}
                className="min-h-11 bg-[#1956c8] px-4 text-white hover:bg-[#1549af]">
                {isLast ? <>Empezar <Check aria-hidden="true" /></> : <>Siguiente <ArrowRight aria-hidden="true" /></>}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
