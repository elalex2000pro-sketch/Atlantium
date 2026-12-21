"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
const APP_ORIGIN = "https://academicautopilot.vercel.app";

function createUpdaterHarness({
  platform = "win32",
  isPackaged = true,
  nativeOffice = null,
  windows = [],
  fetchImpl = async () => ({ ok: false }),
} = {}) {
  const ipcHandlers = new Map();
  const broadcasts = [];
  const storageFlushes = [];
  const quitAndInstallCalls = [];

  class FakeAutoUpdater extends EventEmitter {
    constructor() {
      super();
      this.autoDownload = true;
      this.autoInstallOnAppQuit = true;
      this.allowPrerelease = true;
      this.allowDowngrade = true;
      this.checkCalls = 0;
      this.downloadCalls = 0;
      this.checkImpl = async () => {
        this.emit("checking-for-update");
        const info = {
          version: "1.9.0",
          releaseDate: "2026-12-20T10:00:00.000Z",
          files: [{ url: "Academic-Autopilot-Setup.exe", size: 112800000 }],
        };
        this.emit("update-available", info);
        return { updateInfo: info };
      };
      this.downloadImpl = async () => {
        this.emit("download-progress", {
          percent: 45,
          transferred: 50760000,
          total: 112800000,
          bytesPerSecond: 8400000,
        });
        this.emit("update-downloaded", {
          version: "1.9.0",
          releaseDate: "2026-12-20T10:00:00.000Z",
          files: [{ url: "Academic-Autopilot-Setup.exe", size: 112800000 }],
        });
      };
      this.quitAndInstall = (isSilent, isForceRunAfter) => {
        quitAndInstallCalls.push({ isSilent, isForceRunAfter });
      };
    }

    async checkForUpdates() {
      this.checkCalls += 1;
      return this.checkImpl();
    }

    async downloadUpdate() {
      this.downloadCalls += 1;
      return this.downloadImpl();
    }
  }

  const autoUpdater = new FakeAutoUpdater();
  const defaultFrame = { url: `${APP_ORIGIN}/settings` };
  const defaultWin = {
    isDestroyed: () => false,
    isMinimized: () => false,
    restore() {},
    show() {},
    focus() {},
    webContents: {
      isDestroyed: () => false,
      getURL: () => `${APP_ORIGIN}/settings`,
      send: (channel, state) => broadcasts.push({ channel, state }),
      mainFrame: {
        url: defaultFrame.url,
        executeJavaScript: async () => ({ ok: true, blockers: [] }),
      },
    },
  };
  const allWindows = windows.length > 0 ? windows : [defaultWin];

  const context = vm.createContext({
    URL,
    Set,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval: () => ({ unref() {} }),
    clearInterval,
    setImmediate,
    console: { log() {}, warn() {}, error() {} },
    process: { platform },
    globalThis: { fetch: fetchImpl },
    APP_URL: APP_ORIGIN,
    TRUSTED_ORIGINS: new Set([APP_ORIGIN, "https://atlantium.vercel.app"]),
    PARTITION: "persist:academic-autopilot",
    SMOKE: false,
    NATIVE_OFFICE: false,
    autoUpdater,
    nativeOffice,
    mainWindow: allWindows[0],
    quitting: false,
    app: { isPackaged },
    BrowserWindow: {
      getAllWindows: () => allWindows,
    },
    ipcMain: {
      handle: (channel, handler) => ipcHandlers.set(channel, handler),
    },
    session: {
      fromPartition: (partition) => ({
        flushStorageData: () => storageFlushes.push(`storage:${partition}`),
        cookies: {
          flushStore: async () => {
            storageFlushes.push(`cookies:${partition}`);
          },
        },
      }),
    },
  });

  const varsSlice = source.slice(
    source.indexOf("const UPDATE_RELEASES_REPO ="),
    source.indexOf("app.setAppUserModelId("),
  );
  const urlSlice = source.slice(
    source.indexOf("function isAppUrl("),
    source.indexOf("function openExternal("),
  );
  const updaterSlice = source.slice(
    source.indexOf("function cleanReleaseLine("),
    source.indexOf("function configureSession("),
  );

  vm.runInContext(`${varsSlice}\n${urlSlice}\n${updaterSlice}`, context);
  context.configureAutoUpdater();
  context.registerUpdaterControls();

  const trustedEvent = {
    sender: allWindows[0].webContents,
    senderFrame: allWindows[0].webContents.mainFrame,
  };

  return {
    context,
    autoUpdater,
    ipcHandlers,
    broadcasts,
    storageFlushes,
    quitAndInstallCalls,
    trustedEvent,
    allWindows,
  };
}

test("detecta nueva versión y carga novedades reales sin descargar sin permiso", async () => {
  const fetchCalls = [];
  const harness = createUpdaterHarness({
    fetchImpl: async (url) => {
      fetchCalls.push(url);
      if (String(url).endsWith("/v1.9.0/version.json")) {
        return {
          ok: true,
          json: async () => ({
            version: "1.9.0",
            sizeBytes: 112800000,
            notes: [
              "Actualizador integrado con confirmación explícita.",
              "Protección frente a cambios sin guardar antes del reinicio.",
            ],
            releaseUrl:
              "https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/tag/v1.9.0",
          }),
        };
      }
      return { ok: false };
    },
  });

  assert.equal(harness.autoUpdater.autoDownload, false);
  assert.equal(harness.autoUpdater.autoInstallOnAppQuit, false);

  const check = harness.ipcHandlers.get("updater:check");
  await check(harness.trustedEvent);
  await new Promise((resolve) => setTimeout(resolve, 20));

  const getState = harness.ipcHandlers.get("updater:get-state");
  const state = getState(harness.trustedEvent);

  assert.equal(state.status, "available");
  assert.equal(state.version, "1.9.0");
  assert.equal(harness.autoUpdater.downloadCalls, 0);
  assert.match(state.releaseNotes, /confirmación explícita/);
  assert.match(state.releaseNotes, /cambios sin guardar/);
  assert.equal(state.total, 112800000);
  assert.equal(
    state.releaseUrl,
    "https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/tag/v1.9.0",
  );
  assert.equal(fetchCalls.length, 1);
});

test("gestiona corte de red durante la descarga, conserva versión/notas y reintenta con éxito", async () => {
  const harness = createUpdaterHarness({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        version: "1.9.0",
        sizeBytes: 112800000,
        notes: ["Novedad conservada tras corte de red."],
      }),
    }),
  });

  const check = harness.ipcHandlers.get("updater:check");
  const download = harness.ipcHandlers.get("updater:download");
  const getState = harness.ipcHandlers.get("updater:get-state");

  await check(harness.trustedEvent);
  await new Promise((resolve) => setTimeout(resolve, 20));

  // Primer intento: corte de red a mitad de descarga.
  let attempt = 0;
  harness.autoUpdater.downloadImpl = async () => {
    attempt += 1;
    if (attempt === 1) {
      harness.autoUpdater.emit("download-progress", {
        percent: 38,
        transferred: 42864000,
        total: 112800000,
        bytesPerSecond: 5100000,
      });
      const err = new Error("net::ERR_INTERNET_DISCONNECTED");
      harness.autoUpdater.emit("error", err);
      throw err;
    }
    harness.autoUpdater.emit("download-progress", {
      percent: 76,
      transferred: 85728000,
      total: 112800000,
      bytesPerSecond: 9200000,
    });
    harness.autoUpdater.emit("update-downloaded", {
      version: "1.9.0",
      files: [{ url: "Academic-Autopilot-Setup.exe", size: 112800000 }],
    });
  };

  const failed = await download(harness.trustedEvent);
  assert.equal(failed.status, "error");
  assert.equal(failed.errorStage, "download");
  assert.equal(failed.version, "1.9.0");
  assert.match(failed.releaseNotes, /Novedad conservada/);
  assert.match(failed.error, /interrumpió la conexión/i);

  // Segundo intento (Reintentar): refresca metadatos y completa al 100 %.
  const recovered = await download(harness.trustedEvent);
  assert.equal(recovered.status, "ready");
  assert.equal(recovered.progress, 100);
  assert.equal(recovered.version, "1.9.0");
  assert.match(recovered.releaseNotes, /Novedad conservada/);
  assert.equal(getState(harness.trustedEvent).error, null);
});

test("bloquea el reinicio ante cambios sin guardar o LibreOffice abierto y vuelca sesión al aprobarse", async () => {
  let officeSafe = {
    ok: false,
    reason: "libreoffice-open",
    message: "LibreOffice está en ejecución («apuntes.odt»). Guárdalo y ciérralo.",
  };
  let windowGuardResult = {
    ok: false,
    blockers: [
      {
        source: "office",
        message: "Academic Office: hay cambios pendientes de sincronizar.",
      },
    ],
  };
  let focused = 0;

  const customWin = {
    isDestroyed: () => false,
    isMinimized: () => true,
    restore() {
      focused += 1;
    },
    show() {
      focused += 1;
    },
    focus() {
      focused += 1;
    },
    webContents: {
      isDestroyed: () => false,
      getURL: () => `${APP_ORIGIN}/office/doc-1`,
      send() {},
      mainFrame: {
        url: `${APP_ORIGIN}/office/doc-1`,
        executeJavaScript: async () => windowGuardResult,
      },
    },
  };

  const harness = createUpdaterHarness({
    nativeOffice: {
      isActive: () => !officeSafe.ok,
      checkSafeToRestart: async () => officeSafe,
    },
    windows: [customWin],
  });

  const check = harness.ipcHandlers.get("updater:check");
  const download = harness.ipcHandlers.get("updater:download");
  const install = harness.ipcHandlers.get("updater:install");
  const getState = harness.ipcHandlers.get("updater:get-state");

  await check(harness.trustedEvent);
  await download(harness.trustedEvent);
  assert.equal(getState(harness.trustedEvent).status, "ready");

  // 1) Bloqueado por LibreOffice activo.
  const blockedByLo = await install(harness.trustedEvent);
  assert.equal(blockedByLo.ok, false);
  assert.equal(blockedByLo.reason, "libreoffice-open");
  assert.match(blockedByLo.message, /LibreOffice/);
  assert.equal(harness.quitAndInstallCalls.length, 0);
  assert.equal(getState(harness.trustedEvent).status, "ready");

  // 2) LibreOffice cerrado, pero quedan cambios sin guardar en ventana abierta.
  officeSafe = { ok: true };
  const blockedByWindow = await install(harness.trustedEvent);
  assert.equal(blockedByWindow.ok, false);
  assert.equal(blockedByWindow.reason, "unsaved-changes");
  assert.match(blockedByWindow.message, /Academic Office/);
  assert.equal(focused, 3);
  assert.equal(harness.quitAndInstallCalls.length, 0);
  assert.equal(getState(harness.trustedEvent).status, "ready");

  // 3) Todo guardado: vuelca storage + cookies de persist:academic-autopilot y ejecuta quitAndInstall.
  windowGuardResult = { ok: true, blockers: [] };
  const installed = await install(harness.trustedEvent);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(installed.ok, true);
  assert.deepEqual(harness.storageFlushes, [
    "storage:persist:academic-autopilot",
    "cookies:persist:academic-autopilot",
  ]);
  assert.deepEqual(harness.quitAndInstallCalls, [
    { isSilent: true, isForceRunAfter: true },
  ]);
});

test("rechaza orígenes IPC no autorizados y explica errores de integridad SHA-512 y macOS sin firma", async () => {
  const macHarness = createUpdaterHarness({ platform: "darwin" });
  const getState = macHarness.ipcHandlers.get("updater:get-state");
  const check = macHarness.ipcHandlers.get("updater:check");
  const download = macHarness.ipcHandlers.get("updater:download");

  assert.throws(
    () =>
      getState({
        sender: { getURL: () => "https://evil.example/phish" },
        senderFrame: { url: "https://evil.example/phish" },
      }),
    /Origen no autorizado/,
  );

  await check(macHarness.trustedEvent);
  macHarness.autoUpdater.downloadImpl = async () => {
    throw new Error("Code signature at URL did not pass validation");
  };
  const macErr = await download(macHarness.trustedEvent);
  assert.equal(macErr.status, "error");
  assert.match(macErr.error, /macOS.*firma digital de Apple/i);

  macHarness.autoUpdater.downloadImpl = async () => {
    throw new Error("sha512 checksum mismatch");
  };
  const hashErr = await download(macHarness.trustedEvent);
  assert.equal(hashErr.status, "error");
  assert.match(hashErr.error, /SHA-512/i);
});
