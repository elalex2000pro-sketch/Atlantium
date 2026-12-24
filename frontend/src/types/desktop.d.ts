import type {
  DesktopUpdaterBridge,
  SafeRestartCheckResult,
} from "@/lib/desktop-updater";

export {};

export type DesktopTitlebarState = {
  effectiveCustomTitlebar: boolean;
  preferredCustomTitlebar: boolean;
  requiresNativeFrame: boolean;
};

export type LibreOfficeModule = "writer" | "calc" | "impress" | "draw" | "base" | "math";
export type LibreOfficeState = {
  enabled: boolean;
  detection: "idle" | "checking" | "available" | "missing";
  version?: string;
  module?: LibreOfficeModule;
  ready: boolean;
  name?: string;
  dirty: boolean;
  drafts: { id: string; name: string; module: LibreOfficeModule }[];
  error?: string;
};

export type LibreOfficeInstallationState = {
  detection: "idle" | "checking" | "missing" | "incompatible" | "available";
  version?: string;
  supported: boolean;
  documentOpen: boolean;
  busy: boolean;
  error?: string;
  progress: {
    phase: "idle" | "checking" | "downloading" | "verifying" | "confirming" | "installing" | "done" | "canceled" | "error";
    received?: number;
    total?: number;
    error?: string;
  };
};

declare global {
  interface Window {
    /** Verificación de guardados pendientes invocada antes de reiniciar por actualización. */
    __atlantiumPrepareSafeRestart?: () => Promise<SafeRestartCheckResult>;
    /** Alias heredado para instalaciones Electron <= 1.8.0. */
    __miibooPrepareSafeRestart?: () => Promise<SafeRestartCheckResult>;
    /** Puente mínimo que expone la ventana de Electron al renderer. */
    autopilotDesktop?: {
      minimize: () => void;
      toggleMaximize: () => void;
      close: () => void;
      libreOfficePanel?: Record<"status" | "show" | "hide", () => Promise<{ enabled: boolean }>>;
      libreOffice?: {
        status: () => Promise<LibreOfficeState>;
        detect: () => Promise<LibreOfficeState>;
        choose: () => Promise<LibreOfficeState>;
        create: (module: LibreOfficeModule) => Promise<LibreOfficeState>;
        open: () => Promise<LibreOfficeState>;
        save: () => Promise<LibreOfficeState>;
        saveAs: () => Promise<LibreOfficeState>;
        recover: (id: string) => Promise<LibreOfficeState>;
        discardDraft: (id: string) => Promise<LibreOfficeState>;
        close: () => Promise<LibreOfficeState>;
      };
      libreOfficeInstallation?: Record<"status" | "detect" | "choose" | "install" | "cancel",
        () => Promise<LibreOfficeInstallationState>>;
      /** Persiste el marco de futuras ventanas sin reconstruir la actual. */
      setWindowTitlebarPreference?: (enabled: boolean) => Promise<DesktopTitlebarState & { ok: boolean }>;
      /** Compatibilidad con versiones anteriores del renderer. */
      setCustomTitlebar?: (
        enabled: boolean,
      ) => Promise<{ ok: boolean; useCustomTitlebar: boolean }>;
      /** Alias explícito solicitado por la integración. */
      setFrameless?: (
        enabled: boolean,
      ) => Promise<{ ok: boolean; useCustomTitlebar: boolean }>;
      /** Marco efectivo y preferencia guardada, si el puente los distingue. */
      getWindowPreferences?: () => Promise<{ useCustomTitlebar: boolean } & Partial<DesktopTitlebarState>>;
      /** Inicio automático con Windows e inicio minimizado. */
      background?: (enabled?: boolean) => Promise<boolean>;
      autostart?: {
        get: () => Promise<{
          supported: boolean;
          openAtLogin: boolean;
          startMinimized: boolean;
        }>;
        set: (payload: {
          openAtLogin?: boolean;
          startMinimized?: boolean;
        }) => Promise<{
          ok: boolean;
          error?: string;
          supported: boolean;
          openAtLogin: boolean;
          startMinimized: boolean;
        }>;
      };
      /** Guardar como… y abrir adjuntos con las APIs nativas del sistema. */
      files?: {
        save: (payload: {
          name: string;
          data: ArrayBuffer;
          mimeType?: string;
        }) => Promise<{
          ok: boolean;
          canceled?: boolean;
          path?: string;
          error?: string;
        }>;
        open: (payload: { mode: "pick-office" } | {
          name: string;
          data: ArrayBuffer;
          mimeType?: string;
        }) => Promise<{
          ok: boolean;
          path?: string;
          name?: string;
          text?: string;
          data?: ArrayBuffer;
          canceled?: boolean;
          error?: string;
        }>;
      };
      /** Avisos nativos del sistema operativo (los usa lib/notifications.ts). */
      notify?: (payload: {
        title: string;
        body: string;
        tag?: string;
        url?: string;
      }) => Promise<{ ok: boolean }>;
      /** Actualizaciones silenciosas gestionadas por electron-updater. */
      updater?: DesktopUpdaterBridge;
      /** Transferencia directa en red local (protocolo LocalSend v2.1). */
      localSend?: LocalSendBridge;
    };
  }
}

export interface LocalSendPeer {
  alias: string;
  version: string;
  deviceModel: string;
  deviceType: string;
  fingerprint: string;
  ip: string;
  port: number;
  protocol: "http" | "https";
  lastSeen: number;
}

export interface LocalSendIncomingFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
}

export interface LocalSendIncomingRequest {
  sessionId: string;
  sender: {
    alias: string;
    deviceModel: string;
    deviceType: string;
    fingerprint: string;
    ip: string;
  };
  files: LocalSendIncomingFile[];
  expiresAt: number;
}

export interface LocalSendTransferFile {
  id: string;
  name: string;
  size: number;
  received: number;
  status: string;
  savedPath?: string | null;
}

export interface LocalSendTransfer {
  id: string;
  sessionId?: string;
  direction: "send" | "receive";
  peerAlias: string;
  peerIp: string;
  peerFingerprint: string;
  status: "waiting" | "pending" | "active" | "completed" | "rejected" | "canceled" | "error";
  files: LocalSendTransferFile[];
  error?: string | null;
  updatedAt: number;
}

export interface LocalSendState {
  supported: boolean;
  enabled: boolean;
  scanning: boolean;
  alias: string;
  fingerprint: string;
  port: number;
  downloadDir: string;
  peers: LocalSendPeer[];
  incoming: LocalSendIncomingRequest[];
  transfers: LocalSendTransfer[];
  error?: string | null;
}

export interface LocalSendBridge {
  getState: () => Promise<LocalSendState>;
  setEnabled: (enabled: boolean) => Promise<LocalSendState>;
  setAlias: (alias: string) => Promise<LocalSendState>;
  chooseDir: () => Promise<{ ok: boolean; canceled?: boolean; path?: string; state: LocalSendState }>;
  refreshPeers: () => Promise<LocalSendState>;
  addPeerIp: (ip: string, port?: number) => Promise<{ ok: boolean; peer?: LocalSendPeer | null; state: LocalSendState }>;
  pickAndSend: (peerFingerprint: string) => Promise<{ ok: boolean; canceled?: boolean; rejected?: boolean; error?: string }>;
  sendBuffer: (
    peerFingerprint: string,
    payload: { name: string; mimeType?: string; data: ArrayBuffer },
  ) => Promise<{ ok: boolean; rejected?: boolean; error?: string }>;
  respondIncoming: (sessionId: string, accept: boolean) => Promise<{ ok: boolean; state: LocalSendState }>;
  cancelTransfer: (transferId: string) => Promise<{ ok: boolean }>;
  openFolder: (folderPath?: string) => Promise<{ ok: boolean; error?: string | null }>;
  onState: (callback: (state: LocalSendState) => void) => () => void;
  onIncoming: (callback: (request: LocalSendIncomingRequest) => void) => () => void;
}

