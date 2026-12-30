"use client";

import {useWorkspaceView} from "@/hooks/use-workspace-view";
import {useAuth as useWorkspaceAuth} from "./auth-provider";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  Calculator,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  NotebookPen,
  PenTool,
  Plus,
  X,
} from "lucide-react";

import NotebooksPage from "@/app/notebooks/page";
import { AcademicOfficeView } from "@/components/academic-office-view";
import { CalculatorPanel } from "@/components/calculator";
import { DocumentsLibreOffice } from "@/components/documents-libreoffice";
import { usePreferences } from "@/components/preferences-provider";
import { PageHeader } from "@/components/ui/page-header";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { replaceNotebookLocation, requestNewNotebook } from "@/lib/documents";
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
  icon: typeof NotebookPen;
}[] = [
  { id: "notes", label: "Cuadernos", icon: NotebookPen },
  { id: "formal", label: "Documentos y hojas", icon: FileText },
  { id: "canvas", label: "Pizarras", icon: PenTool },
];

/**
 * Sección única de Documentos: reúne cuadernos, Academic Office (texto y hojas
 * de cálculo) y pizarras bajo pestañas compactas de una línea.
 */
export function DocumentsView() {
  const [nativeOfficeOpen, setNativeOfficeOpen] = useState(false);
  const {
    density,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
    animationSpeed,
  } = usePreferences();

  const {user:workspaceUser}=useWorkspaceAuth();
  const [kind, setKind] = useState<DocumentKind>("notes");
  const params = useSearchParams();
  useWorkspaceView(workspaceUser?.id,"documents",{kind},saved=>{
    if(["notes","formal","canvas"].includes(saved.kind))setKind(saved.kind);
  });
  const [chooserOpen, setChooserOpen] = useState(false);
  const [canvasRequested, setCanvasRequested] = useState(false);
  const canvasPending = useRef(false);
  const [formalRequested, setFormalRequested] = useState(false);
  const formalPending = useRef<FormalKind | null>(null);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);

  const toolsRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstChooserBtnRef = useRef<HTMLButtonElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  const isDetailed = density === "detailed";

  const intent=useRef("");
  useEffect(()=>{
    const next=params.get("new");
    if(params.get("board"))setKind("canvas");
    if(!next){intent.current="";return}
    if(intent.current===next || !["document","sheet","board"].includes(next))return;
    intent.current=next;
    const url=new URL(location.href);
    url.searchParams.delete("new");
    window.history.replaceState(null,"",url);
    if(next==="board"){setKind("canvas");canvasPending.current=true;setCanvasRequested(true)}
    else {setKind("formal");formalPending.current=next==="sheet"?"sheet":"document";setFormalRequested(true)}
  },[params]);

  // Ctrl+K también puede enlazar a un cuaderno desde Office o Pizarras.
  useEffect(() => {
    if (params.has("notebook") || params.has("addSource") || params.get("new") === "notebook") {
      setKind("notes");
    }
  }, [params]);

  function changeKind(next: DocumentKind) {
    if (next !== "notes") replaceNotebookLocation(null);
    setKind(next);
  }

  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );
  const panelDuration = allowPanelMotion ? animationDuration(0.2, animationSpeed) : 0;

  useEffect(() => {
    if (!toolsOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (toolsRef.current && !toolsRef.current.contains(event.target as Node)) {
        setToolsOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setToolsOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [toolsOpen]);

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
    changeKind(next);
    if (next === "formal") {
      formalPending.current = officeKind;
      setFormalRequested(true);
    } else if (next === "canvas") {
      canvasPending.current = true;
      setCanvasRequested(true);
    } else {
      requestNewNotebook();
    }
  }

  return (
    <div
      data-documents-view
      data-density={density}
      data-panel-id="editor"
      className="mx-auto w-full max-w-[2400px] space-y-4 px-4 pb-5 pt-2 sm:px-6 lg:px-8"
    >
      <PageHeader
        title="Documentos"
        subtitle={
          isDetailed
            ? "Cuadernos, documentos de texto, hojas de cálculo y pizarras."
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div ref={toolsRef} className="relative">
              <button
                type="button"
                onClick={() => setToolsOpen((value) => !value)}
                aria-expanded={toolsOpen}
                aria-haspopup="menu"
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-white/75 px-2.5 text-[12px] font-medium text-foreground/90 transition-colors hover:bg-black/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/[0.05] dark:hover:bg-white/[0.09]",
                  (toolsOpen || calculatorOpen) && "bg-black/[0.06] dark:bg-white/[0.1]",
                )}
              >
                <span>Herramientas</span>
                <ChevronDown className={cn("h-3.5 w-3.5 text-muted-foreground transition-transform", toolsOpen && "rotate-180")} />
              </button>

              <AnimatePresence>
                {toolsOpen ? (
                  <motion.div
                    role="menu"
                    aria-label="Herramientas de documentos"
                    initial={allowPanelMotion ? { opacity: 0, y: -4, scale: 0.98 } : false}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={allowPanelMotion ? { opacity: 0, y: -4, scale: 0.98 } : { opacity: 0 }}
                    transition={{ duration: panelDuration * 0.75, ease: [0.22, 1, 0.36, 1] }}
                    className="ws-surface absolute left-0 top-full z-40 mt-1.5 w-52 sm:left-auto sm:right-0 rounded-[10px] border border-black/[0.09] !bg-white/[0.96] p-1 shadow-lg backdrop-blur-xl dark:border-white/[0.11] dark:!bg-[#242424]/[0.98]"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setToolsOpen(false);
                        setCalculatorOpen((value) => !value);
                      }}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12.5px] font-medium text-foreground/90 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      <Calculator className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>{calculatorOpen ? "Ocultar calculadora" : "Calculadora"}</span>
                    </button>
                    <Link
                      href="/files#materiales-anteriores"
                      role="menuitem"
                      onClick={() => setToolsOpen(false)}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12.5px] font-medium text-foreground/90 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>Materiales anteriores</span>
                    </Link>
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </div>

            <button
              type="button"
              onClick={openChooser}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-primary px-3 text-[12.5px] font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="h-3.5 w-3.5" />
              Nuevo
            </button>
          </div>
        }
      />

      <div id="documents-workspace-tabs" className="flex flex-wrap items-center justify-between gap-2">
        <SegmentedControl
          ariaLabel="Tipo de documento"
          layoutId="documents-kind-tabs"
          className="max-sm:grid max-sm:w-full max-sm:grid-cols-3 max-sm:[&>button]:gap-0 max-sm:[&>button]:whitespace-normal max-sm:[&>button]:px-1"
          size="md"
          value={kind}
          onChange={changeKind}
          options={KIND_TABS.map((item) => {
            const Icon = item.icon;
            return {
              value: item.id,
              label: item.label,
              icon: <Icon className="hidden h-3.5 w-3.5 sm:block" strokeWidth={1.75} />,
            };
          })}
        />
      </div>

      {/* Espacio activo: nunca se remonta al cambiar densidad */}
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
              className="max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto overscroll-contain rounded-2xl border border-black/[0.08] bg-white/95 p-5 shadow-2xl backdrop-blur-2xl dark:border-white/10 dark:bg-slate-950/95"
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
    </div>
  );
}
