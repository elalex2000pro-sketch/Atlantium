"use client";

import { Handle, Position, useReactFlow, type NodeProps, type NodeTypes } from "@xyflow/react";
import { GripVertical } from "lucide-react";

import type { CanvasNode } from "@/lib/canvas-store";
import { cn } from "@/lib/utils";

function NoteNode({ id, data, selected }: NodeProps<CanvasNode>) {
  const { updateNodeData } = useReactFlow();
  const label = typeof data.label === "string" ? data.label : "";

  return (
    <div
      data-canvas-node="note"
      className={cn(
        "min-w-[190px] max-w-[280px] cursor-grab rounded-2xl border bg-[#fffdf4]/95 p-3 shadow-[0_16px_36px_-22px_rgba(20,24,38,0.5)] backdrop-blur-sm active:cursor-grabbing dark:bg-[#161a2b]/95",
        selected
          ? "border-[#0066FF] ring-2 ring-[#0066FF]/20 dark:border-[#8ab9ff]"
          : "border-amber-200/80 dark:border-white/10",
      )}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!h-2 !w-2 !border-0 !bg-[#0066FF] dark:!bg-[#8ab9ff]"
      />
      <div
        data-canvas-drag="note"
        title="Arrastra para mover la nota"
        className="mb-2 flex select-none items-center justify-between gap-2 border-b border-amber-900/10 pb-1.5 text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-400 dark:border-white/[0.07] dark:text-white/35"
      >
        <span className="flex items-center gap-1.5">
          <GripVertical className="h-3.5 w-3.5" strokeWidth={1.8} />
          Arrastrar
        </span>
        <span className="font-medium normal-case tracking-normal text-slate-400/80 dark:text-white/25">
          Nota
        </span>
      </div>
      <textarea
        value={label}
        onChange={(event) => updateNodeData(id, { label: event.target.value })}
        placeholder="Escribe una idea…"
        rows={4}
        className="nodrag nowheel w-full cursor-text resize-none bg-transparent text-[11.5px] leading-5 text-slate-700 outline-none placeholder:text-slate-400 dark:text-white/75 dark:placeholder:text-white/25"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-2 !w-2 !border-0 !bg-[#0066FF] dark:!bg-[#8ab9ff]"
      />
    </div>
  );
}

function ImageNode({ data, selected }: NodeProps<CanvasNode>) {
  const src = typeof data.src === "string" ? data.src : "";

  return (
    <div
      data-canvas-node="image"
      className={cn(
        "w-[220px] cursor-grab overflow-hidden rounded-2xl border bg-white/85 p-1.5 shadow-[0_16px_36px_-22px_rgba(20,24,38,0.5)] backdrop-blur-sm active:cursor-grabbing dark:bg-[#161a2b]/90",
        selected
          ? "border-[#0066FF] ring-2 ring-[#0066FF]/20 dark:border-[#8ab9ff]"
          : "border-white/60 dark:border-white/10",
      )}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!h-2 !w-2 !border-0 !bg-[#0066FF] dark:!bg-[#8ab9ff]"
      />
      <div
        data-canvas-drag="image"
        title="Arrastra para mover la imagen"
        className="mb-1.5 flex select-none items-center gap-1.5 px-1 text-[9px] font-semibold uppercase tracking-[0.1em] text-slate-400 dark:text-white/35"
      >
        <GripVertical className="h-3.5 w-3.5" strokeWidth={1.8} />
        Arrastrar
      </div>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          draggable={false}
          className="h-auto w-full rounded-xl object-cover"
        />
      ) : null}
      <Handle
        type="source"
        position={Position.Bottom}
        className="!h-2 !w-2 !border-0 !bg-[#0066FF] dark:!bg-[#8ab9ff]"
      />
    </div>
  );
}

export const nodeTypes = { note: NoteNode, image: ImageNode } as NodeTypes;
