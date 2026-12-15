"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");

const {
  DEFAULT_PORT,
  MAX_PREPARE_BODY_BYTES,
  buildInfoPayload,
  sanitizeFilename,
  validatePeerInfo,
  validatePrepareUploadBody,
} = require("./protocol.cjs");

const INCOMING_TIMEOUT_MS = 60000;

function sendJson(res, statusCode, data) {
  const body = data === undefined ? "" : JSON.stringify(data);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}),
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = MAX_PREPARE_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("Cuerpo demasiado grande."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("JSON inválido."));
      }
    });
    req.on("error", reject);
  });
}

function uniqueTargetPath(downloadDir, fileName) {
  const safe = sanitizeFilename(fileName);
  const ext = path.extname(safe);
  const base = path.basename(safe, ext) || "archivo";
  let candidate = path.join(downloadDir, safe);
  let counter = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(downloadDir, `${base} (${counter})${ext}`);
    counter += 1;
  }
  return candidate;
}

function safeTimingEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function createLocalSendServer({
  cert,
  key,
  getLocalInfo,
  isEnabled,
  getDownloadDir,
  onPeerSeen,
  onIncomingRequest,
  onTransferUpdate,
}) {
  let server = null;
  let boundPort = DEFAULT_PORT;
  const sessions = new Map(); // sessionId -> session

  function notifyTransfer(session, extra = {}) {
    if (typeof onTransferUpdate !== "function") return;
    onTransferUpdate({
      id: session.id,
      direction: "receive",
      peerAlias: session.sender.alias,
      peerIp: session.senderIp,
      peerFingerprint: session.sender.fingerprint,
      status: session.status,
      files: Object.values(session.files).map((f) => ({
        id: f.id,
        name: f.fileName,
        size: f.size,
        received: f.received,
        status: f.status,
        savedPath: f.savedPath || null,
      })),
      error: extra.error || session.error || null,
      updatedAt: Date.now(),
    });
  }

  function cleanupSessionTemps(session) {
    for (const file of Object.values(session.files)) {
      if (file.stream) {
        try {
          file.stream.destroy();
        } catch {
          // Ignorar al limpiar.
        }
        file.stream = null;
      }
      if (file.tempPath && fs.existsSync(file.tempPath)) {
        try {
          fs.unlinkSync(file.tempPath);
        } catch {
          // Ignorar al limpiar.
        }
      }
    }
  }

  function respondIncoming(sessionId, accept) {
    const session = sessions.get(sessionId);
    if (!session || session.status !== "pending") return false;
    if (session.decisionTimer) {
      clearTimeout(session.decisionTimer);
      session.decisionTimer = null;
    }
    if (!accept) {
      session.status = "rejected";
      session.resolveDecision(false);
      notifyTransfer(session);
      return true;
    }
    session.status = "active";
    for (const file of Object.values(session.files)) {
      file.token = crypto.randomBytes(24).toString("hex");
    }
    session.resolveDecision(true);
    notifyTransfer(session);
    return true;
  }

  function cancelSession(sessionId) {
    const session = sessions.get(sessionId);
    if (!session) return false;
    if (session.decisionTimer) {
      clearTimeout(session.decisionTimer);
      session.decisionTimer = null;
    }
    if (session.status === "pending" && typeof session.resolveDecision === "function") {
      session.resolveDecision(false);
    }
    session.status = "canceled";
    cleanupSessionTemps(session);
    notifyTransfer(session);
    return true;
  }

  async function handleRequest(req, res) {
    const reqUrl = new URL(req.url || "/", `https://${req.headers.host || "localhost"}`);
    const pathname = reqUrl.pathname;
    const remoteIp = String(req.socket?.remoteAddress || "").replace(/^::ffff:/, "");

    if (req.method === "GET" && pathname === "/api/localsend/v2/info") {
      if (!isEnabled()) {
        sendJson(res, 403, { message: "Recepción desactivada." });
        return;
      }
      sendJson(res, 200, buildInfoPayload({ ...getLocalInfo(), port: boundPort }));
      return;
    }

    if (req.method === "POST" && pathname === "/api/localsend/v2/register") {
      try {
        const body = await readJsonBody(req, 32768);
        const peer = validatePeerInfo(body);
        if (peer && typeof onPeerSeen === "function") {
          onPeerSeen(peer, remoteIp);
        }
        if (!isEnabled()) {
          sendJson(res, 403, { message: "Recepción desactivada." });
          return;
        }
        sendJson(res, 200, buildInfoPayload({ ...getLocalInfo(), port: boundPort }));
      } catch {
        sendJson(res, 400, { message: "Solicitud inválida." });
      }
      return;
    }

    if (req.method === "POST" && pathname === "/api/localsend/v2/prepare-upload") {
      if (!isEnabled()) {
        sendJson(res, 403, { message: "Recepción desactivada." });
        return;
      }
      let parsedBody;
      try {
        parsedBody = await readJsonBody(req);
      } catch (error) {
        sendJson(res, 400, { message: error.message || "Solicitud inválida." });
        return;
      }

      const check = validatePrepareUploadBody(parsedBody);
      if (!check.ok) {
        sendJson(res, 400, { message: check.error });
        return;
      }

      if (typeof onPeerSeen === "function") {
        onPeerSeen(check.info, remoteIp);
      }

      const sessionId = crypto.randomUUID();
      const filesState = {};
      for (const [id, meta] of Object.entries(check.files)) {
        filesState[id] = {
          ...meta,
          token: "",
          received: 0,
          status: "pending",
          tempPath: "",
          savedPath: "",
          stream: null,
        };
      }

      let resolveDecision;
      const decisionPromise = new Promise((resolve) => {
        resolveDecision = resolve;
      });

      const session = {
        id: sessionId,
        sender: check.info,
        senderIp: remoteIp,
        files: filesState,
        status: "pending",
        resolveDecision,
        decisionTimer: null,
        error: null,
      };
      sessions.set(sessionId, session);

      session.decisionTimer = setTimeout(() => {
        if (session.status === "pending") {
          session.status = "rejected";
          session.error = "Tiempo de espera agotado.";
          resolveDecision(false);
          notifyTransfer(session);
        }
      }, INCOMING_TIMEOUT_MS);

      if (typeof onIncomingRequest === "function") {
        onIncomingRequest({
          sessionId,
          sender: {
            alias: check.info.alias,
            deviceModel: check.info.deviceModel,
            deviceType: check.info.deviceType,
            fingerprint: check.info.fingerprint,
            ip: remoteIp,
          },
          files: Object.values(filesState).map((f) => ({
            id: f.id,
            name: f.fileName,
            size: f.size,
            mimeType: f.fileType,
          })),
          expiresAt: Date.now() + INCOMING_TIMEOUT_MS,
        });
      } else {
        respondIncoming(sessionId, false);
      }

      const accepted = await decisionPromise;
      if (!accepted || session.status !== "active") {
        sendJson(res, 403, { message: "Transferencia rechazada." });
        return;
      }

      const tokens = {};
      for (const [id, file] of Object.entries(session.files)) {
        tokens[id] = file.token;
      }
      sendJson(res, 200, { sessionId, files: tokens });
      return;
    }

    if (req.method === "POST" && pathname === "/api/localsend/v2/upload") {
      const sessionId = reqUrl.searchParams.get("sessionId") || "";
      const fileId = reqUrl.searchParams.get("fileId") || "";
      const token = reqUrl.searchParams.get("token") || "";

      const session = sessions.get(sessionId);
      if (!session || session.status !== "active") {
        sendJson(res, 403, { message: "Sesión no válida o cancelada." });
        return;
      }
      const file = session.files[fileId];
      if (!file || !safeTimingEqual(file.token, token)) {
        sendJson(res, 403, { message: "Token de archivo inválido." });
        return;
      }
      if (file.status !== "pending") {
        sendJson(res, 409, { message: "Archivo ya procesado." });
        return;
      }

      const downloadDir = getDownloadDir();
      try {
        await fs.promises.mkdir(downloadDir, { recursive: true });
      } catch {
        sendJson(res, 500, { message: "No se pudo preparar la carpeta de destino." });
        return;
      }

      file.status = "receiving";
      file.token = ""; // Token de un solo uso.
      const tempName = `.localsend-tmp-${sessionId}-${crypto.randomBytes(6).toString("hex")}`;
      file.tempPath = path.join(downloadDir, tempName);
      const writeStream = fs.createWriteStream(file.tempPath);
      file.stream = writeStream;

      let aborted = false;
      const failUpload = (status, msg) => {
        if (aborted) return;
        aborted = true;
        file.status = "error";
        file.stream = null;
        try {
          writeStream.destroy();
        } catch {
          // Ignorar al limpiar.
        }
        if (file.tempPath && fs.existsSync(file.tempPath)) {
          try {
            fs.unlinkSync(file.tempPath);
          } catch {
            // Ignorar al limpiar.
          }
        }
        session.error = msg;
        notifyTransfer(session, { error: msg });
        if (!res.headersSent) sendJson(res, status, { message: msg });
      };

      req.on("data", (chunk) => {
        if (aborted) return;
        file.received += chunk.length;
        if (file.received > file.size) {
          req.destroy();
          failUpload(400, "El archivo supera el tamaño declarado.");
          return;
        }
        if (!writeStream.write(chunk)) {
          req.pause();
          writeStream.once("drain", () => {
            if (!aborted) req.resume();
          });
        }
        notifyTransfer(session);
      });

      req.on("aborted", () => {
        failUpload(499, "Conexión interrumpida.");
      });

      writeStream.on("error", () => {
        failUpload(500, "Error al escribir el archivo.");
      });

      req.on("end", () => {
        if (aborted) return;
        if (session.status !== "active") {
          failUpload(403, "Transferencia cancelada.");
          return;
        }
        writeStream.end(async () => {
          file.stream = null;
          if (file.received !== file.size) {
            failUpload(400, "Archivo incompleto.");
            return;
          }
          try {
            const finalPath = uniqueTargetPath(downloadDir, file.fileName);
            await fs.promises.rename(file.tempPath, finalPath);
            file.tempPath = "";
            file.savedPath = finalPath;
            file.status = "completed";
            const allDone = Object.values(session.files).every((f) => f.status === "completed");
            if (allDone) session.status = "completed";
            notifyTransfer(session);
            sendJson(res, 200, { ok: true });
          } catch {
            failUpload(500, "No se pudo guardar el archivo final.");
          }
        });
      });
      return;
    }

    if (req.method === "POST" && pathname === "/api/localsend/v2/cancel") {
      const sessionId = reqUrl.searchParams.get("sessionId") || "";
      if (cancelSession(sessionId)) {
        sendJson(res, 200, { ok: true });
      } else {
        sendJson(res, 404, { message: "Sesión no encontrada." });
      }
      return;
    }

    sendJson(res, 404, { message: "Ruta no encontrada." });
  }

  async function start(preferredPort = DEFAULT_PORT) {
    if (server) return boundPort;
    const portsToTry = preferredPort === 0 ? [0] : Array.from({ length: 11 }, (_, i) => preferredPort + i);

    for (const port of portsToTry) {
      const candidate = https.createServer({ key, cert }, (req, res) => {
        void handleRequest(req, res);
      });
      try {
        await new Promise((resolve, reject) => {
          candidate.once("error", reject);
          candidate.listen(port, "0.0.0.0", () => {
            candidate.removeListener("error", reject);
            resolve();
          });
        });
        server = candidate;
        const addr = server.address();
        boundPort = typeof addr === "object" && addr ? addr.port : port;
        return boundPort;
      } catch (err) {
        try {
          candidate.close();
        } catch {
          // Ignorar cierre tras error de bind.
        }
        if (err && err.code === "EADDRINUSE" && port !== 0) continue;
        throw err;
      }
    }
    throw new Error("No se encontró un puerto disponible para LocalSend.");
  }

  async function stop() {
    for (const session of sessions.values()) {
      if (session.status === "pending" || session.status === "active") {
        cancelSession(session.id);
      }
    }
    sessions.clear();
    if (!server) return;
    const active = server;
    server = null;
    await new Promise((resolve) => active.close(() => resolve()));
  }

  return {
    start,
    stop,
    getPort: () => boundPort,
    respondIncoming,
    cancelSession,
  };
}

module.exports = {
  createLocalSendServer,
};
