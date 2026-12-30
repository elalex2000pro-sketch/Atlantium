"use client";
import { useEffect, useState } from "react";
import { api, apiRequest } from "@/lib/api";
import { getBookFile } from "@/lib/local-library";
import { loadCanvasBoard } from "@/lib/canvas-store";
import { officeRequest, type OfficeDocument } from "@/lib/office-storage";
import { type Item } from "@/lib/workspace";
import { verifyOwner } from "@/lib/workspace-actions";

async function read(owner: string, item: Item) {
  verifyOwner(owner);
  if (item.kind === "pdf") return getBookFile(owner, item.id);
  if (item.kind === "file") return api.fileBlob(item.id);
  if (item.kind === "note")
    return (await api.notebook(item.id, "no-store")).content;
  if (item.kind === "task")
    return (
      (
        await apiRequest<{ description: string }>("/api/v1/tasks/" + item.id, {
          cache: "no-store",
        })
      ).description || "Sin descripción"
    );
  if (item.kind === "board") {
    const b = await loadCanvasBoard(owner, item.id);
    return b
      ? b.nodes.length + " elementos · " + b.edges.length + " conexiones"
      : null;
  }
  const doc = await officeRequest<OfficeDocument>("/" + item.id);
  if (doc.kind === "sheet")
    return Object.entries(JSON.parse(doc.content || "{}"))
      .map(([k, v]) => k + "   " + String(v))
      .join("\n");
  const template = document.createElement("template");
  template.innerHTML = doc.content.replace(/<\/(p|div|li|h[1-6])>/gi, "\n");
  return template.content.textContent || "";
}

export default function Preview({
  owner,
  item,
}: {
  owner: string;
  item: Item;
}) {
  const [data, setData] = useState<{
    url?: string;
    type?: string;
    text?: string;
  }>({});
  useEffect(() => {
    let cancelled = false,
      url = "";
    void read(owner, item)
      .then((result) => {
        if (cancelled) return;
        verifyOwner(owner);
        if (result instanceof Blob) {
          url = URL.createObjectURL(result);
          setData({ url, type: result.type });
        } else setData({ text: result ?? "Material no disponible." });
      })
      .catch(() => {
        if (!cancelled) setData({ text: "No se pudo abrir la vista previa." });
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [owner, item]);
  return (
    <section className="space-y-3">
      <h3 className="break-words font-semibold">{item.title}</h3>
      {data.url ? (
        <>
          <a className="underline" href={data.url} download={item.title}>
            Descargar
          </a>
          {data.type === "application/pdf" ? (
            <iframe
              title="Vista previa del PDF"
              className="h-[55dvh] w-full"
              src={data.url}
            />
          ) : /^image\/(png|jpeg|webp|gif|avif)$/.test(data.type || "") ? (
            <Zoom url={data.url} />
          ) : (
            <p>Sin vista previa para este formato.</p>
          )}
        </>
      ) : (
        <pre className="whitespace-pre-wrap break-words font-sans">
          {data.text ?? "Cargando…"}
        </pre>
      )}
    </section>
  );
}
function Zoom({ url }: { url: string }) {
  const [zoom, set] = useState(100);
  return (
    <>
      <input
        type="range"
        min="50"
        max="300"
        aria-label="Ampliación"
        value={zoom}
        onChange={(e) => set(+e.target.value)}
      />
      <div className="max-h-[55dvh] overflow-auto">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt="Vista previa"
          className="max-w-none"
          style={{ width: zoom + "%" }}
        />
      </div>
    </>
  );
}
