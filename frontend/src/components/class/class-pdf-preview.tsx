"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, apiBase, tokenStore } from "@/lib/api";
import { normalizeFilename } from "@/lib/filename";
import type { DocumentFile } from "@/lib/types";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

export default function ClassPdfPreview({ file, onClose }: {
  file: DocumentFile;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [data, setData] = useState<{ data: Uint8Array } | null>(null);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(0);
  const [token] = useState(() => tokenStore.get());
  const current = useSyncExternalStore(tokenStore.subscribe, tokenStore.get, () => null);
  const { id, class_id: classId, size_bytes: size } = file;
  const filename = normalizeFilename(file.filename);

  useEffect(() => {
    const modal = dialog.current!;
    const container = viewport.current!;
    modal.showModal();
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(container);
    return () => {
      observer.disconnect();
      modal.close();
    };
  }, []);

  useEffect(() => {
    if (!token || token !== current || !classId) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      // El autor puede conservar acceso al archivo tras salir. Exigir además membresía vigente.
      const files = await api.classFiles(classId!, { signal, cache: "no-store" });
      if (signal.aborted || token !== tokenStore.get()) return;
      if (!files.some(item => item.id === id && item.class_id === classId)) {
        setError("Este archivo ya no está disponible en el aula.");
        return;
      }
      const response = await fetch(`${apiBase()}/api/v1/files/${id}/download`, {
        headers: { Authorization: `Bearer ${token}` }, signal, cache: "no-store",
      });
      if (response.status !== 200) {
        await response.body?.cancel();
        setError(response.status === 206 ? "El PDF está incompleto." :
          response.status >= 500 ? "Almacenamiento no disponible. Inténtalo más tarde." :
          "Archivo no disponible o sin permiso de lectura.");
        return;
      }
      const bytes = await response.arrayBuffer();
      if (signal.aborted || token !== tokenStore.get()) return;
      if (!bytes.byteLength || bytes.byteLength !== size) {
        setError("El PDF está incompleto.");
        return;
      }
      setData({ data: new Uint8Array(bytes) });
    }
    load().catch(() => {
      if (!signal.aborted) setError("No se pudo acceder al PDF. Comprueba tu conexión y tus permisos.");
    });
    return () => controller.abort();
  }, [classId, current, id, size, token]);

  const failure = !token || current !== token ? "La sesión ha cambiado." : error;
  const invalid = () => setError("No se pudo leer este PDF.");
  return (
    <dialog ref={dialog} aria-label={filename} onCancel={onClose}
      className="m-auto h-[92dvh] w-[96vw] max-w-5xl rounded-xl border bg-background text-foreground shadow-xl backdrop:bg-black/50 backdrop:backdrop-blur-sm">
      <div className="flex h-full flex-col">
        <header className="flex items-center gap-2 border-b px-3 py-2">
          <h2 className="min-w-0 flex-1 truncate font-medium">{filename}</h2>
          {pages > 0 && !failure && <>
            <Button variant="ghost" size="icon" aria-label="Página anterior" disabled={page === 1}
              onClick={() => setPage(page - 1)}><ChevronLeft /></Button>
            <span aria-live="polite" className="whitespace-nowrap tabular-nums">{page} / {pages}</span>
            <Button variant="ghost" size="icon" aria-label="Página siguiente" disabled={page === pages}
              onClick={() => setPage(page + 1)}><ChevronRight /></Button>
          </>}
          <Button variant="ghost" size="icon" aria-label="Cerrar PDF" onClick={onClose}><X /></Button>
        </header>
        <div ref={viewport} className="min-h-0 flex-1 overflow-auto bg-muted/50 text-center">
          {failure ? <p role="alert" className="p-6">{failure}</p> : !data ?
            <p role="status" className="p-6">Abriendo PDF…</p> :
            <Document file={data} loading="Abriendo PDF…" onLoadSuccess={({ numPages }) => setPages(numPages)}
              onLoadError={invalid} onSourceError={invalid} onPassword={invalid}>
              {width > 0 && <Page key={page} pageNumber={page} width={width}
                devicePixelRatio={Math.min(window.devicePixelRatio, 2)}
                onLoadSuccess={() => viewport.current?.scrollTo(0, 0)}
                onLoadError={invalid} onRenderError={invalid} loading="Cargando página…"
                renderTextLayer={false} renderAnnotationLayer={false} />}
            </Document>}
        </div>
      </div>
    </dialog>
  );
}
