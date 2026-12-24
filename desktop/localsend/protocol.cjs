"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PROTOCOL_VERSION = "2.1";
const DEFAULT_PORT = 53317;
const MULTICAST_GROUP = "224.0.0.167";
const MAX_FILES_PER_SESSION = 100;
const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const MAX_PREPARE_BODY_BYTES = 512 * 1024;

function sanitizeFilename(rawName) {
  const base = path.basename(String(rawName || "archivo").replace(/\\/g, "/"));
  const cleaned = base
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .replace(/^\.+$/, "")
    .trim();
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "archivo";
  }
  return cleaned.slice(0, 180);
}

function sanitizeAlias(rawAlias) {
  const cleaned = String(rawAlias || "")
    .replace(/[\u0000-\u001f]/g, "")
    .trim()
    .slice(0, 48);
  return cleaned || "Atlantium Escritorio";
}

function isValidPort(port) {
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

// --- Generador mínimo ASN.1 DER para certificado TLS autofirmado ----------
function derLength(length) {
  if (length < 0x80) return Buffer.from([length]);
  const bytes = [];
  let n = length;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content);
  return Buffer.concat([Buffer.from([tag]), derLength(buf.length), buf]);
}

function derInt(value) {
  let buf = Buffer.isBuffer(value) ? value : Buffer.from(value);
  if (buf.length === 0) buf = Buffer.from([0]);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
  return derTag(0x02, buf);
}

function derOid(oidBytes) {
  return derTag(0x06, Buffer.from(oidBytes));
}

function derSeq(items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derTag(0x31, Buffer.concat(items));
}

function derBitString(buf) {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), buf]));
}

function derUtcTime(date) {
  const yy = String(date.getUTCFullYear() % 100).padStart(2, "0");
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mi = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, "ascii"));
}

function generateSelfSignedCert(commonName = "Atlantium LocalSend") {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

  // OID sha256WithRSAEncryption: 1.2.840.113549.1.1.11
  const sigAlg = derSeq([
    derOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]),
    derTag(0x05, Buffer.alloc(0)),
  ]);

  // OID commonName: 2.5.4.3
  const cnAttr = derSet([
    derSeq([
      derOid([0x55, 0x04, 0x03]),
      derTag(0x0c, Buffer.from(String(commonName).slice(0, 60), "utf8")),
    ]),
  ]);
  const nameSeq = derSeq([cnAttr]);

  const now = new Date();
  const validFrom = new Date(now.getTime() - 60 * 60 * 1000);
  const validTo = new Date(now.getTime() + 365 * 24 * 60 * 60 * 1000);
  const validity = derSeq([derUtcTime(validFrom), derUtcTime(validTo)]);

  const serial = derInt(crypto.randomBytes(16).map((b, i) => (i === 0 ? b & 0x7f : b)));
  const version = derTag(0xa0, derInt(Buffer.from([2]))); // v3

  // BasicConstraints CA:FALSE (2.5.29.19)
  const extensions = derTag(
    0xa3,
    derSeq([
      derSeq([
        derOid([0x55, 0x1d, 0x13]),
        derTag(0x01, Buffer.from([0xff])),
        derTag(0x04, derSeq([])),
      ]),
    ]),
  );

  const tbs = derSeq([
    version,
    serial,
    sigAlg,
    nameSeq,
    validity,
    nameSeq,
    publicKey,
    extensions,
  ]);

  const signature = crypto.sign("sha256", tbs, privateKey);
  const certDer = derSeq([tbs, sigAlg, derBitString(signature)]);
  const certBase64 = certDer.toString("base64").match(/.{1,64}/g).join("\n");
  const certPem = `-----BEGIN CERTIFICATE-----\n${certBase64}\n-----END CERTIFICATE-----\n`;
  const fingerprint = crypto.createHash("sha256").update(certDer).digest("hex");

  return { cert: certPem, key: privateKey, fingerprint };
}

function loadOrCreateIdentity(identityFile) {
  try {
    if (identityFile && fs.existsSync(identityFile)) {
      const parsed = JSON.parse(fs.readFileSync(identityFile, "utf8"));
      if (
        parsed &&
        typeof parsed.cert === "string" &&
        typeof parsed.key === "string" &&
        typeof parsed.fingerprint === "string" &&
        parsed.fingerprint.length >= 16
      ) {
        return {
          alias: sanitizeAlias(parsed.alias),
          cert: parsed.cert,
          key: parsed.key,
          fingerprint: parsed.fingerprint,
          downloadDir: typeof parsed.downloadDir === "string" ? parsed.downloadDir : "",
        };
      }
    }
  } catch {
    // Regenerar identidad si el archivo está corrupto.
  }

  const generated = generateSelfSignedCert("Atlantium LocalSend");
  const identity = {
    alias: "Atlantium Escritorio",
    cert: generated.cert,
    key: generated.key,
    fingerprint: generated.fingerprint,
    downloadDir: "",
  };
  saveIdentity(identityFile, identity);
  return identity;
}

function saveIdentity(identityFile, identity) {
  if (!identityFile) return;
  try {
    fs.mkdirSync(path.dirname(identityFile), { recursive: true });
    fs.writeFileSync(identityFile, JSON.stringify(identity, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
  } catch {
    // No bloquear ejecución si falla escritura en disco.
  }
}

function buildInfoPayload({ alias, fingerprint, port, protocol = "https", download = false }) {
  return {
    alias: sanitizeAlias(alias),
    version: PROTOCOL_VERSION,
    deviceModel: `${os.platform()} ${os.arch()}`,
    deviceType: "desktop",
    fingerprint: String(fingerprint),
    port: isValidPort(port) ? port : DEFAULT_PORT,
    protocol: protocol === "http" ? "http" : "https",
    download: Boolean(download),
  };
}

function buildAnnouncement(info, announce = true) {
  return {
    ...buildInfoPayload(info),
    announce: Boolean(announce),
  };
}

function validatePeerInfo(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (typeof payload.alias !== "string" || typeof payload.fingerprint !== "string") return null;
  if (!payload.fingerprint || payload.fingerprint.length > 128) return null;
  const port = Number(payload.port);
  if (!isValidPort(port)) return null;
  const protocol = payload.protocol === "http" ? "http" : "https";
  return {
    alias: sanitizeAlias(payload.alias),
    version: typeof payload.version === "string" ? payload.version.slice(0, 16) : PROTOCOL_VERSION,
    deviceModel: typeof payload.deviceModel === "string" ? payload.deviceModel.slice(0, 64) : "",
    deviceType: typeof payload.deviceType === "string" ? payload.deviceType.slice(0, 24) : "desktop",
    fingerprint: payload.fingerprint,
    port,
    protocol,
  };
}

function validatePrepareUploadBody(body) {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Cuerpo inválido." };
  }
  const sender = validatePeerInfo(body.info);
  if (!sender) {
    return { ok: false, error: "Identidad del emisor inválida." };
  }
  if (!body.files || typeof body.files !== "object" || Array.isArray(body.files)) {
    return { ok: false, error: "Lista de archivos inválida." };
  }
  const entries = Object.entries(body.files);
  if (entries.length === 0 || entries.length > MAX_FILES_PER_SESSION) {
    return { ok: false, error: "Cantidad de archivos fuera de rango." };
  }
  const files = {};
  for (const [fileId, meta] of entries) {
    if (!fileId || fileId.length > 128 || !meta || typeof meta !== "object") {
      return { ok: false, error: "Metadatos de archivo inválidos." };
    }
    const size = Number(meta.size);
    if (!Number.isFinite(size) || size < 0 || size > MAX_FILE_BYTES) {
      return { ok: false, error: "Tamaño de archivo no permitido." };
    }
    files[fileId] = {
      id: fileId,
      fileName: sanitizeFilename(meta.fileName),
      size: Math.floor(size),
      fileType: typeof meta.fileType === "string" ? meta.fileType.slice(0, 128) : "application/octet-stream",
    };
  }
  return { ok: true, info: sender, files };
}

module.exports = {
  PROTOCOL_VERSION,
  DEFAULT_PORT,
  MULTICAST_GROUP,
  MAX_FILES_PER_SESSION,
  MAX_FILE_BYTES,
  MAX_PREPARE_BODY_BYTES,
  sanitizeFilename,
  sanitizeAlias,
  isValidPort,
  generateSelfSignedCert,
  loadOrCreateIdentity,
  saveIdentity,
  buildInfoPayload,
  buildAnnouncement,
  validatePeerInfo,
  validatePrepareUploadBody,
};
