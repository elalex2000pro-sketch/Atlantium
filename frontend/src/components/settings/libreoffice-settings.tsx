"use client";

import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SettingsCard } from "@/components/settings/settings-ui";
import { LibreOfficeDock } from "@/components/documents-libreoffice";
import type { LibreOfficeInstallationState } from "@/types/desktop";

const active = ["checking", "downloading", "verifying", "confirming", "installing"];
const phaseLabels: Partial<Record<LibreOfficeInstallationState["progress"]["phase"], string>> = {
  checking: "Comprobando instalaciones…",
  downloading: "Descargando el instalador oficial…",
  verifying: "Verificando el instalador…",
  confirming: "Esperando confirmación…",
  installing: "Completa el asistente de Windows.",
  done: "LibreOffice instalado y detectado.",
  canceled: "Operación cancelada.",
};

export function LibreOfficeSettings() {
  return <>
    <LibreOfficeDock settings />
    <ExperimentalLibreOfficeSettings />
  </>;
}

function ExperimentalLibreOfficeSettings() {
  const [state, setState] = useState<LibreOfficeInstallationState>();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const bridge = window.autopilotDesktop?.libreOfficeInstallation;
    if (!bridge) return;
    let mounted = true;
    const refresh = (action: "detect" | "status") => {
      void bridge[action]().then(value => {
        if (mounted) setState(value);
      }).catch(() => {});
    };
    refresh("status");
    refresh("detect");
    const timer = window.setInterval(() => refresh("status"), 500);
    return () => { mounted = false; window.clearInterval(timer); };
  }, []);

  async function act(action: "detect" | "choose" | "install" | "cancel") {
    const bridge = window.autopilotDesktop?.libreOfficeInstallation;
    if (!bridge) return;
    setPending(true);
    setProblem("");
    try { setState(await bridge[action]()); }
    catch { setProblem("No se pudo completar la operación de LibreOffice."); }
    finally { setPending(false); }
  }

  if (!state) return null;
  const { progress } = state;
  const working = active.includes(progress.phase);
  const disabled = pending || working || state.busy || state.documentOpen;
  const percent = progress.total ? Math.min(100, Math.floor((progress.received ?? 0) * 100 / progress.total)) : undefined;
  const status = {
    idle: "Pendiente de comprobación",
    checking: "Buscando LibreOffice…",
    missing: "No instalado",
    incompatible: "Instalación incompatible o sin verificar",
    available: "Disponible",
  }[state.detection];

  return (
    <SettingsCard icon={FileText} title="LibreOffice experimental" id="setting-libreoffice">
      <div className="space-y-3">
        <p className="text-sm" role="status">{status}{state.version && ` · ${state.version}`}</p>
        {state.detection === "available" && state.version && Number.parseInt(state.version, 10) < 26 && (
          <p className="text-xs">Base requiere LibreOffice 26 o posterior.</p>
        )}
        {state.detection === "missing" && !state.supported && (
          <p className="text-xs">La instalación requiere Windows 10 2004 o posterior, o Windows 11 x64.</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => void act("detect")}>Volver a detectar</Button>
          <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => void act("choose")}>Seleccionar carpeta</Button>
          {state.detection === "missing" && state.supported && (
            <Button type="button" size="sm" disabled={disabled} onClick={() => void act("install")}>Descargar e instalar LibreOffice</Button>
          )}
          {["checking", "downloading", "verifying"].includes(progress.phase) && (
            <Button type="button" size="sm" variant="outline" disabled={pending} onClick={() => void act("cancel")}>Cancelar</Button>
          )}
        </div>
        {phaseLabels[progress.phase] && <p className="text-xs" role="status">{phaseLabels[progress.phase]}</p>}
        {progress.phase === "downloading" && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <progress aria-label="Descarga de LibreOffice" className="w-full max-w-xs accent-current" value={percent} max={100} />
            <span>{percent === undefined ? `${Math.floor((progress.received ?? 0) / 1048576)} MiB` : `${percent} %`}</span>
          </div>
        )}
        {(problem || state.error || progress.error) && <p role="alert" className="text-xs">{problem || state.error || progress.error}</p>}
      </div>
    </SettingsCard>
  );
}
