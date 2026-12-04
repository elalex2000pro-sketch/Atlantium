"use client";

import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { api, tokenStore } from "@/lib/api";
import { saveFileAs } from "@/lib/native-files";
import { currentStudioUserKey } from "@/lib/studio-pending";
import type { AiOutput } from "@/lib/types";

const sectionId = "materiales-anteriores";
const kindLabels: Record<string, string> = {
  summary: "Resumen",
  infographic: "Infografía",
  mindmap: "Mapa mental",
};

function materialText(output: AiOutput): string {
  if (output.kind === "summary") return output.content;
  try {
    const data: unknown = JSON.parse(output.content);
    return JSON.stringify(data, null, 2);
  } catch {
    return output.content;
  }
}

export function HistoricalMaterials({ userId }: { userId: string }) {
  const [open, setOpen] = useState(false);
  const [outputs, setOutputs] = useState<AiOutput[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    const openFromLink = () => {
      if (window.location.hash === "#" + sectionId) setOpen(true);
    };
    openFromLink();
    window.addEventListener("hashchange", openFromLink);
    return () => window.removeEventListener("hashchange", openFromLink);
  }, []);

  useEffect(() => {
    if (!open || outputs !== null || loadError) return;
    let active = true;
    const token = tokenStore.get();
    if (currentStudioUserKey(token) !== userId) return;
    api.studioOutputs().then((items) => {
      if (active && token === tokenStore.get()) {
        if (Array.isArray(items)) setOutputs(items);
        else setLoadError(true);
      }
    }).catch(() => {
      if (active && token === tokenStore.get()) setLoadError(true);
    });
    return () => { active = false; };
  }, [open, outputs, loadError, attempt, userId]);

  async function download(action: (token: string | null) => Promise<unknown>, error: string) {
    const token = tokenStore.get();
    if (currentStudioUserKey(token) !== userId || downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await action(token);
    } catch {
      if (token === tokenStore.get()) setDownloadError(error);
    } finally {
      setDownloading(false);
    }
  }

  return (
    <Card id={sectionId}>
      <details className="group/archive" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 p-5 text-[15px] font-semibold outline-offset-[-4px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          Materiales anteriores
          <ChevronDown aria-hidden="true" className="h-4 w-4 group-open/archive:rotate-180" />
        </summary>
        <CardContent className="space-y-3">
          <Button size="sm" variant="outline" disabled={downloading} onClick={() => void download(async (token) => {
            const messages = await api.assistantExport();
            if (token !== tokenStore.get()) return;
            if (!Array.isArray(messages)) throw new Error("Historial incompleto");
            const payload = { version: 1, exported_at: new Date().toISOString(), messages };
            await saveFileAs(
              new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
              "historial-del-asistente.json",
            );
          }, "No se pudo exportar el historial.")}>
            Exportar historial JSON
          </Button>
          {downloadError && <p role="alert" className="text-sm text-destructive">{downloadError}</p>}
          {open && outputs === null && !loadError && <p role="status" className="text-sm text-muted-foreground">Cargando materiales…</p>}
          {loadError && (
            <div className="space-y-2">
              <p role="alert" className="text-sm text-destructive">No se pudieron cargar los materiales anteriores.</p>
              <Button size="sm" variant="outline" onClick={() => {
                setLoadError(false);
                setAttempt((value) => value + 1);
              }}>Reintentar</Button>
            </div>
          )}
          {outputs?.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay materiales anteriores.</p>}
          {outputs?.map((output) => (
            <details key={output.id} className="rounded-2xl border border-white/50 px-3 dark:border-white/10">
              <summary className="cursor-pointer break-words py-3 text-sm font-medium">
                {output.title} <span className="font-normal text-muted-foreground">· {kindLabels[output.kind] ?? output.kind}</span>
              </summary>
              <p className="whitespace-pre-wrap break-words text-sm">{materialText(output) || "No hay texto guardado."}</p>
              <div className="flex flex-wrap gap-2 py-3">
                {output.output_document_id && (
                  <Button size="sm" variant="outline" disabled={downloading} onClick={() => {
                    const id = output.output_document_id;
                    if (id) void download(() => api.downloadFile(id, output.title + ".pdf"), "El PDF no está disponible o no se pudo descargar.");
                  }}>Descargar PDF</Button>
                )}
                <Button size="sm" variant="outline" disabled={downloading} onClick={() => void download(
                  () => api.downloadStudioWord(output.id, output.title + ".docx"),
                  "No se pudo exportar el material a Word.",
                )}>Exportar a Word</Button>
              </div>
            </details>
          ))}
        </CardContent>
      </details>
    </Card>
  );
}
