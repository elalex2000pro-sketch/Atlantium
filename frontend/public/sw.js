/* Service worker de Academic Autopilot.
 *
 * - Guarda el armazon de la app y los recursos de Next para abrirla sin conexion.
 * - Las respuestas de la API se cachean aparte, en IndexedDB, desde el cliente
 *   (asi no se mezclan datos privados con la cache publica del service worker).
 * - Navegacion: red primero; si falla, usa la ultima pagina visitada.
 */
const VERSION = "2026-12-28-1";
const PDF_WORKER = "/pdf.worker.min.mjs";
const PRECACHE = `autopilot-precache-${VERSION}`;
const STATIC_CACHE = `autopilot-static-${VERSION}`;
const PAGES_CACHE = `autopilot-pages-${VERSION}`;

const PRECACHE_URLS = [
  "/offline.html",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  PDF_WORKER,
];

function extractStaticAssets(html) {
  if (typeof html !== "string" || !html) return [];
  return Array.from(
    new Set(
      Array.from(
        html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g),
        (match) => match[1],
      ),
    ),
  );
}

function isUsableStaticResponse(url, response) {
  if (!response || !response.ok) return false;
  if (response.type === "opaqueredirect") return false;
  try {
    const rawUrl = typeof url === "string" ? url : url?.url || "";
    const pathname = new URL(rawUrl, self.location.origin).pathname;
    if (/\.(?:css|js)$/i.test(pathname)) {
      const contentType = response.headers?.get?.("content-type") || "";
      if (/text\/html/i.test(contentType)) return false;
    }
  } catch {
    return false;
  }
  return true;
}

async function hasAllCachedAssets(response) {
  if (!response || !response.ok || response.type === "opaqueredirect") return false;
  try {
    const html = await response.clone().text();
    const assets = extractStaticAssets(html);
    if (assets.length === 0) return true;
    const checks = await Promise.all(
      assets.map((assetUrl) =>
        caches.match(assetUrl).then(
          (cached) => isUsableStaticResponse(assetUrl, cached),
          () => false,
        ),
      ),
    );
    return checks.every(Boolean);
  } catch {
    return false;
  }
}

async function findValidCachedPage(request) {
  const findCached = (key) => caches.match(key).catch(() => undefined);
  const candidates = [
    await caches.open(PAGES_CACHE).then((cache) => cache.match(request)).catch(() => undefined),
    await findCached(request),
    await findCached("/"),
  ];
  for (const candidate of candidates) {
    if (candidate && (await hasAllCachedAssets(candidate))) {
      return candidate;
    }
  }
  return findCached("/offline.html");
}

// Guarda el HTML inicial y los chunks que referencia. Solo persiste "/" si
// todos sus CSS/JS de /_next/static/ se descargaron y validaron correctamente.
async function precacheShell(cache) {
  try {
    const shell = await fetch("/", { cache: "reload" });
    if (!shell.ok || shell.type === "opaqueredirect") return;
    const html = await shell.clone().text();
    const assets = extractStaticAssets(html);
    const entries = [];
    if (assets.length > 0) {
      const results = await Promise.all(
        assets.map(async (url) => {
          try {
            const assetResponse = await fetch(url);
            if (!isUsableStaticResponse(url, assetResponse)) return null;
            return { url, response: assetResponse };
          } catch {
            return null;
          }
        }),
      );
      if (results.some((entry) => !entry)) return;
      entries.push(...results);
    }
    if (entries.length > 0) {
      const staticCache = await caches.open(STATIC_CACHE);
      await Promise.all(entries.map((entry) => staticCache.put(entry.url, entry.response)));
    }
    await cache.put("/", shell);
  } catch {
    // Si falla, todavía queda la página offline y la copia de navegación.
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(PRECACHE);
      await Promise.allSettled(PRECACHE_URLS.map((url) => cache.add(url)));
      await precacheShell(cache);
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const allowed = new Set([PRECACHE, STATIC_CACHE, PAGES_CACHE]);
      const names = await caches.keys();
      const obsolete = names.filter((name) => /^autopilot-(precache|static|pages)-/.test(name) && !allowed.has(name));
      await Promise.all(obsolete.map((name) => caches.delete(name)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") event.waitUntil(self.skipWaiting());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const target = event.notification.data?.url;
    const url = new URL(target || "/", self.location.origin);
    if (url.origin !== self.location.origin) return;
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const client = windows.find((item) => item.url === url.href) || windows[0];
    if (client) {
      if (target && client.url !== url.href) await client.navigate(url.href);
      await client.focus();
    } else {
      await self.clients.openWindow(url.href);
    }
  })());
});

// Ruta fija: renovar con red evita conservar un worker de otra versión de PDF.js.
async function networkFirstPdfWorker(request) {
  let response;
  try {
    response = await fetch(request, { cache: "no-cache" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
  } catch (error) {
    const cached =
      (await caches
        .open(STATIC_CACHE)
        .then((cache) => cache.match(request))
        .catch(() => undefined)) ||
      (await caches.match(PDF_WORKER).catch(() => undefined));
    if (cached) return cached;
    throw error;
  }
  try {
    const cache = await caches.open(STATIC_CACHE);
    await cache.put(request, response.clone());
  } catch {
    console.warn("Service Worker: no se pudo guardar el worker PDF en cache.");
  }
  return response;
}

async function networkFirstPage(request) {
  let response;
  try {
    response = await fetch(request);
    if (!response.ok || response.type === "opaqueredirect") {
      throw new Error(`HTTP ${response.status}`);
    }
  } catch {
    return findValidCachedPage(request);
  }
  try {
    const cache = await caches.open(PAGES_CACHE);
    await cache.put(request, response.clone());
  } catch {
    // Si Cache Storage falla, la respuesta de red sigue siendo válida.
  }
  return response;
}

async function cacheFirstStatic(request) {
  const cached = await caches.match(request).catch(() => undefined);
  if (cached && isUsableStaticResponse(request, cached)) return cached;
  const response = await fetch(request);
  if (isUsableStaticResponse(request, response)) {
    try {
      const cache = await caches.open(STATIC_CACHE);
      await cache.put(request, response.clone());
    } catch {
      console.warn("Service Worker: no se pudo guardar un recurso estatico en cache.");
    }
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  if (url.origin !== self.location.origin) return;

  // La API se gestiona en la app con IndexedDB. Nunca se cachea aqui.
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return;

  if (url.pathname === PDF_WORKER) {
    event.respondWith(networkFirstPdfWorker(request));
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(request));
    return;
  }

  // Navegacion interna de Next (RSC): red primero con ultima copia de respaldo.
  if (request.headers.get("RSC") === "1" || url.searchParams.has("_rsc")) {
    event.respondWith(networkFirstPage(request));
    return;
  }

  if (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname.startsWith("/icons/") ||
    /\.(?:css|js|png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/i.test(url.pathname)
  ) {
    event.respondWith(cacheFirstStatic(request));
  }
});
