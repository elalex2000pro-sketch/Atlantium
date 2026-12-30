"use client";

import { FileSpreadsheet, FileText, Folder } from "lucide-react";

import type { OfficeDocument } from "@/lib/office-storage";
import { cn } from "@/lib/utils";

interface OfficeDocumentCardProps {
  doc: OfficeDocument;
  viewMode?: "grid" | "list";
  density?: "essential" | "detailed";
  onOpenTitle: () => void;
  onOpen: () => void;
  onSavePc: () => void;
  onRename: () => void;
  onMove: () => void;
  onDuplicate: () => void;
  onHistory: () => void;
  onDelete: () => void;
}

export function OfficeDocumentCard({
  doc,
  viewMode = "grid",
  density = "detailed",
  onOpenTitle,
  onOpen,
  onSavePc,
  onRename,
  onMove,
  onDuplicate,
  onHistory,
  onDelete,
}: OfficeDocumentCardProps) {
  const isSheet = doc.kind === "sheet";
  const isDetailed = density === "detailed";
  const Icon = isSheet ? FileSpreadsheet : FileText;

  return (
    <article data-material={"office:"+doc.id}
      className={cn(
        "glass-card group flex min-w-0 rounded-xl border border-black/[0.07] bg-white/70 text-sm transition-colors hover:border-black/[0.14] dark:border-white/[0.08] dark:bg-white/[0.04] dark:hover:border-white/[0.16]",
        viewMode === "grid"
          ? "flex-col justify-between gap-2.5 p-3.5"
          : "flex-wrap items-center gap-3 px-3.5 py-2.5",
      )}
    >
      <button
        type="button"
        className="flex min-w-0 flex-1 items-start gap-2.5 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
        onClick={onOpenTitle}
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-black/[0.05] text-slate-600 dark:bg-white/[0.08] dark:text-white/75">
          <Icon className="h-4 w-4" />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-[13px] font-semibold text-slate-900 group-hover:underline dark:text-white">
            {doc.title}
          </strong>
          {isDetailed ? (
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500 dark:text-white/50">
              <span>{isSheet ? "Hoja de cálculo" : "Documento"}</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                {doc.folder ? <Folder className="h-3 w-3" /> : null}
                {doc.folder || "Sin carpeta"}
              </span>
              <span>·</span>
              <span>{new Date(doc.updated_at).toLocaleString("es")}</span>
            </p>
          ) : (
            <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-white/50">
              {isSheet ? "Hoja de cálculo" : "Documento"}
              {doc.folder ? ` · ${doc.folder}` : ""}
            </p>
          )}
        </span>
      </button>

      <details className="relative shrink-0">
        <summary
          className="inline-flex h-8 cursor-pointer list-none items-center rounded-lg border border-black/[0.08] bg-white/75 px-2.5 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-white/75 dark:hover:bg-white/[0.12] dark:hover:text-white"
          aria-label={`Acciones de ${doc.title}`}
        >
          Acciones
        </summary>
        <div className="mt-1.5 flex flex-wrap gap-1 rounded-xl border border-black/[0.08] bg-white/95 p-1.5 shadow-sm dark:border-white/10 dark:bg-slate-950/95">
          <button
            type="button"
            className="h-7 rounded-md px-2 text-[11.5px] font-medium text-slate-700 hover:bg-black/[0.05] dark:text-white/80 dark:hover:bg-white/10"
            onClick={onOpen}
          >
            Abrir
          </button>
          <button
            type="button"
            className="h-7 rounded-md px-2 text-[11.5px] font-medium text-slate-700 hover:bg-black/[0.05] dark:text-white/80 dark:hover:bg-white/10"
            onClick={onSavePc}
          >
            Guardar en el PC
          </button>
          <button
            type="button"
            className="h-7 rounded-md px-2 text-[11.5px] font-medium text-slate-700 hover:bg-black/[0.05] dark:text-white/80 dark:hover:bg-white/10"
            onClick={onRename}
          >
            Renombrar
          </button>
          <button
            type="button"
            className="h-7 rounded-md px-2 text-[11.5px] font-medium text-slate-700 hover:bg-black/[0.05] dark:text-white/80 dark:hover:bg-white/10"
            onClick={onMove}
          >
            Mover a carpeta
          </button>
          <button
            type="button"
            className="h-7 rounded-md px-2 text-[11.5px] font-medium text-slate-700 hover:bg-black/[0.05] dark:text-white/80 dark:hover:bg-white/10"
            onClick={onDuplicate}
          >
            Duplicar
          </button>
          <button
            type="button"
            className="h-7 rounded-md px-2 text-[11.5px] font-medium text-slate-700 hover:bg-black/[0.05] dark:text-white/80 dark:hover:bg-white/10"
            onClick={onHistory}
          >
            Historial
          </button>
          <button
            type="button"
            className="h-7 rounded-md px-2 text-[11.5px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-500/15"
            onClick={onDelete}
          >
            Borrar
          </button>
        </div>
      </details>
    </article>
  );
}
