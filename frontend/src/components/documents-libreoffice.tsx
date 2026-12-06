"use client";

import { useEffect, useRef, useState } from "react";
import type { LibreOfficeModule, LibreOfficeState } from "@/types/desktop";

const modules: { value: LibreOfficeModule; label: string }[] = [
  { value: "writer", label: "Writer" },
  { value: "calc", label: "Calc" },
  { value: "impress", label: "Impress" },
  { value: "draw", label: "Draw" },
  { value: "base", label: "Base" },
  { value: "math", label: "Math" },
];
const control = "rounded-lg border border-black/10 px-3 py-1.5 text-sm disabled:opacity-50 dark:border-white/15";

export function LibreOfficeDock({ settings = false, onVisibilityChange }: {
  settings?: boolean;
  onVisibilityChange?: (open: boolean) => void;
}) {
  const [available, setAvailable] = useState(false);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const dock = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let active = true;
    void window.autopilotDesktop?.libreOfficePanel?.status().then(state => {
      if (active) setAvailable(state.enabled);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!available) return;
    const bridge = window.autopilotDesktop?.libreOfficePanel;
    if (!bridge) return;
    let active = true;
    if (open && settings) dock.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
    void (open ? bridge.show() : bridge.hide()).catch(() => {
      if (active) { setFailed(true); setOpen(false); }
    });
    onVisibilityChange?.(open);
    return () => { active = false; };
  }, [available, onVisibilityChange, open, settings]);

  if (!available) return null;
  return <section aria-label="LibreOffice" className="space-y-2">
    <button className={control} type="button" aria-expanded={open} onClick={() => {
      setFailed(false);
      setOpen(!open);
    }}>
      {open ? settings ? "Ocultar controles de LibreOffice" : "Volver al editor web" :
        settings ? "Gestionar LibreOffice" : "Abrir LibreOffice"}
    </button>
    {failed && <p role="alert" className="text-sm">No se pudo mostrar el panel de LibreOffice.</p>}
    {open && <div ref={dock} data-libreoffice-dock aria-label="Panel local de LibreOffice" className={settings ?
      "h-56 w-full rounded-xl bg-slate-950/5 dark:bg-white/5" :
      "h-[max(260px,calc(100dvh-310px))] w-full rounded-xl bg-slate-950/5 dark:bg-white/5"} />}
  </section>;
}

export function DocumentsLibreOffice({ onVisibilityChange }: {
  onVisibilityChange: (open: boolean) => void;
}) {
  return <>
    <LibreOfficeDock onVisibilityChange={onVisibilityChange} />
    <ExperimentalDocumentsLibreOffice onVisibilityChange={onVisibilityChange} />
  </>;
}

function ExperimentalDocumentsLibreOffice({ onVisibilityChange }: {
  onVisibilityChange: (open: boolean) => void;
}) {
  const [state, setState] = useState<LibreOfficeState>();
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [module, setModule] = useState<LibreOfficeModule>("writer");

  useEffect(() => {
    const bridge = window.autopilotDesktop?.libreOffice;
    if (!bridge) return;
    let live = true;
    const refresh = () => {
      void bridge.status().then(value => {
        if (live) setState(value);
      }).catch(() => {});
    };
    refresh();
    const timer = expanded || state?.module ? window.setInterval(refresh, 450) : undefined;
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [expanded, state?.module]);

  const open = expanded || Boolean(state?.module);
  useEffect(() => {
    if (window.autopilotDesktop?.libreOffice) onVisibilityChange(open);
  }, [open, onVisibilityChange]);

  async function act(action: "detect" | "choose" | "create" | "open" | "save" | "saveAs" | "close" | "recover" | "discardDraft", id = "") {
    const bridge = window.autopilotDesktop?.libreOffice;
    if (!bridge) return;
    setBusy(true);
    setProblem("");
    try {
      if (action === "create") setState(await bridge.create(module));
      else if (action === "recover" || action === "discardDraft") setState(await bridge[action](id));
      else setState(await bridge[action]());
    } catch {
      setProblem("No se pudo completar la operación de LibreOffice.");
    } finally {
      setBusy(false);
    }
  }

  if (!state?.enabled) return null;
  if (!open) {
    return <button className={control} type="button" onClick={() => {
      setExpanded(true);
      if (state.detection === "idle") void act("detect");
    }}>Probar LibreOffice</button>;
  }

  return (
    <section aria-label="LibreOffice experimental" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-black/10 bg-white/70 p-2 dark:border-white/10 dark:bg-white/5">
        <span className="text-sm font-semibold">LibreOffice experimental</span>
        {!state.module ? (
          <>
            <span className="text-sm" role="status">
              {state.version ? state.version : busy || state.detection === "checking"
                ? "Buscando LibreOffice…" : "No se encontró una instalación compatible."}
            </span>
            <button type="button" className={control} disabled={busy} onClick={() => void act("choose")}>
              Seleccionar carpeta
            </button>
            <select className={control} aria-label="Módulo de LibreOffice" value={module}
              onChange={event => {
                const next = modules.find(item => item.value === event.target.value);
                if (next) setModule(next.value);
              }}>
              {modules.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
            <button type="button" className={control} disabled={busy || !state.version || !window.autopilotDesktop?.libreOffice?.create} onClick={() => void act("create")}>
              Crear documento
            </button>
            <button type="button" className={control} disabled={busy || !state.version || !window.autopilotDesktop?.libreOffice?.create} onClick={() => void act("open")}>
              Abrir archivo
            </button>
            <button type="button" className={control} onClick={() => setExpanded(false)}>Volver al editor web</button>
          </>
        ) : (
          <>
            <span role="status" className="text-sm">
              {modules.find(item => item.value === state.module)?.label} · {state.ready ? state.name : "Iniciando…"}
              {state.dirty && " · Cambios pendientes"}
            </span>
            <button type="button" className={control} disabled={busy || !state.ready} onClick={() => void act("save")}>Guardar</button>
            <button type="button" className={control} disabled={busy || !state.ready} onClick={() => void act("saveAs")}>Guardar como</button>
            <button type="button" className={control} disabled={busy} onClick={() => void act("close")}>Cerrar módulo</button>
          </>
        )}
      </div>
      {(problem || state.error) && <p role="alert" className="text-sm">{problem || state.error}</p>}
      {!state.module && Boolean(state.drafts?.length) && <ul aria-label="Borradores de LibreOffice" className="space-y-2">
        {state.drafts.map(draft => <li key={draft.id} className="flex flex-wrap items-center gap-2 text-sm">
          <span>{modules.find(item => item.value === draft.module)?.label} · {draft.name}</span>
          <button type="button" className={control} disabled={busy || !state.version}
            onClick={() => void act("recover", draft.id)}>Recuperar</button>
          <button type="button" className={control} disabled={busy}
            onClick={() => void act("discardDraft", draft.id)}>Descartar borrador</button>
        </li>)}
      </ul>}
      {state.module && <div data-libreoffice-experiment-slot
        className="h-[max(260px,calc(100dvh-330px))] w-full rounded-xl bg-slate-950/5 dark:bg-white/5" />}
    </section>
  );
}
