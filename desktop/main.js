"use strict";

const {
  app,
  BrowserWindow,
  WebContentsView,
  dialog,
  Menu,
  Notification,
  Tray,
  ipcMain,
  nativeTheme,
  session,
  shell,
} = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const APP_URL = (
  process.env.AUTOPILOT_APP_URL || "https://academicautopilot.vercel.app"
).replace(/\/+$/, "");
const APP_ORIGIN = new URL(APP_URL).origin;
const { isLocalExperiment, registerNativeOffice } = require("./libreoffice/host.cjs");
const NATIVE_OFFICE = isLocalExperiment(APP_URL, process.env.AUTOPILOT_LIBREOFFICE_EXPERIMENT);

// Identidad de datos de las instalaciones publicadas, independiente de la marca.
if (NATIVE_OFFICE) {
  const profile = fs.mkdtempSync(path.join(app.getPath("temp"), "atlantium-electron-experiment-"));
  const sessionData = path.join(profile, "session");
  fs.mkdirSync(sessionData);
  app.setPath("userData", profile);
  app.setPath("sessionData", sessionData);

  // El cierre de la tubería indica que terminó el proceso principal. Los
  // reintentos permiten que los procesos auxiliares liberen archivos en Windows.
  const { spawn } = require("node:child_process");
  const cleanup = spawn(process.execPath, ["-e", `
    process.stdin.resume();
    process.stdin.on("end", () => {
      require("node:fs").rmSync(process.argv[1], {
        recursive: true, force: true, maxRetries: 20, retryDelay: 100,
      });
    });
  `, profile], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    detached: true,
    windowsHide: true,
    stdio: ["pipe", "ignore", "ignore"],
  });
  cleanup.on("error", error => console.warn("No se pudo iniciar la limpieza del perfil experimental:", error.message));
  cleanup.stdin.on("error", () => {});
  cleanup.stdin.unref();
  cleanup.unref();
} else {
  const LEGACY_USER_DATA = path.join(app.getPath("appData"), "academic-autopilot-desktop");
  fs.mkdirSync(LEGACY_USER_DATA, { recursive: true });
  app.setPath("userData", LEGACY_USER_DATA);
  app.setPath("sessionData", LEGACY_USER_DATA);
}
app.setName("MiiBoo");

// electron-updater se carga de forma tolerante para que `npm start` siga
// funcionando aunque las dependencias aún no se hayan instalado.
let autoUpdater = null;
try {
  ({ autoUpdater } = require("electron-updater"));
} catch (error) {
  console.warn("electron-updater no está disponible:", error.message);
}

// DirectComposition puede pintar Chromium por encima del HWND aunque este reciba la entrada.
const { readEnabled, registerSurface, isLocalSender } = require("./libreoffice/surface.cjs");
const LOCAL_OFFICE_PANEL = !NATIVE_OFFICE && process.platform === "win32" && typeof WebContentsView === "function";
let officeEnabled = LOCAL_OFFICE_PANEL && readEnabled(app.getPath("userData"));
if (NATIVE_OFFICE || officeEnabled) app.commandLine.appendSwitch("disable-direct-composition");
const TRUSTED_ORIGINS = new Set([APP_ORIGIN, "https://academicautopilot.vercel.app", "https://atlantium.vercel.app"]);
const PARTITION = NATIVE_OFFICE ? "atlantium-libreoffice-experiment" : "persist:academic-autopilot";
const SMOKE = process.env.AUTOPILOT_SMOKE === "1";
const SMOKE_FILE = process.env.AUTOPILOT_SMOKE_FILE || "";
const ICON_PATH = path.join(__dirname, "assets", "icon.png");
const CHROME_UA = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36 AcademicAutopilotDesktop/${app.getVersion()}`;

let mainWindow = null;
let nativeOffice = null;
let localSendHost = null;
let smokeFinished = false;
let smokeTimer = null;

// --- Auto-actualizaciones silenciosas -------------------------------------
// `electron-updater` descarga el instalador en segundo plano y lo aplica al
// reiniciar. El renderer solo recibe el estado por IPC y muestra el aviso.
const UPDATE_START_DELAY_MS = 4000;
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 horas
let updateCheckTimer = null;
let updateInstallStarted = false;
let updateState = {
  status: "idle", // idle | checking | available | downloading | ready | current | error | disabled
  version: null,
  progress: 0,
  transferred: 0,
  total: 0,
  bytesPerSecond: 0,
  releaseNotes: "",
  releaseDate: null,
  error: null,
};

app.setAppUserModelId("com.academicautopilot.desktop.iconfix1");

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", showMainWindow);
  app.on("before-quit", () => { quitting = true; });

  app.whenReady().then(() => {
    configureSession(session.fromPartition(PARTITION));
    registerWindowControls();
    registerFileControls();
    registerUpdaterControls();
    const { registerLocalSend } = require("./localsend/host.cjs");
    localSendHost = registerLocalSend({
      app,
      BrowserWindow,
      Notification,
      ipcMain,
      dialog,
      shell,
      isTrustedRenderer,
      iconPath: ICON_PATH,
    });
    if (NATIVE_OFFICE || LOCAL_OFFICE_PANEL) {
      const root = app.isPackaged ? process.resourcesPath : __dirname;
      const getWindow = () => mainWindow;
      const getOfficeEnabled = () => officeEnabled;
      const setOfficeEnabled = next => { officeEnabled = LOCAL_OFFICE_PANEL && Boolean(next); };
      const getSurface = LOCAL_OFFICE_PANEL ? registerSurface({
        app, ipcMain, WebContentsView, session, shell, getWindow, origin: APP_ORIGIN,
        enabled: getOfficeEnabled, onEnabledChange: setOfficeEnabled,
      }) : undefined;
      nativeOffice = registerNativeOffice({
        ipcMain, dialog, shell, getWindow, getSurface, isLocalSender,
        editorEnabled: () => NATIVE_OFFICE || officeEnabled,
        origin: APP_ORIGIN, bridge: path.join(root, "libreoffice", "bridge.py"),
        recoveryPath: path.join(process.env.LOCALAPPDATA || app.getPath("appData"),
          NATIVE_OFFICE ? "Atlantium-LibreOffice-Recovery" : "Atlantium-LibreOffice"),
      });
    }
    configureAutoUpdater();
    createWindow({ startMinimized: shouldStartWindowMinimized(), nativeOfficeEnabled: NATIVE_OFFICE || officeEnabled });
    scheduleUpdateChecks();
    app.on("activate", () => {
      if (mainWindow) showMainWindow();
      else if (BrowserWindow.getAllWindows().length === 0) createWindow({ nativeOfficeEnabled: NATIVE_OFFICE || officeEnabled });
    });
  });
}

function attachLoadFailureHandlers(win) {
  const startupUrl = new URL(APP_URL).href;
  let starting = true;
  let offlineRequested = false;
  let minimalRequested = false;
  const showOffline = (description) => {
    if (offlineRequested || minimalRequested || win.isDestroyed()) return;
    offlineRequested = true;
    void win.loadFile(path.join(__dirname, "offline.html"), {
      query: { target: APP_URL, error: description },
    }).catch(() => {});
  };
  win.webContents.on("did-start-navigation", (_event, url, _inPlace, isMainFrame) => {
    if (isMainFrame && isAppUrl(url)) {
      offlineRequested = false;
      minimalRequested = false;
    }
  });
  win.webContents.on("did-navigate", (_event, url, status) => {
    starting = false;
    if (isAppUrl(url) && status >= 400) showOffline(`HTTP ${status}`);
  });
  win.webContents.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || win.isDestroyed()) return;
    const retryStartup = starting && code === -2 && url === startupUrl;
    starting = false;
    if (retryStartup) {
      // Un service worker anterior puede rechazar la navegación si falla Cache Storage.
      // La recarga fuerte omite ese worker y permite que la página lo actualice.
      setImmediate(() => {
        if (!win.isDestroyed()) win.webContents.reloadIgnoringCache();
      });
      return;
    }
    if (SMOKE) {
      finishSmoke(false, `No se pudo cargar ${url}: ${description}`);
      return;
    }
    if (minimalRequested) return;
    if (url.startsWith("file:") && new URL(url).pathname.endsWith("/offline.html")) {
      offlineRequested = true;
      minimalRequested = true;
      void win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(
        '<!doctype html><html lang="es"><title>MiiBoo · Sin conexión</title><p>No se pudo conectar con el servidor ni mostrar la pantalla de ayuda. Cierra y vuelve a abrir la app para intentarlo de nuevo.</p></html>',
      )).catch(() => {});
      return;
    }
    showOffline(description || `Error ${code}`);
  });
}

function createWindow(options = {}) {
  const isMac = process.platform === "darwin";
  const isWindows = process.platform === "win32";
  const { useCustomTitlebar } = readWindowPreferences();
  // El compositor de una ventana transparente no muestra el HWND hijo.
  const transparent = useCustomTitlebar && !options.nativeOfficeEnabled;
  const { startMinimized = false } = options;

  const win = new BrowserWindow({
    width: 1360,
    height: 900,
    // La cabecera compacta mantiene los controles al ocultarse la barra lateral.
    minWidth: 480,
    minHeight: 440,
    show: false,
    // La página pinta su propio cristal; el SO aporta el escritorio y el blur.
    // Con marco nativo la ventana debe ser opaca para que Windows dibuje bien
    // la barra de título y los bordes.
    transparent,
    backgroundColor: transparent
      ? "#00000000"
      : nativeTheme.shouldUseDarkColors
        ? "#10131a"
        : "#eef3fa",
    frame: options.nativeOfficeEnabled || !useCustomTitlebar,
    hasShadow: true,
    title: "MiiBoo",
    icon: ICON_PATH,
    autoHideMenuBar: true,
    ...(useCustomTitlebar && isMac
      ? { vibrancy: "under-window", visualEffectState: "active" }
      : {}),
    ...(transparent && isWindows ? { backgroundMaterial: "acrylic" } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      partition: PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
      ...(NATIVE_OFFICE ? { additionalArguments: ["--atlantium-libreoffice-experiment"] } :
        LOCAL_OFFICE_PANEL ? { additionalArguments: ["--atlantium-libreoffice-panel"] } : {}),
    },
  });

  windowFrames.set(win, { effectiveCustomTitlebar: transparent, requiresNativeFrame: Boolean(options.nativeOfficeEnabled) });
  mainWindow = win;
  win.setMenuBarVisibility(false);
  Menu.setApplicationMenu(null);
  win.webContents.setUserAgent(CHROME_UA);

  win.once("ready-to-show", () => {
    if (SMOKE) return;
    if (startMinimized) {
      win.minimize();
      return;
    }
    win.show();
  });

  win.webContents.on("did-finish-load", () => {
    if (SMOKE) runSmokeTest();
  });

  attachLoadFailureHandlers(win);

  // Los enlaces de otras webs se abren en el navegador del sistema, no dentro
  // de la app. Las rutas internas siguen funcionando con normalidad.
  win.webContents.on("will-navigate", (event, targetUrl) => {
    if (isAppUrl(targetUrl) || targetUrl.startsWith("file:")) return;
    event.preventDefault();
    openExternal(targetUrl);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAppUrl(url)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1100,
          height: 760,
          icon: ICON_PATH,
          autoHideMenuBar: true,
          webPreferences: {
            partition: PARTITION,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    openExternal(url);
    return { action: "deny" };
  });

  // Atajos utiles sin depender de la barra de menus.
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    const ctrl = input.control || input.meta;
    if (input.key === "F5" || (ctrl && input.key.toLowerCase() === "r")) {
      event.preventDefault();
      win.webContents.reload();
    } else if (input.key === "F11") {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    } else if (ctrl && input.shift && input.key.toLowerCase() === "i" && !app.isPackaged) {
      event.preventDefault();
      win.webContents.toggleDevTools();
    }
  });

  win.on("close", closeToTray);
  win.webContents.on("will-prevent-unload", () => {
    // Si hay cambios sin guardar, respeta la cancelación y permite volver a la bandeja.
    if (!quitting) return;
    quitting = false;
    updateInstallStarted = false;
    showMainWindow();
  });
  win.on("closed", () => {
    destroyTray();
    if (mainWindow === win) mainWindow = null;
  });

  win.loadURL(APP_URL);
  return win;
}

let tray = null;
let quitting = false;

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function destroyTray() {
  tray?.destroy();
  tray = null;
}

function backgroundEnabled(prefs) {
  // En Linux puede no haber un anfitrión de bandeja en el escritorio.
  return prefs.background ?? (process.platform !== "linux");
}

function closeToTray(event) {
  if (quitting || SMOKE || NATIVE_OFFICE || !mainWindow) return;
  const prefs = readWindowPreferences();
  if (!backgroundEnabled(prefs)) return;
  if (!tray) {
    try {
      tray = new Tray(ICON_PATH);
      tray.setToolTip("MiiBoo");
      tray.on("click", showMainWindow);
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: "Abrir MiiBoo", click: showMainWindow },
        { type: "separator" },
        { label: "Salir de MiiBoo", click: () => app.quit() },
      ]));
    } catch (error) {
      destroyTray();
      console.warn("Bandeja no disponible", error);
      return;
    }
  }
  event.preventDefault();
  mainWindow.hide();
  if (!prefs.backgroundExplained && Notification.isSupported()) {
    const hint = new Notification({
      title: "MiiBoo sigue en segundo plano",
      body: "Usa el icono de la bandeja para abrir o salir de MiiBoo. Puedes cambiarlo en Ajustes.",
      icon: ICON_PATH,
    });
    hint.on("click", showMainWindow);
    hint.show();
    writeWindowPreferences({ backgroundExplained: true });
  }
}

const AUTOSTART_ARG = "--autostart";
const windowFrames = new WeakMap();

function windowPreferencesPath() {
  return path.join(app.getPath("userData"), "window-preferences.json");
}

function readWindowPreferences() {
  try {
    const raw = fs.readFileSync(windowPreferencesPath(), "utf8");
    const parsed = JSON.parse(raw);
    return {
      ...(typeof parsed.background === "boolean" && { background: parsed.background }),
      ...(parsed.backgroundExplained === true && { backgroundExplained: true }),
      useCustomTitlebar: parsed.useCustomTitlebar !== false,
      openAtLogin: parsed.openAtLogin === true,
      startMinimized: parsed.startMinimized === true,
    };
  } catch {
    // Primera ejecución (o archivo dañado): se conserva la ventana frameless
    // y el inicio automático desactivado.
    return {
      useCustomTitlebar: true,
      openAtLogin: false,
      startMinimized: false,
    };
  }
}

function writeWindowPreferences(patch) {
  try {
    const current = readWindowPreferences();
    const next = { ...current, ...patch };
    fs.writeFileSync(windowPreferencesPath(), JSON.stringify(next, null, 2), "utf8");
    return next;
  } catch (error) {
    console.error("No se pudo guardar la preferencia de la ventana:", error);
    return null;
  }
}

function isAutostartSupported() {
  return !NATIVE_OFFICE && process.platform === "win32";
}

function getAutostartState() {
  if (!isAutostartSupported()) {
    return {
      supported: false,
      openAtLogin: false,
      startMinimized: false,
    };
  }

  const prefs = readWindowPreferences();
  let openAtLogin = prefs.openAtLogin;
  try {
    const loginSettings = app.getLoginItemSettings({ args: [AUTOSTART_ARG] });
    if (typeof loginSettings?.executableWillLaunchAtLogin === "boolean") {
      openAtLogin =
        loginSettings.executableWillLaunchAtLogin &&
        loginSettings.openAtLogin !== false;
    } else if (typeof loginSettings?.openAtLogin === "boolean") {
      openAtLogin = loginSettings.openAtLogin;
    }
  } catch (error) {
    console.warn("No se pudo leer el estado de inicio automático:", error);
  }

  return {
    supported: true,
    openAtLogin,
    startMinimized: prefs.startMinimized,
  };
}

function setAutostartState(payload) {
  if (!isAutostartSupported()) {
    return {
      ok: false,
      error: NATIVE_OFFICE ? "El inicio automático está desactivado durante el experimento." : "El inicio automático solo es compatible con Windows.",
      supported: false,
      openAtLogin: false,
      startMinimized: false,
    };
  }

  const effective = getAutostartState();
  const hasOpenAtLogin = typeof payload?.openAtLogin === "boolean";
  const hasStartMinimized = typeof payload?.startMinimized === "boolean";
  const nextOpenAtLogin = hasOpenAtLogin ? payload.openAtLogin : effective.openAtLogin;
  const nextStartMinimized = hasStartMinimized
    ? payload.startMinimized
    : effective.startMinimized;

  if (hasOpenAtLogin) {
    try {
      app.setLoginItemSettings({
        openAtLogin: nextOpenAtLogin,
        args: nextOpenAtLogin ? [AUTOSTART_ARG] : [],
      });
    } catch (error) {
      console.error("No se pudo actualizar el inicio automático:", error);
      return {
        ok: false,
        error: "No se pudo actualizar el inicio automático en Windows.",
        ...getAutostartState(),
      };
    }
  }

  const saved = writeWindowPreferences({
    openAtLogin: nextOpenAtLogin,
    startMinimized: nextStartMinimized,
  });

  if (!saved) {
    if (hasOpenAtLogin) {
      try {
        app.setLoginItemSettings({
          openAtLogin: effective.openAtLogin,
          args: effective.openAtLogin ? [AUTOSTART_ARG] : [],
        });
      } catch {
        // Mejor esfuerzo para evitar desincronización si falla el disco.
      }
    }
    return {
      ok: false,
      error: "No se pudieron guardar las preferencias de escritorio.",
      ...getAutostartState(),
    };
  }

  return { ok: true, ...getAutostartState() };
}

function shouldStartWindowMinimized(argv = process.argv) {
  if (SMOKE || !isAutostartSupported()) return false;
  const launchedAtLogin = Array.isArray(argv) && argv.includes(AUTOSTART_ARG);
  if (!launchedAtLogin) return false;
  const { startMinimized } = readWindowPreferences();
  return Boolean(startMinimized);
}

function getWindowFrame(event) {
  if (!isTrustedRenderer(event) || event.sender !== mainWindow?.webContents ||
      event.senderFrame !== event.sender.mainFrame) {
    throw new Error("Origen no autorizado");
  }
  const current = BrowserWindow.fromWebContents(event.sender);
  const frame = windowFrames.get(current);
  if (!frame) throw new Error("Ventana no disponible");
  return frame;
}

function getWindowTitlebarState(event) {
  const frame = getWindowFrame(event);
  const { useCustomTitlebar: preferredCustomTitlebar } = readWindowPreferences();
  return { ...frame, preferredCustomTitlebar, useCustomTitlebar: frame.effectiveCustomTitlebar };
}

function saveCustomTitlebar(event, enabled) {
  const state = getWindowTitlebarState(event);
  if (typeof enabled !== "boolean") return { ...state, ok: false };
  // El marco efectivo pertenece a la ventana abierta. Guardar la preferencia
  // nunca cierra el renderer ni interrumpe los documentos activos.
  if (enabled === state.preferredCustomTitlebar) return { ...state, ok: true };
  const saved = writeWindowPreferences({ useCustomTitlebar: enabled });
  return { ...state, ok: Boolean(saved), preferredCustomTitlebar: saved?.useCustomTitlebar ?? state.preferredCustomTitlebar };
}

function registerWindowControls() {
  ipcMain.on("window:minimize", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });
  ipcMain.on("window:toggle-maximize", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  });
  ipcMain.on("window:close", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });

  ipcMain.handle("window:get-preferences", getWindowTitlebarState);
  ipcMain.handle("window:set-custom-titlebar", (event, enabled) =>
    saveCustomTitlebar(event, enabled),
  );
  // Alias con el nombre que usa la integración (setFrameless).
  ipcMain.handle("window:set-frameless", (event, enabled) =>
    saveCustomTitlebar(event, enabled),
  );
  ipcMain.handle("background:preference", (event, enabled) => {
    if (!isTrustedRenderer(event) || event.sender !== mainWindow?.webContents ||
        event.senderFrame !== event.sender.mainFrame || SMOKE || NATIVE_OFFICE) {
      throw new Error("Origen no autorizado");
    }
    if (enabled === undefined) return backgroundEnabled(readWindowPreferences());
    if (typeof enabled !== "boolean" || !writeWindowPreferences({ background: enabled })) {
      throw new Error("No se pudo guardar la preferencia");
    }
    if (!enabled) {
      if (!mainWindow.isVisible()) showMainWindow();
      destroyTray();
    }
    return enabled;
  });
  ipcMain.handle("autostart:get", (event) => {
    if (!isTrustedRenderer(event)) throw new Error("Origen no autorizado");
    return getAutostartState();
  });
  ipcMain.handle("autostart:set", (event, payload) => {
    if (!isTrustedRenderer(event)) throw new Error("Origen no autorizado");
    return setAutostartState(payload);
  });

  // Avisos nativos lanzados desde el renderer (tareas, examenes, chat).
  ipcMain.handle("notifications:show", (event, payload) => {
    if (!Notification.isSupported()) return { ok: false };
    const title = typeof payload?.title === "string" ? payload.title : "MiiBoo";
    const body = typeof payload?.body === "string" ? payload.body : "";
    const notification = new Notification({
      title: title.slice(0, 120),
      body: body.slice(0, 400),
      icon: ICON_PATH,
    });
    notification.on("click", () => {
      const win = BrowserWindow.fromWebContents(event.sender);
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      // Los avisos del chat traen la ruta a abrir; el resto solo enfoca.
      if (typeof payload?.url === "string" && payload.url.startsWith("/")) {
        const target = `${APP_ORIGIN}${payload.url}`;
        if (isAppUrl(target)) void win.loadURL(target);
      }
    });
    notification.show();
    return { ok: true };
  });
}

// --- Archivos del chat: Guardar como... y abrir con el sistema -------------
const MAX_FILE_PAYLOAD_BYTES = 120 * 1024 * 1024;

function filePayload(payload) {
  const raw = payload?.data;
  let buffer = null;
  if (Buffer.isBuffer(raw)) buffer = raw;
  else if (raw instanceof ArrayBuffer) buffer = Buffer.from(raw);
  else if (ArrayBuffer.isView(raw)) {
    buffer = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (!buffer) {
    throw new Error("No se recibió el archivo completo.");
  }
  if (buffer.byteLength > MAX_FILE_PAYLOAD_BYTES) {
    throw new Error("El archivo supera el límite de 120 MB.");
  }
  const name = safeFilename(payload?.name || "adjunto");
  return {
    buffer,
    name,
    extension: path.extname(name).toLowerCase(),
  };
}

function registerFileControls() {
  // Guardar como...: el diálogo nativo del sistema elige la carpeta destino.
  ipcMain.handle("files:save", async (event, payload) => {
    if (!isTrustedRenderer(event)) {
      return { ok: false, error: "Origen no autorizado." };
    }
    const win = BrowserWindow.fromWebContents(event.sender);
    try {
      const { buffer, name, extension } = filePayload(payload);
      const filters = extension
        ? [
            { name: `${extension.slice(1).toUpperCase()} (*${extension})`, extensions: [extension.slice(1)] },
            { name: "Todos los archivos", extensions: ["*"] },
          ]
        : [];
      const options = {
        title: "Guardar archivo",
        defaultPath: path.join(app.getPath("downloads"), name),
        ...(filters.length > 0 ? { filters } : {}),
      };
      const result =
        win && !win.isDestroyed()
          ? await dialog.showSaveDialog(win, options)
          : await dialog.showSaveDialog(options);
      if (result.canceled || !result.filePath) {
        return { ok: false, canceled: true };
      }
      let targetPath = result.filePath;
      if (extension && !path.extname(targetPath)) targetPath += extension;
      await fs.promises.writeFile(targetPath, buffer);
      return { ok: true, path: targetPath };
    } catch (error) {
      console.error("No se pudo guardar el archivo del chat:", error);
      return {
        ok: false,
        error: error?.message || "No se pudo guardar el archivo.",
      };
    }
  });

  // Abrir directamente: se escribe una copia temporal y se lanza con el
  // programa predeterminado de Windows/macOS (visor de fotos, lector de PDF...).
  ipcMain.handle("files:open", async (event, payload) => {
    if (!isTrustedRenderer(event)) {
      return { ok: false, error: "Origen no autorizado." };
    }
    try {
      if (payload?.mode === "pick-office") {
        const win = BrowserWindow.fromWebContents(event.sender);
        const options = { title: "Abrir desde el PC", properties: ["openFile"], filters: [{ name: "Documentos de texto", extensions: ["docx", "html", "htm", "txt", "md"] }] };
        const selected = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
        if (selected.canceled || !selected.filePaths.length) return { ok: false, canceled: true };
        const selectedPath = selected.filePaths[0];
        if (![".docx", ".html", ".htm", ".txt", ".md"].includes(path.extname(selectedPath).toLowerCase())) return { ok: false, error: "Formato no admitido." };
        if ((await fs.promises.stat(selectedPath)).size > 5 * 1024 * 1024) return { ok: false, error: "El archivo supera el límite de 5 MB." };
        if (path.extname(selectedPath).toLowerCase() === ".docx") { const data = await fs.promises.readFile(selectedPath); return { ok: true, name: path.basename(selectedPath), data: data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength) }; }
        return { ok: true, name: path.basename(selectedPath), text: await fs.promises.readFile(selectedPath, "utf8") };
      }
      const { buffer, name } = filePayload(payload);
      const directory = path.join(
        app.getPath("temp"),
        "academic-autopilot",
        `abrir-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      );
      await fs.promises.mkdir(directory, { recursive: true });
      const targetPath = path.join(directory, name);
      await fs.promises.writeFile(targetPath, buffer);
      const openError = await shell.openPath(targetPath);
      if (openError) {
        return { ok: false, error: openError };
      }
      return { ok: true, path: targetPath };
    } catch (error) {
      console.error("No se pudo abrir el archivo del chat:", error);
      return {
        ok: false,
        error: error?.message || "No se pudo abrir el archivo.",
      };
    }
  });
}

function normalizeReleaseNotes(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    return value
      .map((item) => (item && typeof item.note === "string" ? item.note : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function broadcastUpdateState() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    win.webContents.send("updater:state", { ...updateState });
  }
}

function setUpdateState(patch) {
  updateState = { ...updateState, ...patch };
  broadcastUpdateState();
}

function configureAutoUpdater() {
  if (!autoUpdater || NATIVE_OFFICE) {
    updateState = { ...updateState, status: "disabled" };
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;
  autoUpdater.logger = console;

  autoUpdater.on("checking-for-update", () => {
    setUpdateState({ status: "checking", error: null });
  });

  autoUpdater.on("update-available", (info) => {
    setUpdateState({
      status: "available",
      version: info?.version ?? null,
      releaseNotes: normalizeReleaseNotes(info?.releaseNotes),
      releaseDate: info?.releaseDate ?? null,
      progress: 0,
      transferred: 0,
      total: 0,
      error: null,
    });
  });

  autoUpdater.on("update-not-available", () => {
    setUpdateState({ status: "current", progress: 0, error: null });
  });

  autoUpdater.on("download-progress", (progress) => {
    setUpdateState({
      status: "downloading",
      progress: Math.max(0, Math.min(100, Math.round(progress?.percent ?? 0))),
      transferred: progress?.transferred ?? 0,
      total: progress?.total ?? 0,
      bytesPerSecond: progress?.bytesPerSecond ?? 0,
      error: null,
    });
  });

  autoUpdater.on("update-downloaded", (info) => {
    setUpdateState({
      status: "ready",
      version: info?.version ?? updateState.version,
      releaseNotes: normalizeReleaseNotes(info?.releaseNotes),
      releaseDate: info?.releaseDate ?? updateState.releaseDate,
      progress: 100,
      error: null,
    });
  });

  autoUpdater.on("update-cancelled", () => {
    setUpdateState({ status: "available", progress: 0 });
  });

  autoUpdater.on("error", (error) => {
    if (updateInstallStarted) {
      quitting = false;
      updateInstallStarted = false;
    }
    console.error("Error del actualizador:", error);
    setUpdateState({
      status: "error",
      error: error?.message || "No se pudo comprobar la actualización.",
    });
  });
}

function scheduleUpdateChecks() {
  if (SMOKE) return;

  if (!autoUpdater || !app.isPackaged) {
    // En desarrollo no hay app-update.yml ni instalador que actualizar.
    setUpdateState({ status: "disabled" });
    return;
  }

  const check = () => {
    autoUpdater.checkForUpdates().catch((error) => {
      console.error("No se pudo comprobar la actualización:", error);
      setUpdateState({
        status: "error",
        error: error?.message || "No se pudo comprobar la actualización.",
      });
    });
  };

  // Espera a que la ventana termine de pintar para no competir con el arranque.
  setTimeout(check, UPDATE_START_DELAY_MS);
  updateCheckTimer = setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  if (typeof updateCheckTimer.unref === "function") updateCheckTimer.unref();
}

function isTrustedRenderer(event) {
  try {
    const rawUrl = event.senderFrame?.url || event.sender.getURL();
    return isAppOrigin(rawUrl);
  } catch {
    return false;
  }
}

function registerUpdaterControls() {
  ipcMain.handle("updater:get-state", (event) => {
    if (!isTrustedRenderer(event)) throw new Error("Origen no autorizado");
    return { ...updateState };
  });

  ipcMain.handle("updater:check", async (event) => {
    if (!isTrustedRenderer(event)) throw new Error("Origen no autorizado");
    if (!autoUpdater || !app.isPackaged) {
      setUpdateState({ status: "disabled" });
      return { ...updateState };
    }
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      setUpdateState({
        status: "error",
        error: error?.message || "No se pudo comprobar la actualización.",
      });
    }
    return { ...updateState };
  });

  ipcMain.handle("updater:download", async (event) => {
    if (!isTrustedRenderer(event)) throw new Error("Origen no autorizado");
    if (!autoUpdater || !app.isPackaged) {
      return { ...updateState, status: "disabled" };
    }
    try {
      await autoUpdater.downloadUpdate();
    } catch (error) {
      // Si ya hay una descarga en curso, no es un fallo real.
      if (!/already|in progress/i.test(String(error?.message ?? ""))) {
        setUpdateState({
          status: "error",
          error: error?.message || "No se pudo descargar la actualización.",
        });
      }
    }
    return { ...updateState };
  });

  ipcMain.handle("updater:install", (event) => {
    if (!isTrustedRenderer(event)) throw new Error("Origen no autorizado");
    if (!autoUpdater || !app.isPackaged) {
      return { ok: false, reason: "not-packaged" };
    }
    if (updateState.status !== "ready") {
      return { ok: false, reason: "not-ready" };
    }
    if (nativeOffice?.isActive(mainWindow)) {
      return { ok: false, reason: "libreoffice-open" };
    }
    if (updateInstallStarted) return { ok: true };

    updateInstallStarted = true;
    // Instalación silenciosa y relanzado automático al terminar.
    setImmediate(() => {
      // El actualizador cierra las ventanas antes de emitir before-quit.
      quitting = true;
      autoUpdater.quitAndInstall(true, true);
    });
    return { ok: true };
  });
}

function configureSession(appSession) {
  const allowedPermissions = new Set([
    "notifications",
    "clipboard-sanitized-write",
    "fullscreen",
    "media",
  ]);

  appSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    return isAppOrigin(requestingOrigin) && allowedPermissions.has(permission);
  });

  appSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      const origin = details.requestingUrl || "";
      callback(isAppOrigin(origin) && allowedPermissions.has(permission));
    },
  );

  appSession.on("will-download", (_event, item) => {
    const filename = safeFilename(item.getFilename());
    let target = path.join(app.getPath("downloads"), filename);
    if (fs.existsSync(target)) {
      const extension = path.extname(filename);
      const base = path.basename(filename, extension);
      target = path.join(
        app.getPath("downloads"),
        `${base}-${new Date().toISOString().replace(/[:.]/g, "-")}${extension}`,
      );
    }
    item.setSavePath(target);
    item.once("done", (_downloadEvent, state) => {
      if (state !== "completed") return;
      if (Notification.isSupported()) {
        new Notification({
          title: "Descarga completada",
          body: path.basename(target),
          icon: ICON_PATH,
        }).show();
      }
    });
  });
}

function isAppUrl(targetUrl) {
  try {
    const url = new URL(targetUrl);
    return TRUSTED_ORIGINS.has(url.origin) && url.protocol === "https:";
  } catch {
    return false;
  }
}

function isAppOrigin(origin) {
  try {
    return TRUSTED_ORIGINS.has(new URL(origin).origin);
  } catch {
    return false;
  }
}

function openExternal(targetUrl) {
  try {
    const url = new URL(targetUrl);
    if (url.protocol === "https:" || url.protocol === "http:" || url.protocol === "mailto:") {
      void shell.openExternal(targetUrl);
    }
  } catch {
    // Ignorar enlaces mal formados.
  }
}

function safeFilename(filename) {
  const cleaned = String(filename || "descarga")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .trim();
  return cleaned || "descarga";
}

function runSmokeTest() {
  if (!mainWindow || smokeFinished) return;
  smokeFinished = true;
  if (smokeTimer) clearTimeout(smokeTimer);
  mainWindow.webContents
    .executeJavaScript(
      `({ title: document.title, href: location.href, userAgent: navigator.userAgent, text: (document.body.innerText || "").slice(0, 500) })`,
      true,
    )
    .then((result) => {
      const ok =
        result &&
        typeof result.href === "string" &&
        isAppOrigin(result.href) &&
        String(result.userAgent).includes("AcademicAutopilotDesktop/") &&
        (["Academic Autopilot", "Atlantium", "MiiBoo"].some((name) =>
          String(result.title).includes(name) || String(result.text).includes(name)));
      finishSmoke(
        ok,
        ok
          ? "La app de escritorio carga la web correctamente."
          : "La página cargada no parece MiiBoo o falta la identificación de escritorio.",
      );
    })
    .catch((error) => finishSmoke(false, error.message));
}

function finishSmoke(ok, message) {
  if (smokeTimer) clearTimeout(smokeTimer);
  const payload = {
    ok,
    message,
    url: APP_URL,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    at: new Date().toISOString(),
  };
  if (SMOKE_FILE) {
    try {
      fs.writeFileSync(SMOKE_FILE, JSON.stringify(payload, null, 2), "utf8");
    } catch {
      // El código de salida sigue indicando el resultado.
    }
  }
  console.log(`SMOKE ${ok ? "OK" : "FAIL"}: ${message}`);
  app.exit(ok ? 0 : 1);
}

if (SMOKE) {
  smokeTimer = setTimeout(() => {
    finishSmoke(false, "Tiempo de espera agotado al cargar la app.");
  }, 45000);
}

app.on("will-quit", () => {
  destroyTray();
  if (updateCheckTimer) {
    clearInterval(updateCheckTimer);
    updateCheckTimer = null;
  }
  if (localSendHost) {
    void localSendHost.shutdown();
    localSendHost = null;
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
