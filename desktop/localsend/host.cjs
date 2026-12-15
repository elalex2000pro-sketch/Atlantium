"use strict";

const fs = require("node:fs");
const path = require("node:path");

const {
  DEFAULT_PORT,
  buildInfoPayload,
  loadOrCreateIdentity,
  sanitizeAlias,
  sanitizeFilename,
  saveIdentity,
} = require("./protocol.cjs");
const { createDiscovery } = require("./discovery.cjs");
const { createLocalSendServer } = require("./server.cjs");
const { sendFilesToPeer } = require("./client.cjs");

function registerLocalSend({
  app,
  BrowserWindow,
  Notification,
  ipcMain,
  dialog,
  shell,
  isTrustedRenderer,
  iconPath,
}) {
  const identityFile = path.join(app.getPath("userData"), "localsend-identity.json");
  const identity = loadOrCreateIdentity(identityFile);
  let enabled = false;
  let scanning = false;
  let lastError = null;
  let serverPort = DEFAULT_PORT;

  const incomingRequests = new Map();
  const transfers = new Map();
  const outgoingControllers = new Map();

  function getDownloadDir() {
    if (identity.downloadDir && fs.existsSync(identity.downloadDir)) {
      return identity.downloadDir;
    }
    return app.getPath("downloads");
  }

  function getLocalInfo() {
    return buildInfoPayload({
      alias: identity.alias,
      fingerprint: identity.fingerprint,
      port: serverPort,
      protocol: "https",
      download: enabled,
    });
  }

  function getSnapshot() {
    return {
      supported: true,
      enabled,
      scanning,
      alias: identity.alias,
      fingerprint: identity.fingerprint,
      port: serverPort,
      downloadDir: getDownloadDir(),
      peers: discovery.listPeers(),
      incoming: Array.from(incomingRequests.values()),
      transfers: Array.from(transfers.values())
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 20),
      error: lastError,
    };
  }

  function broadcast(channel, payload) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      win.webContents.send(channel, payload);
    }
  }

  function broadcastState() {
    broadcast("localsend:state", getSnapshot());
  }

  const discovery = createDiscovery({
    getLocalInfo,
    onPeersChanged: () => broadcastState(),
  });

  const server = createLocalSendServer({
    cert: identity.cert,
    key: identity.key,
    getLocalInfo,
    isEnabled: () => enabled,
    getDownloadDir,
    onPeerSeen: (peer, ip) => discovery.upsertPeer(peer, ip),
    onIncomingRequest: (req) => {
      incomingRequests.set(req.sessionId, req);
      broadcast("localsend:incoming", req);
      broadcastState();
      if (Notification?.isSupported()) {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win || !win.isFocused()) {
          const n = new Notification({
            title: "LocalSend · Solicitud de envío",
            body: `${req.sender.alias} quiere enviarte ${req.files.length} archivo(s).`,
            icon: iconPath,
          });
          n.on("click", () => {
            if (win && !win.isDestroyed()) {
              if (win.isMinimized()) win.restore();
              win.show();
              win.focus();
            }
          });
          n.show();
        }
      }
    },
    onTransferUpdate: (transfer) => {
      if (transfer.status !== "pending") {
        incomingRequests.delete(transfer.id);
      }
      transfers.set(transfer.id, transfer);
      broadcastState();
    },
  });

  async function setEnabled(nextEnabled) {
    const target = Boolean(nextEnabled);
    lastError = null;
    if (target === enabled) return getSnapshot();
    if (target) {
      try {
        serverPort = await server.start(DEFAULT_PORT);
        await discovery.start();
        enabled = true;
      } catch (error) {
        lastError = error?.message || "No se pudo iniciar LocalSend en la red local.";
        enabled = false;
        await discovery.stop().catch(() => {});
        await server.stop().catch(() => {});
      }
    } else {
      enabled = false;
      incomingRequests.clear();
      await discovery.stop().catch(() => {});
      await server.stop().catch(() => {});
    }
    broadcastState();
    return getSnapshot();
  }

  function assertTrusted(event) {
    if (!isTrustedRenderer(event)) {
      throw new Error("Origen no autorizado.");
    }
  }

  ipcMain.handle("localsend:get-state", (event) => {
    assertTrusted(event);
    return getSnapshot();
  });

  ipcMain.handle("localsend:set-enabled", async (event, nextEnabled) => {
    assertTrusted(event);
    return setEnabled(nextEnabled);
  });

  ipcMain.handle("localsend:set-alias", (event, rawAlias) => {
    assertTrusted(event);
    identity.alias = sanitizeAlias(rawAlias);
    saveIdentity(identityFile, identity);
    if (enabled) discovery.announceNow(true);
    broadcastState();
    return getSnapshot();
  });

  ipcMain.handle("localsend:choose-dir", async (event) => {
    assertTrusted(event);
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "Elegir carpeta para archivos recibidos",
      defaultPath: getDownloadDir(),
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length) {
      return { ok: false, canceled: true, state: getSnapshot() };
    }
    identity.downloadDir = result.filePaths[0];
    saveIdentity(identityFile, identity);
    broadcastState();
    return { ok: true, path: identity.downloadDir, state: getSnapshot() };
  });

  ipcMain.handle("localsend:refresh-peers", async (event) => {
    assertTrusted(event);
    if (!enabled) await setEnabled(true);
    discovery.announceNow(true);
    scanning = true;
    broadcastState();
    try {
      await discovery.scanSubnet();
    } finally {
      scanning = false;
      broadcastState();
    }
    return getSnapshot();
  });

  ipcMain.handle("localsend:add-peer-ip", async (event, ip, port) => {
    assertTrusted(event);
    if (!enabled) await setEnabled(true);
    const peer = await discovery.registerPeerByIp(ip, port || DEFAULT_PORT);
    broadcastState();
    return { ok: Boolean(peer), peer, state: getSnapshot() };
  });

  ipcMain.handle("localsend:pick-and-send", async (event, peerFingerprint) => {
    assertTrusted(event);
    const peer = discovery.listPeers().find((p) => p.fingerprint === peerFingerprint);
    if (!peer) return { ok: false, error: "El dispositivo seleccionado ya no está disponible." };

    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: `Enviar archivos a ${peer.alias}`,
      properties: ["openFile", "multiSelections"],
    };
    const selected = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (selected.canceled || !selected.filePaths.length) {
      return { ok: false, canceled: true };
    }

    const files = [];
    for (const filePath of selected.filePaths) {
      const stat = await fs.promises.stat(filePath);
      if (!stat.isFile()) continue;
      files.push({
        name: path.basename(filePath),
        size: stat.size,
        path: filePath,
      });
    }
    if (files.length === 0) return { ok: false, error: "No se seleccionaron archivos válidos." };

    const controller = new AbortController();
    const transferPromise = sendFilesToPeer({
      peer,
      files,
      localInfo: getLocalInfo(),
      controller,
      onTransferUpdate: (t) => {
        if (t.id) outgoingControllers.set(t.id, controller);
        transfers.set(t.id, t);
        broadcastState();
      },
    });

    try {
      const res = await transferPromise;
      if (res.transferId) outgoingControllers.delete(res.transferId);
      return res;
    } catch (error) {
      return { ok: false, error: error?.message || "No se pudo completar el envío." };
    }
  });

  ipcMain.handle("localsend:send-buffer", async (event, peerFingerprint, payload) => {
    assertTrusted(event);
    const peer = discovery.listPeers().find((p) => p.fingerprint === peerFingerprint);
    if (!peer) return { ok: false, error: "El dispositivo seleccionado ya no está disponible." };

    const raw = payload?.data;
    const buffer = Buffer.isBuffer(raw)
      ? raw
      : raw instanceof ArrayBuffer
        ? Buffer.from(raw)
        : ArrayBuffer.isView(raw)
          ? Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
          : null;
    if (!buffer) return { ok: false, error: "Archivo vacío o inválido." };

    const controller = new AbortController();
    try {
      return await sendFilesToPeer({
        peer,
        files: [
          {
            name: sanitizeFilename(payload?.name || "archivo"),
            size: buffer.byteLength,
            mimeType: payload?.mimeType || "application/octet-stream",
            buffer,
          },
        ],
        localInfo: getLocalInfo(),
        controller,
        onTransferUpdate: (t) => {
          if (t.id) outgoingControllers.set(t.id, controller);
          transfers.set(t.id, t);
          broadcastState();
        },
      });
    } catch (error) {
      return { ok: false, error: error?.message || "No se pudo completar el envío." };
    }
  });

  ipcMain.handle("localsend:respond-incoming", (event, sessionId, accept) => {
    assertTrusted(event);
    incomingRequests.delete(sessionId);
    const ok = server.respondIncoming(sessionId, Boolean(accept));
    broadcastState();
    return { ok, state: getSnapshot() };
  });

  ipcMain.handle("localsend:cancel-transfer", (event, transferId) => {
    assertTrusted(event);
    const controller = outgoingControllers.get(transferId);
    if (controller) {
      controller.abort();
      outgoingControllers.delete(transferId);
      return { ok: true };
    }
    const ok = server.cancelSession(transferId);
    broadcastState();
    return { ok };
  });

  ipcMain.handle("localsend:open-folder", async (event, folderPath) => {
    assertTrusted(event);
    const target = typeof folderPath === "string" && folderPath ? folderPath : getDownloadDir();
    const openErr = await shell.openPath(target);
    return { ok: !openErr, error: openErr || null };
  });

  return {
    shutdown: async () => {
      for (const controller of outgoingControllers.values()) {
        controller.abort();
      }
      outgoingControllers.clear();
      await discovery.stop().catch(() => {});
      await server.stop().catch(() => {});
    },
  };
}

module.exports = {
  registerLocalSend,
};
