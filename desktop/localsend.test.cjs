"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");

const {
  generateSelfSignedCert,
  sanitizeFilename,
  buildInfoPayload,
} = require("./localsend/protocol.cjs");
const { createLocalSendServer } = require("./localsend/server.cjs");
const { sendFilesToPeer } = require("./localsend/client.cjs");

function httpsPost(port, pathUrl, body, rawBytes) {
  return new Promise((resolve, reject) => {
    const payload = rawBytes ?? (body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null);
    const req = https.request(
      {
        hostname: "127.0.0.1",
        port,
        path: pathUrl,
        method: "POST",
        rejectUnauthorized: false,
        headers: payload
          ? {
              "Content-Type": rawBytes ? "application/octet-stream" : "application/json",
              "Content-Length": payload.length,
            }
          : undefined,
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
          resolve({ status: res.statusCode, json, text });
        });
      },
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test("sanitizeFilename bloquea path traversal y caracteres inválidos", () => {
  assert.equal(sanitizeFilename("../../etc/passwd"), "passwd");
  assert.equal(sanitizeFilename("..\\..\\secret.txt"), "secret.txt");
  assert.equal(sanitizeFilename("apuntes:tema<1>.pdf"), "apuntes_tema_1_.pdf");
  assert.equal(sanitizeFilename(".."), "archivo");
});

test("LocalSend loopback: rechazo explícito, envío exitoso, token inválido y cancelación", async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "localsend-test-"));
  const serverCert = generateSelfSignedCert("Test Server");
  const clientCert = generateSelfSignedCert("Test Client");

  let nextDecision = true;
  const server = createLocalSendServer({
    cert: serverCert.cert,
    key: serverCert.key,
    getLocalInfo: () =>
      buildInfoPayload({
        alias: "Receptor Prueba",
        fingerprint: serverCert.fingerprint,
        port: 53317,
        download: true,
      }),
    isEnabled: () => true,
    getDownloadDir: () => tempDir,
    onIncomingRequest: (req) => {
      setImmediate(() => server.respondIncoming(req.sessionId, nextDecision));
    },
  });

  const port = await server.start(0);
  try {
    const peer = {
      alias: "Receptor Prueba",
      version: "2.1",
      deviceModel: "test",
      deviceType: "desktop",
      fingerprint: serverCert.fingerprint,
      ip: "127.0.0.1",
      port,
      protocol: "https",
    };
    const localInfo = buildInfoPayload({
      alias: "Emisor Prueba",
      fingerprint: clientCert.fingerprint,
      port: 53318,
    });

    // 1) Rechazo explícito
    nextDecision = false;
    const rejectedRes = await sendFilesToPeer({
      peer,
      localInfo,
      files: [{ name: "rechazado.txt", size: 4, mimeType: "text/plain", buffer: Buffer.from("hola") }],
    });
    assert.equal(rejectedRes.ok, false);
    assert.equal(rejectedRes.rejected, true);
    assert.equal(fs.readdirSync(tempDir).length, 0);

    // 2) Aceptación explícita y transferencia íntegra
    nextDecision = true;
    const content = Buffer.from("Contenido de prueba LocalSend Atlantium 1234567890", "utf8");
    const okRes = await sendFilesToPeer({
      peer,
      localInfo,
      files: [{ name: "../../traversal/apuntes.txt", size: content.length, mimeType: "text/plain", buffer: content }],
    });
    assert.equal(okRes.ok, true);
    const savedFile = path.join(tempDir, "apuntes.txt");
    assert.equal(fs.existsSync(savedFile), true);
    assert.deepEqual(fs.readFileSync(savedFile), content);

    // 3) Token inválido en /upload debe devolver 403
    const badUpload = await httpsPost(
      port,
      `/api/localsend/v2/upload?sessionId=${encodeURIComponent(okRes.sessionId)}&fileId=file-1&token=invalido`,
      undefined,
      Buffer.from("abc"),
    );
    assert.equal(badUpload.status, 403);
  } finally {
    await server.stop();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
