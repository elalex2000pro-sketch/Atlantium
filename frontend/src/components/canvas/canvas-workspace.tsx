"use client";

import { useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type NodeProps,
  type NodeTypes,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowLeft,
  GripVertical,
  ImagePlus,
  Loader2,
  Maximize2,
  Save,
  StickyNote,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { saveCanvasBoard, type CanvasBoard, type CanvasNode } from "@/lib/canvas-store";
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

const nodeTypes = { note: NoteNode, image: ImageNode } as NodeTypes;

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(file);
  });
}

export function CanvasWorkspace({
  accountId,
  board,
  onBack,
  onChanged,
}: {
  accountId: string;
  board: CanvasBoard;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [nodes, setNodes, onNodesChange] = useNodesState<CanvasNode>(board.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(board.edges);
  const [instance, setInstance] = useState<ReactFlowInstance<CanvasNode, Edge> | null>(
    null,
  );
  const [name, setName] = useState(board.name);
  const [status, setStatus] = useState<"saved" | "saving" | "error">("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const ownerAccountIdRef = useRef(accountId);
  const mountedRef = useRef(true);
  const firstRun = useRef(true);
  const onChangedRef = useRef(onChanged);
  const nodesRef = useRef(nodes);
  const edgesRef = useRef(edges);
  const nameRef = useRef(name);
  const saveTimerRef = useRef<number | null>(null);
  const saveQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const saveSeqRef = useRef(0);
  const savedSeqRef = useRef(0);
  const hasPendingChangesRef = useRef(false);
  const dragSnapshot = useRef<Pick<CanvasBoard, "name" | "nodes" | "edges"> | null>(null);
  onChangedRef.current = onChanged;
  nodesRef.current = nodes;
  edgesRef.current = edges;
  nameRef.current = name;

  function persist(
    nextName: string,
    nextNodes: CanvasNode[],
    nextEdges: Edge[],
    targetSeq: number,
    options?: { silent?: boolean },
  ): Promise<boolean> {
    const ownerId = ownerAccountIdRef.current;
    if (mountedRef.current && !options?.silent) {
      setStatus("saving");
    }
    const write = saveQueueRef.current
      .catch(() => true)
      .then(async () => {
        try {
          await saveCanvasBoard(ownerId, {
            ...board,
            name: nextName,
            nodes: nextNodes,
            edges: nextEdges,
            updatedAt: Date.now(),
          });
          savedSeqRef.current = Math.max(savedSeqRef.current, targetSeq);
          if (savedSeqRef.current >= saveSeqRef.current) {
            hasPendingChangesRef.current = false;
          }
          if (mountedRef.current && !options?.silent) {
            if (savedSeqRef.current >= saveSeqRef.current) {
              setStatus("saved");
              setSaveError(null);
            }
            onChangedRef.current();
          }
          return true;
        } catch {
          hasPendingChangesRef.current = true;
          if (mountedRef.current && !options?.silent) {
            setStatus("error");
            setSaveError(
              "No se pudieron guardar los cambios en este dispositivo. Revisa el almacenamiento e inténtalo de nuevo.",
            );
          }
          return false;
        }
      });
    saveQueueRef.current = write;
    return write;
  }

  function clearSaveTimer() {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }

  function schedulePersist(targetSeq: number, delay = 900) {
    clearSaveTimer();
    setStatus("saving");
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void persist(nameRef.current, nodesRef.current, edgesRef.current, targetSeq);
    }, delay);
  }

  function handleNodeDragStart() {
    clearSaveTimer();
    hasPendingChangesRef.current = true;
    setStatus("saving");
  }

  function handleNodeDragStop(_event: unknown, _node: CanvasNode, moved: CanvasNode[]) {
    const positions = new Map(moved.map((item) => [item.id, item.position]));
    const nextNodes = nodesRef.current.map((item) => {
      const position = positions.get(item.id);
      return position ? { ...item, position, dragging: false } : item;
    });
    nodesRef.current = nextNodes;
    setNodes(nextNodes);
    clearSaveTimer();
    dragSnapshot.current = { nodes: nextNodes, name: nameRef.current, edges: edgesRef.current };
    saveSeqRef.current += 1;
    hasPendingChangesRef.current = true;
    setStatus("saving");
    void persist(nameRef.current, nextNodes, edgesRef.current, saveSeqRef.current);
  }

  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    // Omitir solo la escritura que ya se encoló al soltar. Una edición puede
    // llegar en el mismo instante, incluso antes de terminar esa escritura.
    const snapshot = dragSnapshot.current;
    dragSnapshot.current = null;
    if (snapshot?.nodes === nodes && snapshot.edges === edges && snapshot.name === name) return;
    saveSeqRef.current += 1;
    hasPendingChangesRef.current = true;
    schedulePersist(saveSeqRef.current);
    return clearSaveTimer;
    // `persist` se recrea en cada render; el guardado depende de los datos.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges, name]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearSaveTimer();
      // Si la sesión cambia o se abandona el editor con cambios pendientes,
      // vuelca los datos en la partición aislada de la cuenta propietaria.
      if (hasPendingChangesRef.current) {
        void persist(
          nameRef.current,
          nodesRef.current,
          edgesRef.current,
          saveSeqRef.current,
          { silent: true },
        );
      }
    };
    // Solo se ejecuta al montar/desmontar la instancia del tablero propietario.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function centerPoint() {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  function addNote() {
    const position = instance?.screenToFlowPosition(centerPoint()) ?? {
      x: 120 + Math.random() * 80,
      y: 120 + Math.random() * 80,
    };
    setNodes((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        type: "note",
        position,
        data: { label: "" },
        style: { width: 240 },
      },
    ]);
  }

  function addImage(src: string, position: { x: number; y: number }) {
    setNodes((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        type: "image",
        position,
        data: { src },
        style: { width: 220 },
      },
    ]);
  }

  async function handleFile(file: File, position?: { x: number; y: number }) {
    if (!file.type.startsWith("image/")) return;
    try {
      const src = await readImage(file);
      const point =
        position ?? instance?.screenToFlowPosition(centerPoint()) ?? { x: 160, y: 160 };
      addImage(src, point);
    } catch {
      setStatus("error");
      setSaveError("No se pudo leer la imagen seleccionada.");
    }
  }

  async function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    const position = instance?.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });
    await handleFile(file, position);
  }

  function deleteSelected() {
    setNodes((current) => current.filter((node) => !node.selected));
    setEdges((current) => current.filter((edge) => !edge.selected));
  }

  async function saveNow() {
    clearSaveTimer();
    saveSeqRef.current += 1;
    hasPendingChangesRef.current = true;
    await persist(nameRef.current, nodesRef.current, edgesRef.current, saveSeqRef.current);
  }

  async function goBack() {
    clearSaveTimer();
    if (hasPendingChangesRef.current || status === "error") {
      saveSeqRef.current += 1;
      hasPendingChangesRef.current = true;
      const ok = await persist(
        nameRef.current,
        nodesRef.current,
        edgesRef.current,
        saveSeqRef.current,
      );
      if (!ok) return;
    }
    onBack();
  }

  const onConnect = (connection: Connection) =>
    setEdges((current) =>
      addEdge(
        { ...connection, markerEnd: { type: MarkerType.ArrowClosed } },
        current,
      ),
    );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => void goBack()}
          className="h-8 rounded-xl px-2.5 text-[11px]"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Pizarras
        </Button>

        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-label="Nombre de la pizarra"
          className="min-w-[140px] flex-1 rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-[15px] font-semibold tracking-[-0.02em] text-slate-800 outline-none transition-colors hover:border-slate-300/50 focus:border-[#0066FF]/40 dark:text-white/85 dark:hover:border-white/10"
        />

        <span
          className={cn(
            "flex items-center gap-1 text-[10px] font-medium",
            status === "saved"
              ? "text-slate-400 dark:text-white/30"
              : status === "saving"
                ? "text-[#0066FF] dark:text-[#8ab9ff]"
                : "text-rose-500",
          )}
        >
          {status === "saving" ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                status === "saved" ? "bg-emerald-500" : "bg-rose-500",
              )}
            />
          )}
          {status === "saved" ? "Guardado" : status === "saving" ? "Guardando…" : "Error al guardar"}
        </span>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addNote}
          className="h-8 rounded-xl px-2.5 text-[11px]"
        >
          <StickyNote className="h-3.5 w-3.5" /> Nota
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => fileRef.current?.click()}
          className="h-8 rounded-xl px-2.5 text-[11px]"
        >
          <ImagePlus className="h-3.5 w-3.5" /> Imagen
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => instance?.fitView({ padding: 0.2 })}
          aria-label="Centrar la pizarra"
          title="Centrar"
          className="h-8 w-8 rounded-xl p-0"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={deleteSelected}
          aria-label="Eliminar lo seleccionado"
          title="Eliminar selección"
          className="h-8 w-8 rounded-xl p-0"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => void saveNow()}
          className="h-8 rounded-xl px-2.5 text-[11px]"
        >
          <Save className="h-3.5 w-3.5" /> Guardar
        </Button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void handleFile(file);
          }}
        />
      </div>

      {saveError ? (
        <div
          role="alert"
          data-canvas-save-error
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-300/50 bg-rose-50/70 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-400/20 dark:bg-rose-500/10 dark:text-rose-200"
        >
          <span>{saveError}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void saveNow()}
              className="rounded-lg bg-rose-600/10 px-2 py-1 text-[10.5px] font-semibold text-rose-700 transition-colors hover:bg-rose-600/20 dark:bg-rose-400/15 dark:text-rose-100"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => {
                clearSaveTimer();
                hasPendingChangesRef.current = false;
                onBack();
              }}
              className="rounded-lg px-2 py-1 text-[10.5px] font-medium text-rose-600/90 transition-colors hover:bg-rose-600/10 dark:text-rose-200/80"
            >
              Salir sin guardar
            </button>
          </div>
        </div>
      ) : null}

      <div
        ref={wrapperRef}
        onDrop={(event) => void onDrop(event)}
        onDragOver={(event) => event.preventDefault()}
        className="h-[calc(100dvh-19rem)] min-h-[520px] overflow-hidden rounded-[26px] border border-slate-300/45 bg-slate-50/60 shadow-lg shadow-slate-900/5 backdrop-blur-2xl dark:border-white/10 dark:bg-[#0b0f18]/45"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onInit={(flow) => setInstance(flow)}
          onNodeDragStart={handleNodeDragStart}
          onNodeDragStop={handleNodeDragStop}
          nodesDraggable
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.2}
          maxZoom={2.5}
          deleteKeyCode={["Backspace", "Delete"]}
          defaultEdgeOptions={{
            markerEnd: { type: MarkerType.ArrowClosed },
            style: { strokeWidth: 1.6 },
          }}
          connectionLineStyle={{ strokeWidth: 1.6 }}
          className="bg-transparent"
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={22}
            size={1.2}
            color="#94a3b8"
          />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor="#8ab9ff"
            maskColor="rgba(15,23,42,0.12)"
          />
        </ReactFlow>
      </div>

      <p className="text-[10.5px] text-slate-400 dark:text-white/30">
        Arrastra cada recuadro desde su cabecera · rueda para zoom · conecta los puntos para
        crear flechas · suelta una imagen desde tu equipo. Se guarda en este dispositivo.
      </p>
    </div>
  );
}
