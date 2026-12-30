"use client";
import {useWorkspaceRefresh} from "@/hooks/use-workspace-view";
import { localTrash,changeLocal } from "@/lib/workspace";

import {useSearchParams} from "next/navigation";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState } from "react";
import { Clock3, Loader2, Network, Plus, Trash2, X } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import {
  CanvasSessionChangedError,
  createCanvasBoard,

  hasLegacyCanvasData,
  listCanvasBoards,
  loadCanvasBoard,
  type CanvasBoard,
  type CanvasBoardMeta,
} from "@/lib/canvas-store";
import { cn } from "@/lib/utils";

const CanvasWorkspace = dynamic(
  () =>
    import("@/components/canvas/canvas-workspace").then((module) => ({
      default: module.CanvasWorkspace,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-[calc(100dvh-19rem)] min-h-[520px] items-center justify-center rounded-[26px] border border-slate-300/45 bg-slate-100/50 dark:border-white/10 dark:bg-white/[0.03]">
        <Loader2 className="h-5 w-5 animate-spin text-[#0066FF] dark:text-[#8ab9ff]" />
      </div>
    ),
  },
);

function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

/** Lista y editor de pizarras infinitas guardadas en el dispositivo. */
export function CanvasView({ consumeCreateRequest }: { consumeCreateRequest?: () => boolean }) {
  const { user, loading: authLoading } = useAuth();
  const accountId = user?.id ? String(user.id) : null;
  const activeAccountIdRef = useRef<string | null>(accountId);
  activeAccountIdRef.current = accountId;

  const [boards, setBoards] = useState<CanvasBoardMeta[]>([]);
  const [loadedOwnerId, setLoadedOwnerId] = useState<string | null>(null);
  const [active, setActive] = useState<{ ownerId: string; board: CanvasBoard } | null>(null);
  const [loading, setLoading] = useState(true);
  const [creatingOwnerId, setCreatingOwnerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasLegacyData, setHasLegacyData] = useState(false);
  const [legacyNoticeDismissed, setLegacyNoticeDismissed] = useState(false);

  const loadForAccount = useCallback(
    async (ownerId: string, options?: { preserveError?: boolean }) => {
      try {
        const nextBoards = await listCanvasBoards(ownerId);
        if (activeAccountIdRef.current !== ownerId) return;
        setBoards(nextBoards);
        setLoadedOwnerId(ownerId);
        if (!options?.preserveError) {
          setError(null);
        }
      } catch {
        if (activeAccountIdRef.current !== ownerId) return;
        setBoards([]);
        setLoadedOwnerId(ownerId);
        setError("No se pudieron leer las pizarras guardadas.");
      } finally {
        if (activeAccountIdRef.current === ownerId) {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    setBoards([]);
    setActive(null);
    setError(null);
    setCreatingOwnerId(null);
    setHasLegacyData(false);
    setLegacyNoticeDismissed(false);

    if (authLoading) {
      setLoading(true);
      return () => {
        cancelled = true;
      };
    }

    if (!accountId) {
      setLoadedOwnerId(null);
      setLoading(false);
      return () => {
        cancelled = true;
      };
    }

    const ownerId = accountId;
    setLoading(true);

    void (async () => {
      try {
        const [nextBoards, legacy] = await Promise.all([
          listCanvasBoards(ownerId),
          hasLegacyCanvasData(),
        ]);
        if (cancelled || activeAccountIdRef.current !== ownerId) return;
        setBoards(nextBoards);
        setHasLegacyData(legacy);
        setLoadedOwnerId(ownerId);
        setError(null);
      } catch {
        if (cancelled || activeAccountIdRef.current !== ownerId) return;
        setBoards([]);
        setLoadedOwnerId(ownerId);
        setError("No se pudieron leer las pizarras guardadas.");
      } finally {
        if (!cancelled && activeAccountIdRef.current === ownerId) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accountId, authLoading]);

  const createBoard = useCallback(async () => {
    const ownerId = activeAccountIdRef.current;
    if (!ownerId) return;
    setCreatingOwnerId(ownerId);
    try {
      const board = await createCanvasBoard(ownerId, undefined, {
        isCurrentAccount: () => activeAccountIdRef.current === ownerId,
      });
      if (activeAccountIdRef.current !== ownerId) return;
      setActive({ ownerId, board });
      try{changeLocal(ownerId,"board",board.id,{opened:new Date().toISOString()})}catch{}
      setLoadedOwnerId(ownerId);
      setError(null);
      await loadForAccount(ownerId);
    } catch (err) {
      if (err instanceof CanvasSessionChangedError || activeAccountIdRef.current !== ownerId) {
        return;
      }
      setLoadedOwnerId(ownerId);
      setError("No se pudo crear la pizarra. Revisa el espacio de almacenamiento.");
    } finally {
      if (activeAccountIdRef.current === ownerId) {
        setCreatingOwnerId(null);
      }
    }
  }, [loadForAccount]);

  useEffect(() => {
    if (authLoading || !accountId) return;
    if (consumeCreateRequest?.()) void createBoard();
  }, [accountId, authLoading, consumeCreateRequest, createBoard]);

  async function openBoard(id: string) {
    const ownerId = activeAccountIdRef.current;
    if (!ownerId) return;
    try {
      const board = await loadCanvasBoard(ownerId, id);
      if (activeAccountIdRef.current !== ownerId) return;
      if (!board) {
        setLoadedOwnerId(ownerId);
        setError("Esa pizarra no existe o no pertenece a esta cuenta.");
        await loadForAccount(ownerId, { preserveError: true });
        return;
      }
      setError(null);
      setActive({ ownerId, board });
      try{changeLocal(ownerId,"board",board.id,{opened:new Date().toISOString()})}catch{}
    } catch {
      if (activeAccountIdRef.current !== ownerId) return;
      setLoadedOwnerId(ownerId);
      setError("No se pudo abrir la pizarra.");
    }
  }

  async function removeBoard(id: string) {
    const ownerId = activeAccountIdRef.current;
    if (!ownerId) return;
    if (!window.confirm("¿Mover esta pizarra a la papelera durante 30 días?")) return;
    if (activeAccountIdRef.current !== ownerId) return;
    try {
      localTrash(ownerId, "board", id);
      if (activeAccountIdRef.current !== ownerId) return;
      setActive((current) =>
        current && current.ownerId === ownerId && current.board.id === id ? null : current,
      );
      await loadForAccount(ownerId);
    } catch (err) {
      if (err instanceof CanvasSessionChangedError || activeAccountIdRef.current !== ownerId) {
        return;
      }
      setLoadedOwnerId(ownerId);
      setError("No se pudo eliminar la pizarra.");
    }
  }

  // Derivación síncrona por accountId: impide mostrar pizarras o el editor de la
  // cuenta anterior incluso en el primer render previo a useEffect.
  useWorkspaceRefresh(()=>{if(accountId)void loadForAccount(accountId)});
  const linkedBoard=useSearchParams().get("board");
  const opened=useRef("");
  const openRef=useRef(openBoard);
  openRef.current=openBoard;
  useEffect(()=>{
    if(!linkedBoard){opened.current="";return}
    if(accountId && accountId===loadedOwnerId && opened.current!==linkedBoard){
      opened.current=linkedBoard;
      void openRef.current(linkedBoard);
    }
  },[accountId,loadedOwnerId,linkedBoard]);
  const isAccountSynced = Boolean(accountId) && loadedOwnerId === accountId;
  const visibleBoards = isAccountSynced ? boards : [];
  const visibleActive = accountId && active?.ownerId === accountId ? active.board : null;
  const visibleError = isAccountSynced ? error : null;
  const isCreatingForAccount = Boolean(accountId) && creatingOwnerId === accountId;
  const effectiveLoading = authLoading || (Boolean(accountId) && (!isAccountSynced || loading));

  if (visibleActive && accountId) {
    return (
      <CanvasWorkspace
        key={`${accountId}:${visibleActive.id}`}
        accountId={accountId}
        board={visibleActive}
        onBack={() => {
          const url=new URL(location.href);url.searchParams.delete("board");window.history.replaceState(null,"",url);
          setActive(null);
          if (activeAccountIdRef.current === accountId) {
            void loadForAccount(accountId);
          }
        }}
        onChanged={() => {
          if (activeAccountIdRef.current === accountId) {
            void loadForAccount(accountId);
          }
        }}
      />
    );
  }

  return (
    <div key={accountId ?? "signed-out"} className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[16px] font-semibold tracking-[-0.02em] text-slate-800 dark:text-white/85">
            <Network className="h-4 w-4 text-[#0066FF] dark:text-[#8ab9ff]" />
            Pizarras infinitas
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-white/40">
            Mapas mentales, fotos de placas base y esquemas de red sin límites de espacio.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={() => void createBoard()}
          disabled={isCreatingForAccount || !accountId || authLoading}
          className="h-8 rounded-xl px-3 text-[11px]"
        >
          {isCreatingForAccount ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          Nueva pizarra
        </Button>
      </div>

      {visibleError ? (
        <p
          role="alert"
          className="rounded-xl border border-rose-300/50 bg-rose-50/70 px-3 py-2 text-[11px] text-rose-700 dark:border-rose-400/20 dark:bg-rose-500/10 dark:text-rose-200"
        >
          {visibleError}
        </p>
      ) : null}

      {isAccountSynced && hasLegacyData && !legacyNoticeDismissed ? (
        <div
          role="status"
          data-legacy-canvas-notice
          className="flex items-start gap-3 rounded-xl border border-slate-300/50 bg-white/60 px-3 py-2.5 text-[11px] text-slate-600 backdrop-blur-md dark:border-white/10 dark:bg-white/[0.04] dark:text-white/65"
        >
          <span className="min-w-0 flex-1 break-words leading-relaxed">
            Hay pizarras locales de una versión anterior sin cuenta asignada en este dispositivo.
            Se conservan intactas y separadas por privacidad; no se han asignado automáticamente y
            podrán recuperarse de forma segura más adelante.
          </span>
          <button
            type="button"
            onClick={() => setLegacyNoticeDismissed(true)}
            aria-label="Ocultar aviso de datos anteriores"
            className="shrink-0 rounded-lg p-1 text-slate-400 transition-colors hover:bg-black/[0.05] hover:text-slate-700 dark:text-white/40 dark:hover:bg-white/10 dark:hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {effectiveLoading ? (
        <div className="flex h-40 items-center justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-[#0066FF] dark:text-[#8ab9ff]" />
        </div>
      ) : !accountId ? (
        <div className="glass-card flex flex-col items-center gap-2 rounded-[26px] px-5 py-12 text-center">
          <Network className="h-6 w-6 text-[#0066FF] dark:text-[#8ab9ff]" />
          <p className="text-[12.5px] font-semibold text-slate-700 dark:text-white/80">
            Inicia sesión para ver tus pizarras
          </p>
          <p className="max-w-sm text-[11px] leading-5 text-slate-500 dark:text-white/40">
            Cada cuenta guarda sus propias pizarras locales de forma separada en este dispositivo.
          </p>
        </div>
      ) : visibleBoards.length === 0 ? (
        <div className="glass-card flex flex-col items-center gap-2 rounded-[26px] px-5 py-12 text-center">
          <Network className="h-6 w-6 text-[#0066FF] dark:text-[#8ab9ff]" />
          <p className="text-[12.5px] font-semibold text-slate-700 dark:text-white/80">
            Tu primera pizarra te está esperando
          </p>
          <p className="max-w-sm text-[11px] leading-5 text-slate-500 dark:text-white/40">
            Crea un lienzo libre para dibujar mapas mentales, pegar fotos de componentes o
            conectar los equipos de una red local.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => void createBoard()}
            disabled={isCreatingForAccount}
            className="mt-1 h-8 rounded-xl px-3 text-[11px]"
          >
            <Plus className="h-3.5 w-3.5" /> Crear pizarra
          </Button>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visibleBoards.map((board) => (
            <div
              data-material={"board:"+board.id}
              key={board.id}
              className={cn(
                "glass-card group flex flex-col rounded-[24px] p-4 transition-transform hover:-translate-y-0.5",
              )}
            >
              <button
                type="button"
                onClick={() => void openBoard(board.id)}
                className="min-w-0 flex-1 text-left"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0066FF]/10 text-[#0066FF] dark:bg-[#8ab9ff]/10 dark:text-[#8ab9ff]">
                  <Network className="h-4 w-4" />
                </span>
                <span className="mt-2.5 block truncate text-[13px] font-semibold text-slate-800 dark:text-white/85">
                  {board.name}
                </span>
                <span className="mt-1 flex items-center gap-2 text-[10px] text-slate-400 dark:text-white/30">
                  <span>{board.nodeCount} elementos</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock3 className="h-3 w-3" /> {formatDate(board.updatedAt)}
                  </span>
                </span>
              </button>
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-black/[0.05] pt-2.5 dark:border-white/[0.06]">
                <button
                  type="button"
                  onClick={() => void openBoard(board.id)}
                  className="text-[10.5px] font-semibold text-[#0066FF] transition-opacity hover:opacity-70 dark:text-[#8ab9ff]"
                >
                  Abrir pizarra
                </button>
                <button
                  type="button"
                  onClick={() => void removeBoard(board.id)}
                  aria-label={`Eliminar ${board.name}`}
                  className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-rose-500/10 hover:text-rose-600 dark:text-white/30 dark:hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
