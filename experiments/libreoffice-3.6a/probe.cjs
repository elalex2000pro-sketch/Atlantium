"use strict";

const { app, BrowserWindow, Menu, dialog } = require("electron");
const { spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, realpathSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { createInterface } = require("node:readline");

const WEB = "http://127.0.0.1:3106";
const API = "http://127.0.0.1:8106";
const OFFICE = WEB + "/office";
const moduleName = process.argv[2] ?? "writer";
const modules = ["writer", "calc", "impress", "draw", "base", "math"];

if (process.platform !== "linux" || !process.env.DISPLAY ||
    !process.env.LO_PROGRAM || !modules.includes(moduleName)) {
  throw new Error("Se requiere Linux/X11, LO_PROGRAM y un módulo válido: " + modules.join(", "));
}
const program = realpathSync(process.env.LO_PROGRAM);
const output = mkdtempSync(join(tmpdir(), "atlantium-lo-evidencia-"));
const profile = mkdtempSync(join(tmpdir(), "atlantium-electron-3.6a-"));
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.commandLine.appendSwitch("ozone-platform", "x11");

let worker;
let closing = false;
let timer;
let lastCommand = "";
let updating = false;

function send(command) {
  if (worker?.stdin.writable) worker.stdin.write(JSON.stringify(command) + "\n");
}

async function updateSlot(win) {
  if (win.isDestroyed() || win.webContents.getURL() !== OFFICE || win.isMinimized()) {
    if (lastCommand) send(["hide"]);
    lastCommand = "";
    return;
  }
  if (updating) return;
  updating = true;
  try {
    const rect = await win.webContents.executeJavaScript(`(() => {
      const area = document.querySelector(".app-shell main");
      if (!area) return null;
      const { left, top, right, bottom } = area.getBoundingClientRect();
      return [
        Math.max(0, left), Math.max(0, top),
        Math.min(innerWidth, right), Math.min(innerHeight, bottom),
        devicePixelRatio,
      ];
    })()`);
    if (win.isDestroyed() || win.webContents.getURL() !== OFFICE || win.isMinimized()) return;
    if (!Array.isArray(rect) || rect.length !== 5 || !rect.every(Number.isFinite)) return;
    const [left, top, right, bottom, scale] = rect;
    const [width, height] = win.getContentSize();
    if (scale < 0.5 || scale > 4 || left < 0 || top < 0 ||
        right > width + 1 || bottom > height + 1) return;
    const bounds = [left, top, right - left, bottom - top].map(value => Math.round(value * scale));
    if (bounds[2] < 100 || bounds[3] < 100) return;
    const command = JSON.stringify(bounds);
    if (!worker) launchOffice(win);
    if (lastCommand !== command) send(["view", ...bounds]);
    lastCommand = command;
  } finally {
    updating = false;
  }
}

function launchOffice(win) {
  const parent = win.getNativeWindowHandle().readUInt32LE();
  worker = spawn(join(program, "python"), [
    join(__dirname, "probe.py"), program, output, moduleName, String(parent),
  ], { stdio: ["pipe", "pipe", "inherit"] });
  worker.stdin.on("error", () => {});
  worker.on("error", error => console.error(error.message));
  worker.on("close", code => {
    clearInterval(timer);
    worker = undefined;
    if (closing && !win.isDestroyed()) win.close();
    if (code !== 0) console.error("La prueba de LibreOffice terminó con código " + code);
  });
  const lines = createInterface({ input: worker.stdout });
  lines.on("line", async line => {
    console.log(line);
    if (!closing || win.isDestroyed()) return;
    if (line === "Cierre bloqueado") {
      closing = false;
      await dialog.showMessageBox(win, {
        type: "warning", message: "LibreOffice sigue abierto.",
        detail: "Resuelve el diálogo pendiente o cierra los demás documentos de prueba.",
      });
    }
    if (line !== "Cambios pendientes") return;
    const { response } = await dialog.showMessageBox(win, {
      type: "warning", message: "El documento de prueba tiene cambios.",
      buttons: ["Volver", "Guardar y cerrar", "Descartar y cerrar"],
      defaultId: 0, cancelId: 0,
    });
    if (response === 0) closing = false;
    else send([response === 1 ? "save-close" : "discard"]);
  });
}

async function request(path, headers, body) {
  const result = await fetch(API + path, {
    redirect: "error", signal: AbortSignal.timeout(6000),
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...headers },
    body: body && JSON.stringify(body),
  });
  if (!result.ok) throw new Error("La API de pruebas respondió HTTP " + result.status);
  return result.json();
}

async function start() {
  if ((await request("/health")).environment !== "isolated-chat-test") {
    throw new Error("Se requiere la API local aislada de Atlantium en el puerto 8106.");
  }
  const id = randomUUID();
  const { access_token: token } = await request("/api/v1/auth/register", {}, {
    email: "libreoffice-" + id + "@example.com", password: "Test-" + id,
    full_name: "Estudiante de prueba",
  });
  const user = await request("/api/v1/auth/me", { Authorization: "Bearer " + token });

  Menu.setApplicationMenu(null);
  const win = new BrowserWindow({
    width: 1500, height: 900, show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const allowed = new Set([WEB, API, API.replace("http:", "ws:")]);
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  win.webContents.session.webRequest.onBeforeRequest(({ url }, callback) => {
    callback({ cancel: !allowed.has(new URL(url).origin) });
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-frame-navigate", event => {
    if (new URL(event.url).origin !== WEB) event.preventDefault();
  });
  win.webContents.on("will-redirect", event => {
    if (new URL(event.url).origin !== WEB) event.preventDefault();
  });
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key !== "F11") return;
    event.preventDefault();
    win.setFullScreen(!win.isFullScreen());
  });
  const update = () => updateSlot(win).catch(error => console.error(error.message));
  win.webContents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
    if (isMainFrame) void update();
  });
  win.on("close", event => {
    if (!worker) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    send(["close"]);
  });

  await win.loadURL(WEB + "/login");
  if (new URL(win.webContents.getURL()).origin !== WEB) throw new Error("Origen inesperado.");
  await win.webContents.executeJavaScript(`(() => {
    localStorage.setItem("autopilot_token", ${JSON.stringify(token)});
    localStorage.setItem("autopilot_user", ${JSON.stringify(JSON.stringify(user))});
    localStorage.setItem("hasCompletedOnboarding_v1", "true");
    localStorage.setItem(${JSON.stringify("atlantium:cookie-welcome:" + user.id)}, "1");
  })()`);
  await win.loadURL(OFFICE);
  win.show();
  console.log("Evidencias en " + output);
  timer = setInterval(update, 200);
}

app.whenReady().then(start).catch(error => {
  console.error(error.message);
  app.exit(1);
});
app.on("window-all-closed", () => app.quit());
app.on("quit", () => rmSync(profile, { recursive: true, force: true }));
