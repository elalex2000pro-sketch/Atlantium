"use client";

import {useSaveStatus} from "@/hooks/use-save-status";
import { useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";
import {
  addEdge,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type ReactFlowInstance,
  type XYPosition,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  ArrowLeft,
  ImagePlus,
  Loader2,
  Maximize2,
  Save,
  StickyNote,
  Trash2,
  Undo2,
} from "lucide-react";

import { nodeTypes } from "@/components/canvas/canvas-nodes";
import { Button } from "@/components/ui/button";
import { findCanvasSlot, revealCanvasItem } from "@/lib/canvas-placement";
import { saveCanvasBoard, type CanvasBoard, type CanvasNode } from "@/lib/canvas-store";
import { registerDesktopRestartGuard } from "@/lib/desktop-updater";
import { cn } from "@/lib/utils";

type Selection = Pick<CanvasBoard, "nodes" | "edges">;
const fitOptions = { padding: 0.18, maxZoom: 1.05 };
const labels = {
  "node.a11yDescription.default": "Pulsa Intro para seleccionar, usa las flechas para mover y Supr para eliminar.",
  "node.a11yDescription.ariaLiveMessage": ({ x, y }: XYPosition) => `Elemento en la posición ${x}, ${y}.`,
  "edge.a11yDescription.default": "Pulsa Intro para seleccionar la conexión y Supr para eliminarla.",
  "controls.ariaLabel": "Vista de la pizarra",
  "controls.zoomIn.ariaLabel": "Acercar",
  "controls.zoomOut.ariaLabel": "Alejar",
  "controls.fitView.ariaLabel": "Ver toda la pizarra",
  "minimap.ariaLabel": "Mapa de la pizarra",
  "handle.ariaLabel": "Punto de conexión",
};

function nodeBox(node: CanvasNode) {
  return {
    ...node.position,
    width: node.measured?.width ?? Number(node.style?.width ?? 270),
    height: node.measured?.height ?? (node.type === "image" ? 284 : 150),
  };
}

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
  const [imageError, setImageError] = useState(false);
  const [deleted, setDeleted] = useState<Selection | null>(null);
  const hasSelection = nodes.some((node) => node.selected) || edges.some((edge) => edge.selected);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<{ id: string; trigger: Element | null } | null>(null);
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
    if (window.matchMedia("(max-width: 767px)").matches) {
      workspaceRef.current?.scrollIntoView({ block: "start" });
    }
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

  useSaveStatus("Pizarra", status==="error"?"Error de guardado":status==="saving"?"Guardando":"En este dispositivo",()=>{
    if(!hasPendingChangesRef.current&&status!=="error")return;
    clearSaveTimer();
    void persist(nameRef.current,nodesRef.current,edgesRef.current,++saveSeqRef.current);
  });
  const statusRef = useRef(status);
  statusRef.current = status;
  const persistRef = useRef(persist);
  persistRef.current = persist;

  useEffect(() => {
    const flushCanvas = () => {
      clearSaveTimer();
      if (hasPendingChangesRef.current) {
        saveSeqRef.current += 1;
        void persistRef.current(
          nameRef.current,
          nodesRef.current,
          edgesRef.current,
          saveSeqRef.current,
          { silent: true },
        );
      }
    };
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasPendingChangesRef.current && statusRef.current !== "error") return;
      flushCanvas();
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("pagehide", flushCanvas);
    window.addEventListener("beforeunload", warnBeforeUnload);
    const unregister = registerDesktopRestartGuard("canvas-workspace", async () => {
      clearSaveTimer();
      if (
        hasPendingChangesRef.current ||
        statusRef.current === "saving" ||
        statusRef.current === "error"
      ) {
        saveSeqRef.current += 1;
        hasPendingChangesRef.current = true;
        const ok = await persistRef.current(
          nameRef.current,
          nodesRef.current,
          edgesRef.current,
          saveSeqRef.current,
        );
        if (!ok || hasPendingChangesRef.current) {
          return {
            source: "canvas",
            message:
              "Pizarras: no se pudieron guardar los últimos cambios de la pizarra abierta. Pulsa Guardar en la pizarra y revisa el espacio disponible antes de actualizar.",
          };
        }
      } else {
        const queuedOk = await saveQueueRef.current.catch(() => false);
        if (!queuedOk || hasPendingChangesRef.current) {
          return {
            source: "canvas",
            message:
              "Pizarras: hay una escritura pendiente en la pizarra abierta. Pulsa Guardar antes de reiniciar y actualizar.",
          };
        }
      }
      return null;
    });
    return () => {
      window.removeEventListener("pagehide", flushCanvas);
      window.removeEventListener("beforeunload", warnBeforeUnload);
      unregister();
    };
  }, []);

  useEffect(() => {
    // React Flow mantiene oculto el nodo hasta que lo ha medido. No robar el
    // foco si el usuario ya se ha desplazado a otro control mientras tanto.
    const request = pendingFocus.current;
    if (!request || !nodes.some((node) => node.id === request.id && node.measured?.width)) return;
    pendingFocus.current = null;
    if (document.activeElement === request.trigger) {
      wrapperRef.current
        ?.querySelector<HTMLTextAreaElement>(`[data-note-id="${request.id}"]`)
        ?.focus({ preventScroll: true });
    }
  }, [nodes]);

  function insertItem(src?: string, drop?: XYPosition) {
    const panel = wrapperRef.current;
    if (!instance || !panel || !mountedRef.current) return;
    const screen = { width: panel.clientWidth, height: panel.clientHeight };
    const camera = instance.getViewport();
    const view = {
      x: -camera.x / camera.zoom,
      y: -camera.y / camera.zoom,
      width: screen.width / camera.zoom,
      height: screen.height / camera.zoom,
    };
    const size = src ? { width: 220, height: 284 } : { width: 240, height: 150 };
    // Respetar la posición elegida al soltar una imagen manualmente.
    const position = drop ?? findCanvasSlot(nodesRef.current.map(nodeBox), size, view);
    const id = crypto.randomUUID();
    const item = {
      id,
      type: src ? "image" : "note",
      position,
      data: src ? { src } : { label: "" },
      style: { width: size.width },
    };
    if (!src && window.matchMedia("(pointer: fine)").matches) {
      pendingFocus.current = { id, trigger: document.activeElement };
    }
    nodesRef.current = [...nodesRef.current, item];
    setNodes(nodesRef.current);
    const next = revealCanvasItem(camera, screen, { ...position, ...size });
    if (next) void instance.setViewport(next);
  }

  async function handleFile(file: File, position?: XYPosition) {
    setImageError(false);
    try {
      if (!file.type.startsWith("image/")) throw new Error("Formato de imagen incorrecto");
      const src = await readImage(file);
      const image = new Image();
      image.src = src;
      await image.decode();
      insertItem(src, position);
    } catch {
      if (mountedRef.current) setImageError(true);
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
    // Mismo camino que Supr. React Flow incluye las conexiones dependientes.
    void instance?.deleteElements({
      nodes: nodes.filter((node) => node.selected),
      edges: edges.filter((edge) => edge.selected),
    });
  }

  function undoDeletion() {
    if (!deleted) return;
    // Recuperar solo lo eliminado. Se mantienen los textos y conexiones posteriores.
    setNodes((current) => [...current, ...deleted.nodes.map((node) => ({ ...node, selected: false }))]);
    setEdges((current) => deleted.edges.reduce(
      (restored, edge) => addEdge({ ...edge, selected: false }, restored), current,
    ));
    setDeleted(null);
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
    <div ref={workspaceRef} className="scroll-mt-[calc(4.25rem+env(safe-area-inset-top,0px))] space-y-2.5">
      <div className="flex flex-col gap-1 lg:flex-row lg:items-center lg:gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void goBack()}
            aria-label="Pizarras"
            title="Volver a Pizarras"
            className="h-9 rounded-xl px-2.5 text-[13px]"
          >
            <ArrowLeft /> <span className="hidden sm:inline">Pizarras</span>
          </Button>

          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-label="Nombre de la pizarra"
            className="h-11 min-w-0 flex-1 truncate rounded-lg border border-transparent bg-transparent px-1.5 py-1 text-base font-semibold tracking-[-0.02em] text-foreground outline-none transition-colors hover:border-slate-300/50 focus:border-primary/60 focus:text-clip md:h-9"
          />

          <span
            role="status"
            className={cn(
              "flex items-center gap-1 text-[11px] font-medium md:text-[12px]",
              status === "saved"
                ? "text-slate-600 dark:text-slate-300"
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
        </div>
        <div role="group" aria-label="Herramientas de la pizarra"
          className="flex items-center justify-between gap-0.5 max-sm:[&>button]:h-12 max-sm:[&>button]:w-[16%] max-sm:[&>button]:flex-col max-sm:[&>button]:gap-1 max-sm:[&>button]:px-0 max-sm:[&>button]:text-[10px] sm:justify-end sm:gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!instance}
            aria-label="Nota"
            title="Añadir nota"
            onClick={() => insertItem()}
            className="h-9 rounded-xl px-2 text-[13px] sm:px-3"
          >
            <StickyNote /> Nota
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileRef.current?.click()}
            disabled={!instance}
            aria-label="Imagen"
            title="Añadir imagen"
            className="h-9 rounded-xl px-2 text-[13px] sm:px-3"
          >
            <ImagePlus /> Imagen
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => instance?.fitView(fitOptions)}
            aria-label="Centrar la pizarra"
            title="Centrar"
            className="h-9 w-9 rounded-xl p-0"
          >
            <Maximize2 /> <span className="sm:hidden">Centrar</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={deleteSelected}
            disabled={!hasSelection || !instance}
            aria-label="Eliminar lo seleccionado"
            title="Eliminar selección"
            className="h-9 w-9 rounded-xl p-0 hover:bg-rose-500/10 hover:text-rose-600"
          >
            <Trash2 /> <span className="sm:hidden">Borrar</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={undoDeletion}
            disabled={!deleted}
            aria-label="Deshacer eliminación"
            title="Deshacer la última eliminación"
            className="h-9 w-9 rounded-xl p-0 enabled:text-primary"
          >
            <Undo2 /> <span className="sm:hidden">Deshacer</span>
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void saveNow()}
            aria-label="Guardar"
            title="Guardar"
            className="h-9 rounded-xl px-2 text-[13px] sm:px-3"
          >
            <Save /> Guardar
          </Button>
          <input
            ref={fileRef}
            aria-label="Archivo de imagen"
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
      </div>

      {imageError && (
        <div role="alert" className="flex items-center justify-between gap-2 text-sm text-rose-700 dark:text-rose-300">
          No se pudo leer la imagen. Prueba con otro archivo.
          <button type="button" className="p-2 underline" onClick={() => setImageError(false)}>Cerrar</button>
        </div>
      )}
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
        className="h-[calc(100dvh-17.5rem)] min-h-[270px] overflow-hidden rounded-[18px] border border-slate-300/60 bg-slate-50/70 shadow-lg shadow-slate-900/5 backdrop-blur-2xl md:h-[calc(100dvh-19rem)] md:min-h-[410px] dark:border-white/10 dark:bg-[#0b0f18]/45"
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onDelete={setDeleted}
          ariaLabelConfig={labels}
          onInit={(flow) => setInstance(flow)}
          onNodeDragStart={handleNodeDragStart}
          onNodeDragStop={handleNodeDragStop}
          nodesDraggable
          nodeTypes={nodeTypes}
          fitView
          fitViewOptions={fitOptions}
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
          <Controls showInteractive={false} showFitView={false} orientation="horizontal"
            className="!overflow-hidden !rounded-lg !shadow-md [&>button]:!h-8 [&>button]:!w-9 [&>button]:!text-slate-700" />
          {nodes.length > 4 && (
            <MiniMap
              className="hidden md:block"
              style={{ width: 144, height: 96 }}
              pannable
              zoomable
              nodeColor="#8ab9ff"
              maskColor="rgba(15,23,42,0.12)"
            />
          )}
        </ReactFlow>
      </div>

      <p className="text-[12px] leading-5 text-muted-foreground">
        <span className="font-medium text-foreground">Guardado local en este dispositivo.</span>{" "}
        Arrastra por la cabecera y une los puntos azules para conectar ideas.
      </p>
    </div>
  );
}
