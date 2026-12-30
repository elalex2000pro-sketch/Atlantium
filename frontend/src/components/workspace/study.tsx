"use client";
import { useState } from "react";
import NotebooksPage from "@/app/notebooks/page";
import { openSection } from "@/lib/workspace";

export default function Study({
  page,
  bookId,
  title,
  side,
  width,
  jump,
  resize,
  swap,
  close,
}: {
  page: number;
  bookId: string;
  title: string;
  side: boolean;
  width: number;
  jump: (page: number) => void;
  resize: (n: number) => void;
  swap: () => void;
  close: () => void;
}) {
  const [reading, setReading] = useState(false);
  const [compact, setCompact] = useState(false);
  return (
    <aside
      aria-label="Cuaderno de estudio"
      className={
        "study-notebook " +
        (side ? "study-left " : "") +
        (reading ? "study-reading" : "")
      }
      style={{ width: width + "%" }}
    >
      <div className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b bg-background p-2 text-xs">
        <button
          className="study-toggle rounded-lg border p-2"
          onClick={() => setReading(!reading)}
        >
          {reading ? "Apuntes" : "Ver PDF"}
        </button>
        <button className="study-desktop rounded-lg border p-2" onClick={swap}>
          Intercambiar
        </button>
        <label className="study-desktop">
          Ancho{" "}
          <input
            className="w-16 align-middle"
            type="range"
            min="34"
            max="60"
            value={width}
            onChange={(e) => resize(+e.target.value)}
          />
        </label>
        <button
          className="rounded-lg border p-2"
          onClick={() => openSection("Materiales")}
        >
          Mi espacio
        </button>
        <button className="rounded-lg border p-2" onClick={close}>
          Cerrar apuntes
        </button>
      </div>
      <div
        hidden={reading}
        className={"space-y-2 p-2 " + (compact ? "study-compact" : "")}
      >
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            className="rounded-lg border p-2"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("atl-cite", {
                  detail: { page, bookId, title },
                }),
              )
            }
          >
            Vincular página {page}
          </button>
          <button
            className="rounded-lg border p-2"
            onClick={() => setCompact(!compact)}
          >
            {compact ? "Ver cuadernos" : "Concentración"}
          </button>
        </div>
        <div onClickCapture={(event) => {
          if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          const link = (event.target as Element).closest<HTMLAnchorElement>("a[data-citation]");
          if (!link || link.pathname !== location.pathname) return;
          event.preventDefault();
          jump(Number(link.dataset.citation));
          if (window.matchMedia("(max-width: 899px)").matches) setReading(true);
        }}>
          <NotebooksPage />
        </div>
      </div>
    </aside>
  );
}
