"use strict";

const { app, BrowserWindow, Menu, dialog } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { existsSync, lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { isAbsolute, join } = require("node:path");
const { createInterface } = require("node:readline");

const WEB = "http://127.0.0.1:3106";
const API = "http://127.0.0.1:8106";
const OFFICE = WEB + "/office";
const moduleName = process.argv[2] ?? "writer";
const modules = ["writer", "calc", "impress", "draw", "base", "math"];
const windows = process.platform === "win32";
const detectOnly = moduleName === "--detect";
const probeScript = join(__dirname, "probe.py");

function registryPrograms() {
  const reg = join(process.env.SystemRoot, "System32", "reg.exe");
  const programs = [];
  for (const root of ["HKCU", "HKLM"]) {
    for (const view of ["/reg:64", "/reg:32"]) {
      try {
        const output = execFileSync(reg, ["query", root + "\\Software\\LibreOffice\\UNO\\InstallPath",
          "/ve", view], { encoding: "utf8", windowsHide: true, timeout: 3000, stdio: ["ignore", "pipe", "ignore"] });
        const entry = output.match(/\bREG_SZ[ \t]+([^\r\n]+)/);
        if (entry) programs.push(entry[1].trim());
      } catch {
        // Una vista del registro puede faltar o no estar disponible.
      }
    }
  }
  return programs;
}

function detectOffice() {
  const override = process.env.LO_PROGRAM;
  const candidates = override ? [override] : [
    ...registryPrograms(),
    ...[process.env.ProgramW6432, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
      .filter(Boolean).map(root => join(root, "LibreOffice", "program")),
  ];
  const directory = candidates.find(path => isAbsolute(path) && existsSync(join(path, "soffice.exe")));
  if (!directory) {
    throw new Error(override ? "LO_PROGRAM debe señalar al directorio absoluto program de LibreOffice."
      : "No se detectó LibreOffice para Windows. Se requiere autorización antes de instalarlo.");
  }
  const program = realpathSync(directory);
  // El lanzador python.exe de LibreOffice no transfiere los pipes redirigidos.
  const cores = readdirSync(program).filter(name => /^python-core-\d+(?:\.\d+)+$/.test(name))
    .map(name => join(program, name)).filter(path => existsSync(join(path, "bin", "python.exe")));
  if (cores.length !== 1 || !existsSync(join(program, "uno.py")) || !existsSync(join(program, "fundamental.ini"))) {
    throw new Error("LibreOffice está instalado, pero no se identificó un único Python con UNO en " + program);
  }
  const [core] = cores;
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !/^(?:PYTHON|UNO_|URE_|SAL_)/i.test(name) && name.toUpperCase() !== "PATH"));
  Object.assign(env, {
    Path: program + ";" + (process.env.Path ?? ""),
    PYTHONHOME: core,
    PYTHONPATH: program,
    PYTHONIOENCODING: "utf-8",
    UNO_PATH: program,
    URE_BOOTSTRAP: "vnd.sun.star.pathname:" + join(program, "fundamental.ini"),
  });
  const python = join(core, "bin", "python.exe");
  execFileSync(python, ["-s", probeScript, program, "--detect"], {
    env, timeout: 10000, windowsHide: true, stdio: ["ignore", "ignore", "inherit"],
  });
  return { program, python, args: ["-s"], env };
}

let office;
let output;
let profile;
let worker;
let closing = false;
let timer;
let lastCommand = "";
let updating = false;

function startProfileCleanup() {
  const { dev, ino } = lstatSync(profile, { bigint: true });
  // Electron mantiene archivos abiertos durante el evento quit en Windows.
  const cleanup = spawn(process.execPath, ["-e", `
    const { lstatSync, rmSync } = require("node:fs");
    const [directory, dev, ino] = process.argv.slice(1);
    process.stdin.resume();
    process.stdin.once("end", () => {
      try {
        const entry = lstatSync(directory, { bigint: true, throwIfNoEntry: false });
        if (!entry) return;
        if (!entry.isDirectory() || String(entry.dev) !== dev || String(entry.ino) !== ino) {
          throw new Error("el directorio ya no corresponde al perfil temporal de la sonda");
        }
        rmSync(directory, { recursive: true, force: true, maxRetries: 12, retryDelay: 100 });
      } catch (error) {
        console.error("Perfil temporal pendiente de limpiar:", directory, error.message);
        process.exitCode = 1;
      }
    });
  `, profile, String(dev), String(ino)], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    detached: true,
    windowsHide: true,
    stdio: ["pipe", "ignore", "inherit"],
  });
  cleanup.on("error", error => console.error("No se pudo iniciar la limpieza:", profile, error.message));
  cleanup.stdin.on("error", () => {});
  cleanup.stdin.unref();
  cleanup.unref();
}

function send(command) {
  if (worker?.stdin.writable) worker.stdin.write(JSON.stringify(command) + "\n");
}

function hideSlot() {
  if (lastCommand) send(["hide"]);
  lastCommand = "";
}

async function updateSlot(win) {
  if (win.isDestroyed() || win.webContents.getURL() !== OFFICE || win.isMinimized()) {
    hideSlot();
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
    if (win.isDestroyed() || win.webContents.getURL() !== OFFICE || win.isMinimized() ||
        !Array.isArray(rect) || rect.length !== 5 || !rect.every(Number.isFinite)) {
      hideSlot();
      return;
    }
    const [left, top, right, bottom, scale] = rect;
    const [width, height] = win.getContentSize();
    if (scale < 0.5 || scale > 4 || left < 0 || top < 0 ||
        right > width + 1 || bottom > height + 1) {
      hideSlot();
      return;
    }
    const [x, y, endX, endY] = [left, top, right, bottom].map(value => Math.round(value * scale));
    const bounds = [x, y, endX - x, endY - y];
    if (bounds[2] < 100 || bounds[3] < 100) {
      hideSlot();
      return;
    }
    const command = JSON.stringify(bounds);
    if (!worker) launchOffice(win);
    if (lastCommand !== command) send(["view", ...bounds]);
    lastCommand = command;
  } finally {
    updating = false;
  }
}

function launchOffice(win) {
  const handle = win.getNativeWindowHandle();
  const parent = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
  worker = spawn(office.python, [
    ...office.args, probeScript, office.program, output, moduleName, String(parent),
  ], { env: office.env, windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
  worker.stdin.on("error", () => {});
  worker.on("error", error => console.error(error.message));
  worker.on("close", async code => {
    clearInterval(timer);
    worker = undefined;
    if (code !== 0) {
      const message = "La prueba de LibreOffice falló. Consulta la consola y las evidencias.";
      console.error(message, "Código:", code);
      if (!win.isDestroyed()) await dialog.showMessageBox(win, { type: "error", message });
    }
    if (closing && !win.isDestroyed()) win.close();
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
  if (windows) {
    office = detectOffice();
    console.log("Instalación de LibreOffice con UNO detectada en " + office.program);
    if (detectOnly) {
      app.quit();
      return;
    }
  }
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
  win.on("minimize", hideSlot);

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
  console.log("PID Electron " + process.pid);
  console.log("Evidencias en " + output);
  timer = setInterval(update, 200);
}

function setup() {
  if ((!windows && (process.platform !== "linux" || !process.env.DISPLAY || !process.env.LO_PROGRAM)) ||
      (!modules.includes(moduleName) && !(windows && detectOnly))) {
    throw new Error("Se requiere Windows nativo o Linux/X11 con LO_PROGRAM y un módulo válido: " + modules.join(", "));
  }
  if (!windows) {
    const program = realpathSync(process.env.LO_PROGRAM);
    office = { program, python: join(program, "python"), args: [], env: process.env };
    app.commandLine.appendSwitch("ozone-platform", "x11");
  }
  profile = mkdtempSync(join(realpathSync(tmpdir()), "atlantium-electron-3.6a-"));
  if (windows) startProfileCleanup();
  app.setPath("userData", profile);
  app.setPath("sessionData", profile);
  if (!detectOnly) output = mkdtempSync(join(tmpdir(), "atlantium-lo-evidencia-"));
}

app.on("quit", () => {
  if (!profile || windows) return;
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  } catch (error) {
    console.error("Perfil temporal pendiente de limpiar:", profile, error.message);
  }
});
try {
  setup();
  app.whenReady().then(start).catch(error => {
    console.error(error.message);
    app.exit(1);
  });
} catch (error) {
  console.error(error.message);
  app.exit(1);
}
app.on("window-all-closed", () => app.quit());
