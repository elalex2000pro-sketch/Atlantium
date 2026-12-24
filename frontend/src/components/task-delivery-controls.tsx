"use client";

import { useEffect, useId, useState } from "react";
import { CheckCircle2, Paperclip, ShieldCheck, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api";
import { deliveryLabel } from "@/lib/task-delivery";
import type { DocumentFile, Task } from "@/lib/types";

export interface TaskDeliveryActions {
  onDeclareDelivery: (id: string, body: { note?: string; url?: string }) => Promise<void>;
  onUndoDelivery: (id: string) => Promise<void>;
}

export function TaskDeliveryControls({ task, onDeclareDelivery, onUndoDelivery }: TaskDeliveryActions & { task: Task }) {
  const formId = useId();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("");
  const [docs, setDocs] = useState<DocumentFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const delivered = task.delivery_status === "declared" || task.delivery_status === "confirmed";
  const confirmed = task.delivery_status === "confirmed";
  const link = task.delivery_url && /^https?:\/\//i.test(task.delivery_url) ? task.delivery_url : null;

  useEffect(() => {
    if (!editing) return;
    let active = true;
    void api
      .files(task.course_id ?? undefined)
      .then((list) => {
        if (active) setDocs(list);
      })
      .catch(() => {
        // Si falla la carga de documentos, se mantiene la entrega por enlace o nota.
      });
    return () => {
      active = false;
    };
  }, [editing, task.course_id]);

  function attachDocument(doc: DocumentFile) {
    if (typeof window !== "undefined") {
      setUrl(`${window.location.origin}/api/v1/files/${doc.id}/download`);
    }
    setNote((prev) => (prev.trim() ? prev : `Documento adjunto: ${doc.filename}`));
  }

  async function handleUpload(file: File | undefined) {
    if (!file || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded = await api.uploadFile(file, task.course_id ?? null);
      setDocs((prev) => [uploaded, ...prev]);
      attachDocument(uploaded);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo subir el documento.");
    } finally {
      setUploading(false);
    }
  }

  async function save(undo: boolean) {
    if (busy || uploading) return;
    setBusy(true);
    setError(null);
    try {
      if (undo) await onUndoDelivery(task.id);
      else await onDeclareDelivery(task.id, { note: note.trim() || undefined, url: url.trim() || undefined });
      setEditing(false);
      setNote("");
      setUrl("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo guardar la entrega. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-w-0 space-y-2 text-xs">
      {delivered ? (
        <>
          <p className={confirmed ? "flex items-start gap-1.5 font-medium text-primary" : "flex items-start gap-1.5 font-medium text-foreground"}>
            {confirmed ? <ShieldCheck className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
            <span>{deliveryLabel(task)}</span>
          </p>
          {task.delivered_at && <p className="text-muted-foreground">Fecha registrada: {new Date(task.delivered_at).toLocaleString("es-ES")}</p>}
          {task.delivery_note && <p className="whitespace-pre-wrap break-words text-foreground">{task.delivery_note}</p>}
          {link && <a href={link} target="_blank" rel="noopener noreferrer" className="block break-all text-primary underline">Abrir documento externo</a>}
          {!confirmed && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void save(true)}>{busy ? "Guardando…" : "Deshacer entrega"}</Button>}
        </>
      ) : editing ? (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void save(false); }}>
          <p className="text-muted-foreground">Solo se registra en Atlantium. No se envía nada a Moodle ni a Classroom.</p>
          <label className="block text-foreground" htmlFor={`${formId}-note`}>Nota (opcional)</label>
          <Input id={`${formId}-note`} value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} disabled={busy} placeholder="Por ejemplo: entregada en papel" />
          <label className="block text-foreground" htmlFor={`${formId}-url`}>Enlace al documento (opcional)</label>
          <Input id={`${formId}-url`} type="url" value={url} maxLength={2048} onChange={(event) => setUrl(event.target.value)} disabled={busy} placeholder="https://…" />

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {docs.length > 0 && (
              <label className="inline-flex items-center gap-1 text-foreground">
                <Paperclip className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                <select
                  aria-label="Elegir documento de Atlantium"
                  defaultValue=""
                  disabled={busy || uploading}
                  onChange={(e) => {
                    const doc = docs.find((d) => d.id === e.target.value);
                    if (doc) attachDocument(doc);
                  }}
                  className="max-w-[180px] rounded-md border border-border bg-background/80 px-2 py-1 text-xs"
                >
                  <option value="">Elegir documento…</option>
                  {docs.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.filename}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent">
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{uploading ? "Subiendo…" : "Subir archivo"}</span>
              <input
                type="file"
                className="sr-only"
                disabled={busy || uploading}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  void handleUpload(f);
                }}
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={busy || uploading}>{busy ? "Guardando…" : "Confirmar entrega"}</Button>
            <Button type="button" size="sm" variant="ghost" disabled={busy || uploading} onClick={() => { setEditing(false); setError(null); }}>Cancelar</Button>
          </div>
        </form>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={() => { setEditing(true); setError(null); }}>Marcar como entregada</Button>
      )}
      {error && <p role="alert" className="text-destructive">{error}</p>}
    </div>
  );
}
