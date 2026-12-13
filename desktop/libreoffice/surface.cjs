"use strict";

const fs = require("node:fs");
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const { authorized } = require("./host.cjs");

const PAGES = ["/documents", "/settings"];
const OFFICIAL_DOWNLOAD = "https://www.libreoffice.org/download/";
const PANEL_FILE = join(__dirname, "panel.html");

function readEnabled(userData) {
  try { return JSON.parse(fs.readFileSync(join(userData, "libreoffice.json"), "utf8")).enabled === true; }
  catch { return false; }
}

function writeEnabled(userData, enabled) {
  const file = join(userData, "libreoffice.json");
  fs.writeFileSync(file + ".tmp", JSON.stringify({ enabled }), "utf8");
  fs.renameSync(file + ".tmp", file);
}

function isLocalSender(event, surface, win) {
  return !!surface && !!win && !win.isDestroyed() && surface.win === win && surface.visible &&
    !surface.contents.isDestroyed() && event.sender === surface.contents &&
    !!event.senderFrame && event.senderFrame === surface.contents.mainFrame && event.senderFrame.url === surface.url;
}

function dockBounds(rect, size, zoom) {
  if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite) ||
      !Number.isFinite(zoom) || zoom <= 0) return null;
  const [left, top, right, bottom] = rect.map(value => Math.round(value * zoom));
  if (left < 0 || top < 0 || right > size[0] + 1) return null;
  const width = Math.min(right, size[0]) - left;
  const height = Math.min(bottom, size[1]) - top;
  return width >= 240 && height >= 120 ? { x: left, y: top, width, height } : null;
}

const READ_DOCK = `(() => {
  const dock = document.querySelector("[data-libreoffice-dock]");
  if (!dock || document.querySelector('[aria-modal="true"]')) return null;
  const style = getComputedStyle(dock);
  if (style.visibility !== "visible" || style.display === "none" ||
      Number.parseFloat(style.opacity) === 0 || (dock.offsetParent === null && style.position !== "fixed")) return null;
  const {left, top, right, bottom} = dock.getBoundingClientRect();
  if (right - left < 240 || bottom - top < 120) return null;
  return { rect: [left, top, right, bottom], dark: document.documentElement.classList.contains("dark"),
    font: Number.parseFloat(style.fontSize) };
})()`;

function registerSurface({ app, ipcMain, WebContentsView, session, shell, getWindow, origin, enabled, onEnabledChange }) {
  let current = null;
  let liveEnabled = typeof enabled === "function" ? Boolean(enabled()) : Boolean(enabled);
  const isEnabled = () => (typeof enabled === "function" ? Boolean(enabled()) : liveEnabled);
  const localSession = session.fromPartition("atlantium-libreoffice-local-ui");
  localSession.setPermissionCheckHandler(() => false);
  localSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  localSession.on("will-download", event => event.preventDefault());
  localSession.webRequest.onBeforeRequest((details, callback) => {
    let allowed = false;
    try {
      const request = new URL(details.url);
      request.search = "";
      allowed = ["panel.html", "panel.css", "panel.js"].some(file =>
        request.href === pathToFileURL(join(__dirname, file)).href);
    } catch { /* Deny invalid URLs. */ }
    callback({ cancel: !allowed });
  });

  function dispose() {
    if (!current) return;
    const { win, view, contents, timer, destroy, away, inPage, minimized, syncPosition } = current;
    current = null;
    clearInterval(timer);
    win.removeListener("closed", destroy);
    win.removeListener("minimize", minimized);
    win.removeListener("resize", syncPosition);
    win.removeListener("maximize", syncPosition);
    win.removeListener("unmaximize", syncPosition);
    win.removeListener("restore", syncPosition);
    if (!win.isDestroyed()) {
      win.webContents.removeListener("did-start-navigation", away);
      win.webContents.removeListener("did-navigate-in-page", inPage);
      win.contentView.removeChildView(view);
    }
    if (!contents.isDestroyed()) contents.close();
  }

  async function position(surface) {
    if (surface.positioning || current !== surface) return;
    const { win, view } = surface;
    surface.positioning = true;
    try {
      if (win.isDestroyed() || win.isMinimized()) { surface.minimized(); return; }
      if (!isPageOf(win, surface.page)) { surface.minimized(); return; }
      const data = await win.webContents.mainFrame.executeJavaScript(READ_DOCK);
      if (current !== surface || win.isDestroyed()) return;
      if (!isPageOf(win, surface.page)) { surface.minimized(); return; }
      const bounds = dockBounds(data?.rect, win.getContentSize(), win.webContents.getZoomFactor());
      surface.visible = Boolean(bounds) && !win.isMinimized();
      if (bounds) {
        surface.bounds = bounds;
        if (JSON.stringify(view.getBounds()) !== JSON.stringify(bounds)) view.setBounds(bounds);
        const font = Math.max(12, Math.min(16, data.font || 14));
        const theme = `${data.dark},${font}`;
        if (surface.theme !== theme && surface.contents.getURL() === surface.url) {
          surface.theme = theme;
          void surface.contents.executeJavaScript(`document.documentElement.classList.toggle("dark", ${data.dark === true});
            document.documentElement.style.fontSize = "${font}px";`).catch(() => {});
        }
      }
      view.setVisible(surface.visible);
    } catch {
      if (current === surface) surface.minimized();
    } finally { surface.positioning = false; }
  }

  function isPageOf(win, page) {
    return authorized({ sender: win.webContents, senderFrame: win.webContents.mainFrame }, win, origin, page);
  }

  function show(win, page) {
    if (current?.win === win && current.page === page) return;
    dispose();
    const view = new WebContentsView({
      webPreferences: {
        session: localSession, preload: join(__dirname, "panel-preload.cjs"),
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        webSecurity: true, webviewTag: false, devTools: false,
      },
    });
    const contents = view.webContents;
    const url = pathToFileURL(PANEL_FILE).href + "?page=" + page.slice(1);
    const destroy = () => dispose();
    const away = (_event, target, _inPlace, mainFrame) => {
      if (!mainFrame) return;
      const next = URL.canParse(target) ? new URL(target) : null;
      if (next?.origin !== origin || next.pathname !== page) dispose();
    };
    const inPage = (event, target, mainFrame) => away(event, target, true, mainFrame);
    const minimized = () => {
      surface.visible = false;
      view.setVisible(false);
    };
    const syncPosition = () => { void position(surface); };
    const surface = { win, page, view, contents, url, visible: false, destroy, away, inPage, minimized, syncPosition };
    current = surface;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    for (const event of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) {
      contents.on(event, details => details.preventDefault());
    }
    win.once("closed", destroy);
    win.on("minimize", minimized);
    win.on("resize", syncPosition);
    win.on("maximize", syncPosition);
    win.on("unmaximize", syncPosition);
    win.on("restore", syncPosition);
    win.webContents.on("did-start-navigation", away);
    win.webContents.on("did-navigate-in-page", inPage);
    win.contentView.addChildView(view);
    view.setVisible(false);
    surface.timer = setInterval(() => void position(surface), 120);
    void contents.loadURL(url).catch(() => { if (current === surface) dispose(); });
  }

  ipcMain.handle("libreoffice:panel", (event, operation, ...args) => {
    const win = getWindow();
    const page = PAGES.find(candidate => authorized(event, win, origin, candidate));
    if (!page || args.length) throw new Error("Panel de LibreOffice no autorizado.");
    const panelEnabled = isEnabled();
    if (operation === "show" && (page === "/settings" || panelEnabled)) show(win, page);
    else if (operation === "hide" && current?.page === page) dispose();
    else if (!["status", "hide"].includes(operation)) throw new Error("Operación de panel no autorizada.");
    return { enabled: page === "/settings" || panelEnabled };
  });

  ipcMain.handle("libreoffice:preferences", async (event, operation, ...args) => {
    const win = getWindow();
    if (current?.page !== "/settings" || !isLocalSender(event, current, win) || !isPageOf(win, "/settings")) {
      throw new Error("Preferencias de LibreOffice no autorizadas.");
    }
    if (operation === "set" && args.length === 1 && typeof args[0] === "boolean") {
      writeEnabled(app.getPath("userData"), args[0]);
      liveEnabled = args[0];
      onEnabledChange?.(args[0]);
      if (!args[0] && current?.page === "/documents") dispose();
    } else if (operation === "officialDownload" && !args.length) {
      await shell.openExternal(OFFICIAL_DOWNLOAD);
    } else if (operation !== "status" || args.length) {
      throw new Error("Solicitud de preferencias inválida.");
    }
    const stored = readEnabled(app.getPath("userData"));
    return { enabled: stored, applied: stored };
  });

  return page => current?.page === page ? current : null;
}

module.exports = { dockBounds, isLocalSender, readEnabled, registerSurface };
