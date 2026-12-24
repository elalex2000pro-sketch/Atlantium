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
  const [capability, setCapability] = useState<"panel" | "experimental" | null>(null);

  useEffect(() => {
    const bridge = window.autopilotDesktop;
    if (bridge?.libreOfficePanel) setCapability("panel");
    else if (bridge?.libreOfficeInstallation) setCapability("experimental");
  }, []);

  return (
    <SettingsCard icon={FileText} title="LibreOffice" id="setting-libreoffice">
      {capability === "panel" ? (
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">Activa LibreOffice y consulta su instalación desde el panel local.</p>
          <LibreOfficeDock settings />
        </div>
      ) : capability === "experimental" ? (
        <ExperimentalLibreOfficeSettings />
      ) : (
        <p className="text-sm text-muted-foreground">La integración local está disponible en Atlantium para Windows.</p>
      )}
    </SettingsCard>
  );
}

function ExperimentalLibreOfficeSettings() {
  const [state, setState] = useState<LibreOfficeInstallationState>();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const bridge = window.autopilotDesktop?.libreOfficeInstallation;
    if (!bridge) return;
    let mounted = true;
    void bridge.status().then(async (value) => {
      if (!mounted) return;
      const current = value.detection === "idle" && !value.busy && !value.documentOpen &&
        !active.includes(value.progress.phase) ? await bridge.detect() : value;
      if (mounted) setState(current);
    }).catch(() => {
      if (mounted) setProblem("No se pudo consultar la instalación de LibreOffice.");
    });
    return () => { mounted = false; };
  }, []);

  const working = state ? active.includes(state.progress.phase) : false;
  const refreshing = pending || working || state?.busy;

  useEffect(() => {
    const bridge = window.autopilotDesktop?.libreOfficeInstallation;
    if (!bridge || !refreshing) return;
    const { status } = bridge;
    let disposed = false;
    let timer: number;
    async function refresh() {
      try {
        const next = await status();
        if (!disposed) setState(next);
      } catch {
        if (!disposed) setProblem("No se pudo consultar el progreso de LibreOffice.");
      } finally {
        if (!disposed) timer = window.setTimeout(refresh, 500);
      }
    }
    timer = window.setTimeout(refresh, 500);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [refreshing]);

  async function act(action: "detect" | "choose" | "install" | "cancel") {
    const bridge = window.autopilotDesktop?.libreOfficeInstallation;
    if (!bridge) return;
    setPending(true);
    setProblem("");
    try { setState(await bridge[action]()); }
    catch { setProblem("No se pudo completar la operación de LibreOffice."); }
    finally { setPending(false); }
  }

  if (!state) return <p className="text-sm" role={problem ? "alert" : "status"}>{problem || "Consultando la instalación…"}</p>;
  const { progress } = state;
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
  );
}
