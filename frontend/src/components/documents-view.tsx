"use client";

import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Calculator,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  NotebookPen,
  PenTool,
  Plus,
  X,
} from "lucide-react";

import NotebooksPage from "@/app/notebooks/page";
import { AcademicOfficeView } from "@/components/academic-office-view";
import { useAuth } from "@/components/auth-provider";
import { CalculatorPanel } from "@/components/calculator";
import { DocumentsLibreOffice } from "@/components/documents-libreoffice";
import { usePreferences } from "@/components/preferences-provider";
import { requestNewNotebook } from "@/lib/documents";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import { lockBodyScroll } from "@/lib/scroll-lock";
import { cn } from "@/lib/utils";

const CanvasView = dynamic(
  () =>
    import("@/components/canvas/canvas-view").then((module) => ({
      default: module.CanvasView,
    })),
  { ssr: false },
);

type DocumentKind = "notes" | "formal" | "canvas";
type FormalKind = "document" | "sheet";

const KIND_TABS: {
  id: DocumentKind;
  label: string;
  description: string;
  icon: typeof NotebookPen;
}[] = [
  {
    id: "notes",
    label: "Cuadernos",
    description: "Apuntes rápidos y plantillas",
    icon: NotebookPen,
  },
  {
    id: "formal",
    label: "Documentos y hojas",
    description: "Texto y hojas de cálculo",
    icon: FileText,
  },
  {
    id: "canvas",
    label: "Pizarras",
    description: "Mapas y esquemas",
    icon: PenTool,
  },
];

const BAR_COLLAPSED_KEY_PREFIX = "atlantium:documents:bar-collapsed:";

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Sin almacenamiento persistente seguimos en memoria. */
  }
}

/**
 * Sección única de Documentos: reúne cuadernos, Academic Office (texto y hojas
 * de cálculo) y pizarras bajo un explorador sobrio con barra plegable.
 */
export function DocumentsView() {
  const [nativeOfficeOpen, setNativeOfficeOpen] = useState(false);
  const { user } = useAuth();
  const {
    density,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
    navigationMotion,
    animationSpeed,
  } = usePreferences();

  const [kind, setKind] = useState<DocumentKind>("notes");
  const [chooserOpen, setChooserOpen] = useState(false);
  const [pendingNew, setPendingNew] = useState<"notes" | null>(null);
  const [canvasRequested, setCanvasRequested] = useState(false);
  const canvasPending = useRef(false);
  const [formalRequested, setFormalRequested] = useState(false);
  const formalPending = useRef<FormalKind | null>(null);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [barCollapsed, setBarCollapsed] = useState(false);

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstChooserBtnRef = useRef<HTMLButtonElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  const userScope = user?.id ? String(user.id) : "local";
  const isDetailed = density === "detailed";

  const allowEntryMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    navigationMotion,
  );
  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );
  const entryDuration = allowEntryMotion ? animationDuration(0.2, animationSpeed) : 0;
  const panelDuration = allowPanelMotion ? animationDuration(0.2, animationSpeed) : 0;

  useEffect(() => {
    setBarCollapsed(readStorage(`${BAR_COLLAPSED_KEY_PREFIX}${userScope}`) === "1");
  }, [userScope]);

  const toggleBarCollapsed = useCallback(() => {
    setBarCollapsed((current) => {
      const next = !current;
      writeStorage(`${BAR_COLLAPSED_KEY_PREFIX}${userScope}`, next ? "1" : "0");
      return next;
    });
  }, [userScope]);

  // Si el apunte se crea desde otra pestaña, primero se monta la vista de
  // cuadernos y después se solicita la creación única.
  useEffect(() => {
    if (kind === "notes" && pendingNew === "notes") {
      requestNewNotebook();
      setPendingNew(null);
    }
  }, [kind, pendingNew]);

  const consumeCanvasRequest = useCallback(() => {
    // Claim synchronously so a repeated mount effect cannot create a second board.
    if (!canvasPending.current) return false;
    canvasPending.current = false;
    setCanvasRequested(false);
    return true;
  }, []);

  const consumeFormalRequest = useCallback(() => {
    // Claim synchronously so remounting AcademicOfficeView never creates a duplicate file.
    const next = formalPending.current;
    if (!next) return null;
    formalPending.current = null;
    setFormalRequested(false);
    return next;
  }, []);

  const closeChooser = useCallback(() => {
    setChooserOpen(false);
    const previous = lastFocusRef.current;
    lastFocusRef.current = null;
    if (previous && document.contains(previous)) {
      window.requestAnimationFrame(() => previous.focus());
    }
  }, []);

  const openChooser = useCallback(() => {
    lastFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setChooserOpen(true);
  }, []);

  useEffect(() => {
    if (!chooserOpen) return;
    firstChooserBtnRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeChooser();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    const releaseScrollLock = lockBodyScroll();
    window.addEventListener("keydown", onKey);
    return () => {
      releaseScrollLock();
      window.removeEventListener("keydown", onKey);
    };
  }, [chooserOpen, closeChooser]);

  function create(next: DocumentKind, officeKind: FormalKind = "document") {
    setChooserOpen(false);
    lastFocusRef.current = null;
    setKind(next);
    if (next === "formal") {
      formalPending.current = officeKind;
      setFormalRequested(true);
    } else if (next === "canvas") {
      canvasPending.current = true;
      setCanvasRequested(true);
    } else {
      setPendingNew("notes");
    }
  }

  const handleTabKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % KIND_TABS.length;
    else if (event.key === "ArrowLeft")
      nextIndex = (index - 1 + KIND_TABS.length) % KIND_TABS.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = KIND_TABS.length - 1;
    if (nextIndex === null) return;
    event.preventDefault();
    setKind(KIND_TABS[nextIndex].id);
    tabRefs.current[nextIndex]?.focus();
  };

  return (
    <motion.div
      data-documents-view
      data-density={density}
      data-panel-id="editor"
      initial={allowEntryMotion ? { opacity: 0, y: 6 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: entryDuration, ease: [0.22, 1, 0.36, 1] }}
      className="mx-auto w-full max-w-[2400px] space-y-3.5 px-4 pb-5 pt-3 sm:px-6 lg:px-8"
    >
      <header
        data-documents-header
        className="flex flex-wrap items-end justify-between gap-3"
      >
        <div className="min-w-0">
          <h1 className="text-[28px] font-semibold leading-[1.1] tracking-[-0.03em] text-slate-900 dark:text-white sm:text-[32px]">
            Documentos
          </h1>
          {isDetailed && !barCollapsed ? (
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-white/50">
              Cuadernos, documentos de texto, hojas de cálculo y pizarras en un solo lugar.
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={toggleBarCollapsed}
            aria-expanded={!barCollapsed}
            aria-controls="documents-workspace-tabs"
            aria-label={barCollapsed ? "Mostrar barra de espacios" : "Plegar barra de espacios"}
            title={barCollapsed ? "Mostrar barra de espacios" : "Plegar barra de espacios"}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white/70 px-2.5 text-[12px] font-medium text-slate-700 transition-colors hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.11]"
          >
            {barCollapsed ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">{barCollapsed ? "Espacios" : "Plegar"}</span>
          </button>

          <button
            type="button"
            onClick={() => setCalculatorOpen((value) => !value)}
            aria-expanded={calculatorOpen}
            aria-controls="documents-calculator"
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-[12px] font-medium transition-colors",
              calculatorOpen
                ? "border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-950"
                : "border-black/[0.08] bg-white/70 text-slate-700 hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.11]",
            )}
          >
            <Calculator className="h-3.5 w-3.5" />
            Calculadora
          </button>

          <button
            type="button"
            onClick={openChooser}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-[12.5px] font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-white/90"
          >
            <Plus className="h-3.5 w-3.5" />
            Nuevo
          </button>
        </div>
      </header>

      <AnimatePresence initial={false}>
        {!barCollapsed ? (
          <motion.div
            id="documents-workspace-tabs"
            key="documents-tabs-bar"
            initial={allowPanelMotion ? { opacity: 0, height: 0 } : false}
            animate={{ opacity: 1, height: "auto" }}
            exit={allowPanelMotion ? { opacity: 0, height: 0 } : { opacity: 0 }}
            transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div
              role="tablist"
              aria-label="Tipo de documento"
              className="grid grid-cols-3 gap-1.5 rounded-xl border border-black/[0.07] bg-white/55 p-1 backdrop-blur-xl dark:border-white/[0.08] dark:bg-white/[0.04]"
            >
              {KIND_TABS.map((item, index) => {
                const active = kind === item.id;
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    ref={(node) => {
                      tabRefs.current[index] = node;
                    }}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    tabIndex={active ? 0 : -1}
                    onClick={() => setKind(item.id)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                    className={cn(
                      "flex min-w-0 items-center gap-2 rounded-lg px-2.5 text-left transition-colors sm:px-3",
                      isDetailed ? "py-2" : "py-1.5",
                      active
                        ? "bg-white text-slate-950 shadow-sm dark:bg-white/[0.14] dark:text-white"
                        : "text-slate-600 hover:bg-white/60 hover:text-slate-900 dark:text-white/60 dark:hover:bg-white/[0.07] dark:hover:text-white",
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-7 w-7 shrink-0 items-center justify-center rounded-md",
                        active
                          ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                          : "bg-black/[0.05] text-slate-500 dark:bg-white/[0.08] dark:text-white/60",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12.5px] font-semibold">
                        {item.label}
                      </span>
                      {isDetailed ? (
                        <span className="hidden truncate text-[10.5px] text-slate-500 dark:text-white/45 sm:block">
                          {item.description}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Espacio activo: nunca se remonta al plegar barras ni cambiar densidad */}
      <DocumentsLibreOffice onVisibilityChange={setNativeOfficeOpen} />
      <div className="min-w-0" hidden={nativeOfficeOpen}>
        {kind === "notes" ? (
          <NotebooksPage />
        ) : kind === "formal" ? (
          <AcademicOfficeView
            consumeCreateRequest={formalRequested ? consumeFormalRequest : undefined}
          />
        ) : (
          <CanvasView consumeCreateRequest={canvasRequested ? consumeCanvasRequest : undefined} />
        )}
      </div>

      <div id="documents-calculator">
        <CalculatorPanel
          open={calculatorOpen}
          onClose={() => setCalculatorOpen(false)}
        />
      </div>

      <AnimatePresence>
        {chooserOpen ? (
          <motion.div
            key="documents-new-overlay"
            initial={allowPanelMotion ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: allowPanelMotion ? animationDuration(0.16, animationSpeed) : 0 }}
            className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm"
            onClick={closeChooser}
          >
            <motion.div
              ref={dialogRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="documents-new-title"
              initial={allowPanelMotion ? { opacity: 0, scale: 0.96, y: 6 } : false}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={allowPanelMotion ? { opacity: 0, scale: 0.96, y: 6 } : { opacity: 0 }}
              transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
              className="w-full max-w-2xl rounded-2xl border border-black/[0.08] bg-white/95 p-5 shadow-2xl backdrop-blur-2xl dark:border-white/10 dark:bg-slate-950/95"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2
                    id="documents-new-title"
                    className="text-lg font-semibold tracking-[-0.02em] text-slate-900 dark:text-white"
                  >
                    ¿Qué quieres crear?
                  </h2>
                  <p className="mt-0.5 text-[12px] text-slate-500 dark:text-white/50">
                    Elige el tipo de espacio para abrirlo directamente.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={closeChooser}
                  aria-label="Cerrar"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-white/45 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                <button
                  ref={firstChooserBtnRef}
                  type="button"
                  onClick={() => create("notes")}
                  className="group flex items-start gap-3 rounded-xl border border-black/[0.08] bg-white/70 p-3.5 text-left transition-colors hover:border-slate-400/60 hover:bg-white dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25 dark:hover:bg-white/[0.08]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900/5 text-slate-700 dark:bg-white/10 dark:text-white">
                    <NotebookPen className="h-4.5 w-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-slate-900 dark:text-white">
                      Cuaderno (apunte rápido)
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-4 text-slate-500 dark:text-white/50">
                      Notas estructuradas con plantillas de estudio.
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => create("formal", "document")}
                  className="group flex items-start gap-3 rounded-xl border border-black/[0.08] bg-white/70 p-3.5 text-left transition-colors hover:border-slate-400/60 hover:bg-white dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25 dark:hover:bg-white/[0.08]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900/5 text-slate-700 dark:bg-white/10 dark:text-white">
                    <FileText className="h-4.5 w-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-slate-900 dark:text-white">
                      Documento de texto
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-4 text-slate-500 dark:text-white/50">
                      Editor formal con exportación a Word, HTML y PDF.
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => create("formal", "sheet")}
                  className="group flex items-start gap-3 rounded-xl border border-black/[0.08] bg-white/70 p-3.5 text-left transition-colors hover:border-slate-400/60 hover:bg-white dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25 dark:hover:bg-white/[0.08]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900/5 text-slate-700 dark:bg-white/10 dark:text-white">
                    <FileSpreadsheet className="h-4.5 w-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-slate-900 dark:text-white">
                      Hoja de cálculo
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-4 text-slate-500 dark:text-white/50">
                      Tablas con fórmulas y exportación a CSV o Excel.
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => create("canvas")}
                  className="group flex items-start gap-3 rounded-xl border border-black/[0.08] bg-white/70 p-3.5 text-left transition-colors hover:border-slate-400/60 hover:bg-white dark:border-white/10 dark:bg-white/[0.04] dark:hover:border-white/25 dark:hover:bg-white/[0.08]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900/5 text-slate-700 dark:bg-white/10 dark:text-white">
                    <PenTool className="h-4.5 w-4.5" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-semibold text-slate-900 dark:text-white">
                      Pizarra infinita
                    </span>
                    <span className="mt-0.5 block text-[11.5px] leading-4 text-slate-500 dark:text-white/50">
                      Lienzo libre para mapas conceptuales y esquemas.
                    </span>
                  </span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.div>
  );
}
