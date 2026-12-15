"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const { Readable } = require("node:stream");

const { buildInfoPayload, sanitizeFilename } = require("./protocol.cjs");

function requestJson({ protocol, host, port, path, method = "GET", body, timeoutMs = 65000 }) {
  return new Promise((resolve, reject) => {
    const mod = protocol === "http" ? http : https;
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const req = mod.request(
      {
        hostname: host,
        port,
        path,
        method,
        timeout: timeoutMs,
        headers: payload
          ? {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Length": payload.length,
            }
          : undefined,
        ...(protocol === "https" ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode || 0, json, text });
        });
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error("Tiempo de espera agotado con el dispositivo receptor."));
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function uploadStream({ protocol, host, port, queryPath, stream, size, mimeType, onChunk, signal }) {
  return new Promise((resolve, reject) => {
    const mod = protocol === "http" ? http : https;
    const req = mod.request(
      {
        hostname: host,
        port,
        path: queryPath,
        method: "POST",
        headers: {
          "Content-Type": mimeType || "application/octet-stream",
          "Content-Length": String(size),
        },
        ...(protocol === "https" ? { rejectUnauthorized: false } : {}),
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({ status: res.statusCode || 0, text: Buffer.concat(chunks).toString("utf8") });
        });
      },
    );

    const onAbort = () => {
      try {
        stream.destroy();
      } catch {
        // Ignorar al abortar.
      }
      req.destroy(new Error("Transferencia cancelada."));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    req.on("error", (err) => {
      if (signal) signal.removeEventListener("abort", onAbort);
      reject(err);
    });

    stream.on("data", (chunk) => {
      if (typeof onChunk === "function") onChunk(chunk.length);
    });

    stream.on("error", (err) => {
      req.destroy(err);
    });

    stream.pipe(req);
    req.on("close", () => {
      if (signal) signal.removeEventListener("abort", onAbort);
    });
  });
}

async function sendFilesToPeer({ peer, files, localInfo, onTransferUpdate, controller }) {
  const transferId = crypto.randomUUID();
  const normalizedFiles = files.map((file, idx) => ({
    id: file.id || `file-${idx + 1}`,
    name: sanitizeFilename(file.name),
    size: Number(file.size || 0),
    mimeType: file.mimeType || "application/octet-stream",
    path: file.path || null,
    buffer: file.buffer || null,
    sent: 0,
    status: "pending",
  }));

  let sessionId = "";
  let currentStatus = "waiting";

  const emitUpdate = (extra = {}) => {
    if (typeof onTransferUpdate !== "function") return;
    onTransferUpdate({
      id: transferId,
      sessionId,
      direction: "send",
      peerAlias: peer.alias,
      peerIp: peer.ip,
      peerFingerprint: peer.fingerprint,
      status: currentStatus,
      files: normalizedFiles.map((f) => ({
        id: f.id,
        name: f.name,
        size: f.size,
        received: f.sent,
        status: f.status,
      })),
      error: extra.error || null,
      updatedAt: Date.now(),
    });
  };

  emitUpdate();

  const filesMap = {};
  for (const f of normalizedFiles) {
    filesMap[f.id] = {
      id: f.id,
      fileName: f.name,
      size: f.size,
      fileType: f.mimeType,
    };
  }

  let prepareRes;
  try {
    prepareRes = await requestJson({
      protocol: peer.protocol,
      host: peer.ip,
      port: peer.port,
      path: "/api/localsend/v2/prepare-upload",
      method: "POST",
      body: {
        info: buildInfoPayload(localInfo),
        files: filesMap,
      },
      timeoutMs: 65000,
    });
  } catch (error) {
    currentStatus = "error";
    const msg = error?.message || "No se pudo conectar con el dispositivo receptor.";
    emitUpdate({ error: msg });
    throw new Error(msg);
  }

  if (prepareRes.status === 204) {
    currentStatus = "completed";
    for (const f of normalizedFiles) {
      f.status = "completed";
      f.sent = f.size;
    }
    emitUpdate();
    return { ok: true, transferId };
  }

  if (prepareRes.status === 403) {
    currentStatus = "rejected";
    emitUpdate({ error: "El dispositivo receptor rechazó la transferencia." });
    return { ok: false, rejected: true, transferId };
  }

  if (prepareRes.status !== 200 || !prepareRes.json || !prepareRes.json.sessionId) {
    currentStatus = "error";
    const msg = prepareRes.json?.message || `El receptor respondió con HTTP ${prepareRes.status}.`;
    emitUpdate({ error: msg });
    throw new Error(msg);
  }

  sessionId = String(prepareRes.json.sessionId);
  const tokens = prepareRes.json.files || {};
  currentStatus = "active";
  emitUpdate();

  try {
    for (const file of normalizedFiles) {
      if (controller?.signal?.aborted) {
        throw new Error("Transferencia cancelada.");
      }
      const token = tokens[file.id];
      if (!token) {
        file.status = "skipped";
        emitUpdate();
        continue;
      }

      file.status = "sending";
      emitUpdate();

      const stream = file.path
        ? fs.createReadStream(file.path)
        : Readable.from(Buffer.isBuffer(file.buffer) ? file.buffer : Buffer.from(file.buffer));

      const query = new URLSearchParams({
        sessionId,
        fileId: file.id,
        token: String(token),
      }).toString();

      const uploadRes = await uploadStream({
        protocol: peer.protocol,
        host: peer.ip,
        port: peer.port,
        queryPath: `/api/localsend/v2/upload?${query}`,
        stream,
        size: file.size,
        mimeType: file.mimeType,
        signal: controller?.signal,
        onChunk: (bytes) => {
          file.sent += bytes;
          emitUpdate();
        },
      });

      if (uploadRes.status !== 200) {
        throw new Error(`Error al enviar ${file.name} (HTTP ${uploadRes.status}).`);
      }

      file.status = "completed";
      file.sent = file.size;
      emitUpdate();
    }

    currentStatus = "completed";
    emitUpdate();
    return { ok: true, transferId, sessionId };
  } catch (error) {
    const isCanceled = Boolean(controller?.signal?.aborted);
    currentStatus = isCanceled ? "canceled" : "error";
    if (sessionId) {
      const q = new URLSearchParams({ sessionId }).toString();
      void requestJson({
        protocol: peer.protocol,
        host: peer.ip,
        port: peer.port,
        path: `/api/localsend/v2/cancel?${q}`,
        method: "POST",
        timeoutMs: 3000,
      }).catch(() => {});
    }
    const msg = isCanceled ? "Transferencia cancelada." : error?.message || "Error al enviar archivos.";
    emitUpdate({ error: msg });
    throw new Error(msg);
  }
}

module.exports = {
  sendFilesToPeer,
};
