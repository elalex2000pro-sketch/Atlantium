"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_API_URL = "https://academic-autopilot-api.onrender.com";

const DYNAMIC_SHELL_PREFIXES = ["classes", "library", "office"];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".cjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".pdf": "application/pdf",
};

function mimeTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || "application/octet-stream";
}

function isInsideRoot(rootRealPath, candidatePath) {
  try {
    const candidateReal = fs.realpathSync(candidatePath);
    const rel = path.relative(rootRealPath, candidateReal);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  } catch {
    return false;
  }
}

function existingFileWithinRoot(rootRealPath, relativePath) {
  const joined = path.resolve(rootRealPath, relativePath);
  const relCheck = path.relative(rootRealPath, joined);
  if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) return null;
  try {
    const stat = fs.statSync(joined);
    if (!stat.isFile()) return null;
    if (!isInsideRoot(rootRealPath, joined)) return null;
    return joined;
  } catch {
    return null;
  }
}

/**
 * Resuelve una ruta URL contra el bundle estático local `app-web/` de forma
 * segura (sin traversal ni symlinks externos), soportando rutas dinámicas
 * `[id]` mediante plantillas `__shell__`.
 */
function resolveLocalBundleFile(bundleRoot, rawPathname) {
  if (!bundleRoot || typeof rawPathname !== "string") return null;
  let rootRealPath;
  try {
    rootRealPath = fs.realpathSync(bundleRoot);
  } catch {
    return null;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;

  const rawSegments = decoded.split("/");
  if (rawSegments.some((segment) => segment === "..")) return null;

  const clean = decoded.replace(/^\/+/, "");
  const trimmed = clean.replace(/\/+$/, "");

  // 1. Raíz
  if (!trimmed) {
    return existingFileWithinRoot(rootRealPath, "index.html");
  }

  // 2. Archivo exacto (ej: _next/static/..., icons/..., pdf.worker.min.mjs, sw.js)
  const exact = existingFileWithinRoot(rootRealPath, trimmed);
  if (exact) return exact;

  // 3. Ruta como directorio con index.html (trailingSlash: true)
  const dirIndex = existingFileWithinRoot(rootRealPath, path.join(trimmed, "index.html"));
  if (dirIndex) return dirIndex;

  // 4. Ruta como <nombre>.html
  if (!path.extname(trimmed)) {
    const htmlFile = existingFileWithinRoot(rootRealPath, `${trimmed}.html`);
    if (htmlFile) return htmlFile;
  }

  // 5. Rutas dinámicas /classes/<id>, /library/<id>, /office/<id> y payloads RSC (.txt)
  const segments = trimmed.split("/").filter(Boolean);
  if (segments.length >= 2 && DYNAMIC_SHELL_PREFIXES.includes(segments[0])) {
    const section = segments[0];
    const last = segments[segments.length - 1];
    if (last.endsWith(".txt")) {
      const rscCandidate =
        existingFileWithinRoot(rootRealPath, path.join(section, "__shell__", "index.txt")) ||
        existingFileWithinRoot(rootRealPath, path.join(section, "__shell__.txt"));
      if (rscCandidate) return rscCandidate;
    } else if (!MIME_TYPES[path.extname(last).toLowerCase()]) {
      const shellCandidate =
        existingFileWithinRoot(rootRealPath, path.join(section, "__shell__", "index.html")) ||
        existingFileWithinRoot(rootRealPath, path.join(section, "__shell__.html"));
      if (shellCandidate) return shellCandidate;
    }
  }

  // 6. Fallback SPA para rutas sin extensión (ej. deep links)
  if (!path.extname(trimmed)) {
    return existingFileWithinRoot(rootRealPath, "index.html");
  }

  return null;
}

function buildApiForwardUrl(apiBaseUrl, requestUrl) {
  const base = (apiBaseUrl || DEFAULT_API_URL).replace(/\/+$/, "");
  const parsed = new URL(requestUrl);
  return `${base}${parsed.pathname}${parsed.search}`;
}

function hasLocalWebBundle(bundleRoot) {
  if (!bundleRoot) return false;
  try {
    return fs.statSync(path.join(bundleRoot, "index.html")).isFile();
  } catch {
    return false;
  }
}

/**
 * Crea el handler compatible con `session.protocol.handle("https", handler)`.
 */
function createLocalHttpsHandler({
  bundleRoot,
  bundledOrigins,
  apiBaseUrl = DEFAULT_API_URL,
  netFetch,
}) {
  const origins = new Set(bundledOrigins || []);

  return async function handleHttpsRequest(request) {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return netFetch(request);
    }

    if (!origins.has(url.origin)) {
      return netFetch(request);
    }

    // Proxy transparente de /api/* al backend real (mismo origen en el renderer -> 0 CORS).
    if (url.pathname.startsWith("/api/")) {
      const targetUrl = buildApiForwardUrl(apiBaseUrl, request.url);
      const headers = new Headers(request.headers);
      headers.delete("host");
      const init = {
        method: request.method,
        headers,
      };
      if (request.method !== "GET" && request.method !== "HEAD" && request.body != null) {
        init.body = request.body;
        init.duplex = "half";
      }
      return netFetch(targetUrl, init);
    }

    // Solo servimos archivos estáticos locales para GET/HEAD.
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    const filePath = resolveLocalBundleFile(bundleRoot, url.pathname);
    if (!filePath) {
      return new Response("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }

    const contentType = mimeTypeFor(filePath);
    const cacheControl = url.pathname.startsWith("/_next/static/")
      ? "public, max-age=31536000, immutable"
      : "no-cache";

    const headers = {
      "Content-Type": contentType,
      "Cache-Control": cacheControl,
      "X-Atlantium-Local-Bundle": "1",
    };

    if (request.method === "HEAD") {
      try {
        const stat = fs.statSync(filePath);
        return new Response(null, {
          status: 200,
          headers: { ...headers, "Content-Length": String(stat.size) },
        });
      } catch {
        return new Response("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
    }

    try {
      const body = await fs.promises.readFile(filePath);
      return new Response(body, { status: 200, headers });
    } catch {
      return new Response("Not Found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
    }
  };
}

/**
 * Registra el protocolo local en la sesión de Electron si existe el bundle.
 * Devuelve `true` si quedó activo, `false` en caso contrario (modo remoto/dev).
 */
function registerLocalAppProtocol({
  appSession,
  bundleRoot,
  bundledOrigins,
  apiBaseUrl,
  netFetch,
}) {
  if (!appSession?.protocol?.handle || !hasLocalWebBundle(bundleRoot)) {
    return false;
  }
  const handler = createLocalHttpsHandler({
    bundleRoot,
    bundledOrigins,
    apiBaseUrl,
    netFetch,
  });
  appSession.protocol.handle("https", handler);
  return true;
}

module.exports = {
  DEFAULT_API_URL,
  MIME_TYPES,
  buildApiForwardUrl,
  createLocalHttpsHandler,
  hasLocalWebBundle,
  mimeTypeFor,
  registerLocalAppProtocol,
  resolveLocalBundleFile,
};
