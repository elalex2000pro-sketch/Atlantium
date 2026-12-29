"use strict";

const { contextBridge, ipcRenderer } = require("electron");

// Superficie mínima para los controles y el marco de la ventana.
const desktopBridge = {
  minimize: () => ipcRenderer.send("window:minimize"),
  toggleMaximize: () => ipcRenderer.send("window:toggle-maximize"),
  close: () => ipcRenderer.send("window:close"),
  ...(process.argv.includes("--atlantium-libreoffice-panel") ? { libreOfficePanel: {
    status: () => ipcRenderer.invoke("libreoffice:panel", "status"),
    show: () => ipcRenderer.invoke("libreoffice:panel", "show"),
    hide: () => ipcRenderer.invoke("libreoffice:panel", "hide"),
  } } : {}),
  ...(process.argv.includes("--atlantium-libreoffice-experiment") ? { libreOffice: {
    status: () => ipcRenderer.invoke("libreoffice:experiment", "status"),
    detect: () => ipcRenderer.invoke("libreoffice:experiment", "detect"),
    choose: () => ipcRenderer.invoke("libreoffice:experiment", "choose"),
    create: (module) => ipcRenderer.invoke("libreoffice:experiment", "create", module),
    open: () => ipcRenderer.invoke("libreoffice:experiment", "open"),
    save: () => ipcRenderer.invoke("libreoffice:experiment", "save"),
    saveAs: () => ipcRenderer.invoke("libreoffice:experiment", "saveAs"),
    recover: (id) => ipcRenderer.invoke("libreoffice:experiment", "recover", id),
    discardDraft: (id) => ipcRenderer.invoke("libreoffice:experiment", "discardDraft", id),
    close: () => ipcRenderer.invoke("libreoffice:experiment", "close"),
  }, libreOfficeInstallation: {
    status: () => ipcRenderer.invoke("libreoffice:installation", "status"),
    detect: () => ipcRenderer.invoke("libreoffice:installation", "detect"),
    choose: () => ipcRenderer.invoke("libreoffice:installation", "choose"),
    install: () => ipcRenderer.invoke("libreoffice:installation", "install"),
    cancel: () => ipcRenderer.invoke("libreoffice:installation", "cancel"),
  } } : {}),
  // Guarda el marco para la próxima apertura de Atlantium.
  setWindowTitlebarPreference: (enabled) =>
    ipcRenderer.invoke("window:set-custom-titlebar", Boolean(enabled)),
  setCustomTitlebar: (enabled) =>
    ipcRenderer.invoke("window:set-custom-titlebar", Boolean(enabled)),
  // Alias explícito para integraciones que llaman a setFrameless.
  setFrameless: (enabled) => ipcRenderer.invoke("window:set-frameless", Boolean(enabled)),
  getWindowPreferences: () => ipcRenderer.invoke("window:get-preferences"),
  background: (enabled) => ipcRenderer.invoke("background:preference", enabled),
  autostart: {
    get: () => ipcRenderer.invoke("autostart:get"),
    set: (payload) => ipcRenderer.invoke("autostart:set", payload),
  },

  // Archivos del chat: diálogo nativo «Guardar como…» y apertura con la app
  // predeterminada del sistema operativo.
  files: {
    save: (payload) => ipcRenderer.invoke("files:save", payload),
    open: (payload) => ipcRenderer.invoke("files:open", payload),
  },

  // Avisos nativos: el renderer envia titulo y cuerpo, el proceso principal
  // crea la notificacion del sistema operativo.
  notify: (payload) => ipcRenderer.invoke("notifications:show", payload),

  // Actualizaciones integradas: detecta versión y novedades, descarga solo con
  // autorización explícita del usuario y verifica guardados antes de reiniciar.
  updater: {
    getState: () => ipcRenderer.invoke("updater:get-state"),
    check: () => ipcRenderer.invoke("updater:check"),
    download: () => ipcRenderer.invoke("updater:download"),
    install: () => ipcRenderer.invoke("updater:install"),
    onState: (callback) => {
      if (typeof callback !== "function") return () => undefined;
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("updater:state", listener);
      return () => ipcRenderer.removeListener("updater:state", listener);
    },
  },

  // Transferencia directa en red local (protocolo LocalSend v2.1).
  localSend: {
    getState: () => ipcRenderer.invoke("localsend:get-state"),
    setEnabled: (enabled) => ipcRenderer.invoke("localsend:set-enabled", Boolean(enabled)),
    setAlias: (alias) => ipcRenderer.invoke("localsend:set-alias", alias),
    chooseDir: () => ipcRenderer.invoke("localsend:choose-dir"),
    refreshPeers: () => ipcRenderer.invoke("localsend:refresh-peers"),
    addPeerIp: (ip, port) => ipcRenderer.invoke("localsend:add-peer-ip", ip, port),
    pickAndSend: (peerFingerprint) => ipcRenderer.invoke("localsend:pick-and-send", peerFingerprint),
    sendBuffer: (peerFingerprint, payload) =>
      ipcRenderer.invoke("localsend:send-buffer", peerFingerprint, payload),
    respondIncoming: (sessionId, accept) =>
      ipcRenderer.invoke("localsend:respond-incoming", sessionId, Boolean(accept)),
    cancelTransfer: (transferId) => ipcRenderer.invoke("localsend:cancel-transfer", transferId),
    openFolder: (folderPath) => ipcRenderer.invoke("localsend:open-folder", folderPath),
    onState: (callback) => {
      if (typeof callback !== "function") return () => undefined;
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("localsend:state", listener);
      return () => ipcRenderer.removeListener("localsend:state", listener);
    },
    onIncoming: (callback) => {
      if (typeof callback !== "function") return () => undefined;
      const listener = (_event, request) => callback(request);
      ipcRenderer.on("localsend:incoming", listener);
      return () => ipcRenderer.removeListener("localsend:incoming", listener);
    },
  },
};

contextBridge.exposeInMainWorld("atlantiumDesktop", desktopBridge);
// Alias heredado para versiones web/scripts que consultan autopilotDesktop.
contextBridge.exposeInMainWorld("autopilotDesktop", desktopBridge);

if (typeof window !== "undefined") {
  window.addEventListener("online", () => {
    try {
      ipcRenderer.send("network:online");
    } catch {
      // El preload no bloquea si el canal aún no está listo.
    }
  });
}
