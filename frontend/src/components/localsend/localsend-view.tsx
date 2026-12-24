"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  Check,
  ExternalLink,
  FolderOpen,
  Laptop,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Upload,
  X,
} from "lucide-react";

import { InstallAppButton } from "@/components/install-app-button";
import { usePreferences } from "@/components/preferences-provider";
import { UpdateCheckButton } from "@/components/update-check-button";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { GITHUB_LATEST_RELEASE_URL } from "@/lib/app-update";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import {
  formatLocalSendBytes,
  getLocalSendBridge,
  transferProgressPercent,
  transferStatusLabel,
} from "@/lib/local-send";
import { cn } from "@/lib/utils";
import type { LocalSendPeer, LocalSendState } from "@/types/desktop";

const GLASS_PANEL = "ws-surface";
const CONTROL_BTN =
  "inline-flex items-center justify-center gap-1.5 rounded-[7px] px-3 py-2 text-[0.8125rem] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

function PeerIcon({ deviceType }: { deviceType: string }) {
  const normalized = deviceType.toLowerCase();
  if (normalized.includes("mobile") || normalized.includes("phone") || normalized.includes("android") || normalized.includes("ios")) {
    return <Smartphone className="h-4 w-4 text-primary" aria-hidden="true" />;
  }
  return <Laptop className="h-4 w-4 text-primary" aria-hidden="true" />;
}

export function LocalSendView() {
  const bridge = getLocalSendBridge();
  const systemReduced = useReducedMotion();
  const {
    isDesktop,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    performanceProfile,
    panelMotion,
    animationSpeed,
  } = usePreferences();
  const isDesktopEnv =
    isDesktop || (typeof window !== "undefined" && Boolean(window.autopilotDesktop));
  const animate = motionAllowed(
    animationLevel,
    Boolean(systemReduced || systemReducedMotion),
    effectivePerformanceProfile,
    panelMotion,
    performanceProfile,
  );
  const duration = animationDuration(0.2, animationSpeed);

  const [state, setState] = useState<LocalSendState | null>(null);
  const [loading, setLoading] = useState(Boolean(bridge));
  const [aliasDraft, setAliasDraft] = useState("");
  const [manualIp, setManualIp] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  useEffect(() => {
    if (!bridge) {
      setLoading(false);
      return;
    }
    let active = true;
    void bridge
      .getState()
      .then((initial) => {
        if (!active) return;
        setState(initial);
        setAliasDraft(initial.alias);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    const unsubState = bridge.onState((next) => {
      if (!active) return;
      setState(next);
    });
    const unsubIncoming = bridge.onIncoming(() => {
      if (!active) return;
      setFeedback(null);
    });

    return () => {
      active = false;
      unsubState();
      unsubIncoming();
    };
  }, [bridge]);

  const handleToggleEnabled = useCallback(async () => {
    if (!bridge || !state) return;
    setBusyAction(true);
    setFeedback(null);
    try {
      const next = await bridge.setEnabled(!state.enabled);
      setState(next);
    } finally {
      setBusyAction(false);
    }
  }, [bridge, state]);

  const handleSaveAlias = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!bridge || !aliasDraft.trim()) return;
      setBusyAction(true);
      setFeedback(null);
      try {
        const next = await bridge.setAlias(aliasDraft.trim());
        setState(next);
        setAliasDraft(next.alias);
        setFeedback("Nombre del dispositivo actualizado.");
      } finally {
        setBusyAction(false);
      }
    },
    [aliasDraft, bridge],
  );

  const handleRefreshPeers = useCallback(async () => {
    if (!bridge) return;
    setFeedback(null);
    const next = await bridge.refreshPeers();
    setState(next);
  }, [bridge]);

  const handleAddIp = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!bridge || !manualIp.trim()) return;
      setBusyAction(true);
      setFeedback(null);
      try {
        const res = await bridge.addPeerIp(manualIp.trim());
        setState(res.state);
        if (res.ok && res.peer) {
          setManualIp("");
          setFeedback(`Dispositivo añadido: ${res.peer.alias} (${res.peer.ip}).`);
        } else {
          setFeedback("No se encontró ningún dispositivo compatible en esa dirección IP.");
        }
      } finally {
        setBusyAction(false);
      }
    },
    [bridge, manualIp],
  );

  const handleSendToPeer = useCallback(
    async (peer: LocalSendPeer) => {
      if (!bridge) return;
      setFeedback(null);
      const res = await bridge.pickAndSend(peer.fingerprint);
      if (res.canceled) return;
      if (res.rejected) {
        setFeedback(`${peer.alias} rechazó la transferencia.`);
      } else if (!res.ok && res.error) {
        setFeedback(res.error);
      }
    },
    [bridge],
  );

  const handleRespondIncoming = useCallback(
    async (sessionId: string, accept: boolean) => {
      if (!bridge) return;
      const res = await bridge.respondIncoming(sessionId, accept);
      setState(res.state);
    },
    [bridge],
  );

  if (!bridge && isDesktopEnv) {
    return (
      <div className="mx-auto w-full max-w-[1680px] space-y-5 px-4 pb-10 pt-2 sm:px-6 lg:px-8">
        <PageHeader
          title="Envío local"
          subtitle="Transferencia directa por WiFi en tu red local · Compatible con LocalSend"
        />

        <section className={cn(GLASS_PANEL, "flex flex-col items-start gap-4 p-6")}>
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-black/[0.045] text-foreground dark:bg-white/[0.08]">
            <RefreshCw className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold">Actualiza la app de escritorio</h2>
            <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Esta versión de Atlantium de escritorio aún no incluye Envío local. Actualiza la aplicación
              para enviar y recibir apuntes o PDFs directamente por tu red WiFi.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <UpdateCheckButton />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-8 rounded-[7px]"
              onClick={() => window.location.reload()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Comprobar de nuevo
            </Button>
            <Button variant="ghost" size="sm" className="h-8 rounded-[7px]" asChild>
              <a href={GITHUB_LATEST_RELEASE_URL} target="_blank" rel="noopener noreferrer">
                Ver última versión
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  if (!bridge) {
    return (
      <div className="mx-auto w-full max-w-[1680px] space-y-5 px-4 pb-10 pt-2 sm:px-6 lg:px-8">
        <PageHeader
          title="Envío local"
          subtitle="Transferencia directa por WiFi en tu red local · Compatible con LocalSend"
        />

        <section className={cn(GLASS_PANEL, "flex flex-col gap-6 p-6 sm:p-7")}>
          <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-black/[0.045] text-foreground dark:bg-white/[0.08]">
              <Laptop className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold">Disponible en la app de escritorio Atlantium</h2>
              <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
                Desde el navegador no es posible descubrir dispositivos cercanos en tu red WiFi.
                Usa la app de escritorio de Atlantium para compartir archivos al instante y sin subirlos a la nube.
              </p>
            </div>
          </div>

          <ol className="grid gap-3 border-t border-[var(--ws-border)] pt-5 sm:grid-cols-3">
            {[
              { step: "1", title: "Instala Atlantium en tu ordenador", desc: "Descarga la versión de escritorio para Windows." },
              { step: "2", title: "Usa la misma red WiFi", desc: "Conecta tu móvil y tu ordenador a la misma red." },
              { step: "3", title: "Envía archivos al instante", desc: "Compatible con la app gratuita LocalSend en iOS y Android." },
            ].map((item) => (
              <li
                key={item.step}
                className="flex items-start gap-3 rounded-[10px] border border-[var(--ws-border)] bg-black/[0.015] p-3.5 dark:bg-white/[0.025]"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-xs font-semibold tabular-nums text-foreground dark:bg-white/[0.1]">
                  {item.step}
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-[13px] font-semibold text-foreground">{item.title}</p>
                  <p className="text-xs leading-relaxed text-muted-foreground">{item.desc}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className="flex flex-wrap items-center gap-2.5">
            <InstallAppButton label="Descargar app de escritorio" />
            <Button variant="secondary" size="sm" className="h-9 rounded-[7px]" asChild>
              <a
                href="https://localsend.org/download"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Smartphone className="h-4 w-4" aria-hidden="true" />
                Descargar LocalSend móvil
                <ExternalLink className="h-3.5 w-3.5 opacity-70" aria-hidden="true" />
              </a>
            </Button>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1680px] space-y-5 px-4 pb-10 pt-2 sm:px-6 lg:px-8">
      <PageHeader
        title="Envío local"
        subtitle="Transferencia directa por WiFi en tu red local · Compatible con LocalSend"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleEnabled}
              disabled={loading || busyAction}
              className={cn(
                CONTROL_BTN,
                "h-8",
                state?.enabled
                  ? "bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                  : "bg-primary text-primary-foreground hover:bg-primary/90",
              )}
            >
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              {state?.enabled ? "Visible en red local" : "Activar Envío local"}
            </button>

            <button
              type="button"
              onClick={handleRefreshPeers}
              disabled={loading || state?.scanning}
              className={cn(
                CONTROL_BTN,
                "h-8 border border-[var(--ws-border)] bg-background/60 hover:bg-accent",
              )}
            >
              {state?.scanning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Buscar dispositivos
            </button>
          </div>
        }
      />

      <AnimatePresence>
        {state?.error && (
          <motion.div
            key="localsend-error"
            initial={animate ? { opacity: 0, y: -6 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={animate ? { opacity: 0, y: -6 } : undefined}
            transition={{ duration }}
            className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
          >
            {state.error}
          </motion.div>
        )}

        {feedback && (
          <motion.div
            key="localsend-feedback"
            initial={animate ? { opacity: 0, y: -6 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={animate ? { opacity: 0, y: -6 } : undefined}
            transition={{ duration }}
            className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-card/80 px-4 py-2.5 text-sm"
          >
            <span>{feedback}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="rounded-md p-1 text-muted-foreground hover:bg-accent"
              aria-label="Cerrar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Solicitudes entrantes: siempre requieren aceptación explícita */}
      <AnimatePresence>
        {state?.incoming.map((req) => (
          <motion.section
            key={req.sessionId}
            initial={animate ? { opacity: 0, scale: 0.98 } : false}
            animate={{ opacity: 1, scale: 1 }}
            exit={animate ? { opacity: 0, scale: 0.98 } : undefined}
            transition={{ duration }}
            className={cn(
              GLASS_PANEL,
              "border-primary/40 bg-primary/5 p-5",
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  Solicitud de envío entrante
                </div>
                <p className="text-sm">
                  <span className="font-medium">{req.sender.alias}</span>{" "}
                  <span className="text-muted-foreground">({req.sender.ip})</span> quiere enviarte{" "}
                  {req.files.length} {req.files.length === 1 ? "archivo" : "archivos"}:
                </p>
                <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
                  {req.files.map((f) => (
                    <li key={f.id}>
                      • {f.name} ({formatLocalSendBytes(f.size)})
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleRespondIncoming(req.sessionId, false)}
                  className={cn(
                    CONTROL_BTN,
                    "border border-border/70 bg-background/70 hover:bg-destructive/10 hover:text-destructive",
                  )}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                  Rechazar
                </button>
                <button
                  type="button"
                  onClick={() => void handleRespondIncoming(req.sessionId, true)}
                  className={cn(
                    CONTROL_BTN,
                    "bg-primary text-primary-foreground hover:bg-primary/90",
                  )}
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  Aceptar
                </button>
              </div>
            </div>
          </motion.section>
        ))}
      </AnimatePresence>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Identidad y carpeta de destino */}
        <section className={cn(GLASS_PANEL, "flex flex-col gap-4 p-5")}>
          <div className="flex items-center gap-2">
            <Share2 className="h-4 w-4 text-primary" aria-hidden="true" />
            <h2 className="text-sm font-semibold">Este dispositivo</h2>
          </div>

          <form onSubmit={handleSaveAlias} className="flex flex-col gap-2">
            <label htmlFor="localsend-alias" className="text-xs font-medium text-muted-foreground">
              Nombre visible en la red
            </label>
            <div className="flex gap-2">
              <input
                id="localsend-alias"
                type="text"
                value={aliasDraft}
                onChange={(e) => setAliasDraft(e.target.value)}
                maxLength={48}
                className="min-w-0 flex-1 rounded-[10px] border border-border/70 bg-background/70 px-3 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <button
                type="submit"
                disabled={busyAction || !aliasDraft.trim()}
                className={cn(CONTROL_BTN, "border border-border/70 bg-background/70 hover:bg-accent")}
              >
                Guardar
              </button>
            </div>
          </form>

          <div className="space-y-1 text-xs text-muted-foreground">
            <p>
              Estado:{" "}
              <span className="font-medium text-foreground">
                {state?.enabled ? `Activo (puerto ${state.port})` : "En pausa"}
              </span>
            </p>
            <p className="truncate" title={state?.fingerprint}>
              Huella: <span className="font-mono">{state?.fingerprint.slice(0, 12) ?? "—"}</span>
            </p>
          </div>

          <div className="space-y-2 border-t border-border/50 pt-3">
            <p className="text-xs font-medium text-muted-foreground">Carpeta de descargas</p>
            <p className="truncate rounded-lg bg-background/50 px-2.5 py-1.5 text-xs" title={state?.downloadDir}>
              {state?.downloadDir || "Descargas"}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void bridge.chooseDir().then((r) => setState(r.state))}
                className={cn(CONTROL_BTN, "flex-1 border border-border/70 bg-background/60 hover:bg-accent")}
              >
                Cambiar carpeta
              </button>
              <button
                type="button"
                onClick={() => void bridge.openFolder(state?.downloadDir)}
                className={cn(CONTROL_BTN, "border border-border/70 bg-background/60 hover:bg-accent")}
                aria-label="Abrir carpeta de descargas"
              >
                <FolderOpen className="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>

        {/* Dispositivos cercanos */}
        <section className={cn(GLASS_PANEL, "flex flex-col gap-4 p-5 lg:col-span-2")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Dispositivos en tu red ({state?.peers.length ?? 0})
            </h2>

            <form onSubmit={handleAddIp} className="flex items-center gap-1.5">
              <input
                type="text"
                value={manualIp}
                onChange={(e) => setManualIp(e.target.value)}
                placeholder="Añadir IP (ej. 192.168.1.45)"
                className="w-44 rounded-[9px] border border-border/70 bg-background/70 px-2.5 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <button
                type="submit"
                disabled={busyAction || !manualIp.trim()}
                className={cn(CONTROL_BTN, "border border-border/70 bg-background/70 px-2.5 py-1.5 text-xs hover:bg-accent")}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Añadir
              </button>
            </form>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              Cargando estado de LocalSend…
            </div>
          ) : !state?.enabled ? (
            <EmptyState
              icon={<Radio className="h-5 w-5" aria-hidden="true" />}
              title="Envío local está en pausa"
              description="Pulsa «Activar Envío local» para descubrir dispositivos en tu red WiFi y recibir archivos con tu confirmación."
            />
          ) : state.peers.length === 0 ? (
            <EmptyState
              icon={<Upload className="h-5 w-5" aria-hidden="true" />}
              title="No hay dispositivos detectados todavía"
              description="Abre LocalSend en tu móvil u otro PC conectado a la misma red, o pulsa «Buscar dispositivos». Si la red bloquea el descubrimiento automático, añádelo por IP."
            />
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2">
              {state.peers.map((peer) => (
                <div
                  key={peer.fingerprint}
                  className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-background/55 p-3.5"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10">
                      <PeerIcon deviceType={peer.deviceType} />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{peer.alias}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {peer.ip}:{peer.port}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSendToPeer(peer)}
                    className={cn(
                      CONTROL_BTN,
                      "shrink-0 bg-primary px-3 py-1.5 text-xs text-primary-foreground hover:bg-primary/90",
                    )}
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Enviar
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Transferencias recientes */}
      <section className={cn(GLASS_PANEL, "flex flex-col gap-3 p-5")}>
        <h2 className="text-sm font-semibold">Transferencias de esta sesión</h2>
        {!state?.transfers.length ? (
          <p className="text-xs text-muted-foreground">
            Aún no has enviado ni recibido archivos en esta sesión.
          </p>
        ) : (
          <div className="space-y-2.5">
            {state.transfers.map((transfer) => {
              const pct = transferProgressPercent(transfer);
              const inProgress = transfer.status === "waiting" || transfer.status === "active";
              const firstSaved = transfer.files.find((f) => f.savedPath)?.savedPath;
              return (
                <div
                  key={transfer.id}
                  className="flex flex-col gap-2 rounded-xl border border-border/60 bg-background/50 p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm">
                      <span className="font-medium">
                        {transfer.direction === "send" ? "Enviado a" : "Recibido de"} {transfer.peerAlias}
                      </span>{" "}
                      <span className="text-xs text-muted-foreground">
                        · {transfer.files.length} {transfer.files.length === 1 ? "archivo" : "archivos"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {transferStatusLabel(transfer.status)} ({pct}%)
                      </span>
                      {inProgress && (
                        <button
                          type="button"
                          onClick={() => void bridge.cancelTransfer(transfer.id)}
                          className="rounded-md border border-border/70 px-2 py-0.5 text-xs hover:bg-destructive/10 hover:text-destructive"
                        >
                          Cancelar
                        </button>
                      )}
                      {transfer.status === "completed" && firstSaved && (
                        <button
                          type="button"
                          onClick={() => void bridge.openFolder(state.downloadDir)}
                          className="rounded-md border border-border/70 px-2 py-0.5 text-xs hover:bg-accent"
                        >
                          Abrir carpeta
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn(
                        "h-full transition-all",
                        transfer.status === "error" || transfer.status === "rejected"
                          ? "bg-destructive"
                          : "bg-primary",
                      )}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  {transfer.error && (
                    <p className="text-xs text-destructive">{transfer.error}</p>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
