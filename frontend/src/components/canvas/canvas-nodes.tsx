"use client";

import { Handle, Position, useReactFlow, type NodeProps, type NodeTypes } from "@xyflow/react";
import { GripVertical } from "lucide-react";

import type { CanvasNode } from "@/lib/canvas-store";
import { cn } from "@/lib/utils";

const handleClass = "!h-3 !w-3 !border-2 !border-white !bg-[#1069de] shadow-sm dark:!border-slate-900 dark:!bg-[#8ab9ff]";

function NodeFrame({ kind, selected, children }: {
  kind: "note" | "image";
  selected: boolean;
  children: React.ReactNode;
}) {
  const note = kind === "note";
  return (
    <div
      data-canvas-node={kind}
      className={cn(
        "cursor-grab rounded-2xl border shadow-[0_12px_26px_-18px_rgba(20,24,38,0.55)] backdrop-blur-sm focus-within:ring-2 focus-within:ring-primary/40 active:cursor-grabbing dark:bg-[#202637]/95",
        note
          ? "min-w-[190px] max-w-[280px] border-amber-200/80 bg-[#fffdf4]/95 p-3 dark:border-white/10"
          : "w-[220px] border-white/60 bg-white/90 p-1.5 dark:border-white/10",
        selected && "border-[#0066FF] ring-2 ring-[#0066FF]/20 dark:border-[#8ab9ff]",
      )}
    >
      <Handle type="target" position={Position.Top} className={handleClass} />
      <div
        data-canvas-drag={kind}
        title={note ? "Arrastra para mover la nota" : "Arrastra para mover la imagen"}
        className={cn(
          "flex select-none items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300",
          note ? "mb-2 h-7 border-b border-amber-900/15 pb-1.5 dark:border-white/15" : "mb-1.5 h-6 px-1",
        )}
      >
        <GripVertical className="h-3.5 w-3.5" strokeWidth={1.8} />
        Arrastrar
        <span className="ml-auto text-[10px] font-semibold uppercase tracking-[0.1em]">
          {note ? "Nota" : "Imagen"}
        </span>
      </div>
      {children}
      <Handle type="source" position={Position.Bottom} className={handleClass} />
    </div>
  );
}

function NoteNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const { updateNodeData } = useReactFlow();
  return (
    <NodeFrame kind="note" selected={selected}>
      <textarea
        data-note-id={id}
        aria-label="Contenido de la nota"
        value={typeof data.label === "string" ? data.label : ""}
        onChange={(event) => updateNodeData(id, { label: event.target.value })}
        placeholder="Escribe una idea…"
        rows={4}
        className="nodrag nowheel nopan block h-[88px] w-full cursor-text resize-none bg-transparent text-base leading-[22px] text-slate-800 outline-none placeholder:text-slate-500 md:text-[14px] dark:text-white/90 dark:placeholder:text-slate-400"
      />
    </NodeFrame>
  );
}

function ImageNode({ data, selected }: NodeProps<CanvasNode>) {
  const src = typeof data.src === "string" ? data.src : "";
  return (
    <NodeFrame kind="image" selected={selected}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt="Imagen de la pizarra"
          draggable={false}
          className="h-auto max-h-60 w-full rounded-xl object-contain"
        />
      ) : null}
    </NodeFrame>
  );
}

export const nodeTypes = { note: NoteNode, image: ImageNode } as NodeTypes;
