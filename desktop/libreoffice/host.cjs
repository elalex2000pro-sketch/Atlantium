"use strict";

const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { createInterface } = require("node:readline");
const { existsSync, mkdtempSync, readdirSync, realpathSync } = require("node:fs");
const { join, isAbsolute, resolve, relative } = require("node:path");
const { tmpdir } = require("node:os");

const run = promisify(execFile);
const MODULES = new Set(["writer", "calc", "impress", "draw", "base", "math"]);
const CHANNEL = "libreoffice:experiment";

function isLocalExperiment(url, enabled, platform = process.platform) {
  const { protocol, hostname } = new URL(url);
  return enabled === "1" && platform === "win32" && protocol === "http:" && hostname === "127.0.0.1";
}

function isDocuments(url, origin) {
  if (!URL.canParse(url)) return false;
  const { origin: source, pathname } = new URL(url);
  return source === origin && pathname === "/documents";
}

function authorized(event, win, origin) {
  return !!win && !win.isDestroyed() && event.sender === win.webContents &&
    !!event.senderFrame && event.senderFrame === win.webContents.mainFrame &&
    isDocuments(event.senderFrame.url, origin);
}

function systemExecutable(...segments) {
  return join(process.env.SystemRoot, "System32", ...segments);
}

async function registryPrograms() {
  const queries = ["HKCU", "HKLM"].flatMap(root => ["/reg:64", "/reg:32"].map(view =>
    run(systemExecutable("reg.exe"), ["query", root + "\\Software\\LibreOffice\\UNO\\InstallPath",
      "/ve", view], { windowsHide: true, timeout: 3000 })));
  const results = await Promise.allSettled(queries);
  return results.flatMap(result => result.status === "fulfilled" ?
    [result.value.stdout.match(/\bREG_SZ[ \t]+([^\r\n]+)/)?.[1].trim()].filter(Boolean) : []);
}

async function verifyInstallation(directory, bridge) {
  if (!directory || !isAbsolute(directory) || directory.startsWith("\\\\")) return null;
  try {
    const program = realpathSync(directory);
    if (program.startsWith("\\\\") || !existsSync(join(program, "uno.py")) ||
        !existsSync(join(program, "fundamental.ini"))) return null;
    const cores = readdirSync(program).filter(name => /^python-core-\d+(?:\.\d+)+$/.test(name))
      .map(name => join(program, name)).filter(core => existsSync(join(core, "bin", "python.exe")));
    if (cores.length !== 1) return null;
    const [core] = cores;
    const python = realpathSync(join(core, "bin", "python.exe"));
    const binaries = [python, ...["soffice.exe", "soffice.bin", "pyuno.pyd"].map(name => join(program, name))];
    for (const binary of binaries) {
      const within = relative(program, realpathSync(binary));
      if (!within || within.startsWith("..") || isAbsolute(within)) return null;
    }
    const { stdout } = await run(systemExecutable("WindowsPowerShell", "v1.0", "powershell.exe"), [
      "-NoProfile", "-NonInteractive", "-Command", `
        $ErrorActionPreference = 'Stop'
        $files = ConvertFrom-Json $env:ATLANTIUM_LO_VERIFY
        foreach ($file in $files) {
          $signature = Get-AuthenticodeSignature -LiteralPath $file
          if ($signature.Status -ne 'Valid' -or
              $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'The Document Foundation') {
            exit 1
          }
        }
        (Get-Item -LiteralPath $files[1]).VersionInfo.ProductVersion
      `,
    ], { env: { ...process.env, ATLANTIUM_LO_VERIFY: JSON.stringify(binaries) }, timeout: 12000, windowsHide: true });
    const version = stdout.trim();
    if (!/^\d+\.\d+\.\d+(?:\.\d+)?$/.test(version) || parseInt(version, 10) < 24) return null;
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      !/^(?:PYTHON|UNO_|URE_|SAL_)/i.test(name) && name.toUpperCase() !== "PATH"));
    // Mantiene la búsqueda de DLL del intérprete dentro de LibreOffice y Windows.
    Object.assign(env, {
      Path: program + ";" + systemExecutable(),
      PYTHONHOME: core, PYTHONPATH: program, PYTHONIOENCODING: "utf-8",
      UNO_PATH: program, URE_BOOTSTRAP: "vnd.sun.star.pathname:" + join(program, "fundamental.ini"),
    });
    await run(python, ["-s", bridge, program, "--detect"], { env, windowsHide: true, timeout: 10000 });
    return { program, python, env, version };
  } catch {
    return null;
  }
}

async function locate(bridge) {
  const registry = await registryPrograms();
  const candidates = new Set([...registry,
    ...[process.env.ProgramW6432, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
      .filter(Boolean).map(root => join(root, "LibreOffice", "program"))]);
  for (const candidate of candidates) {
    const install = await verifyInstallation(candidate, bridge);
    if (install) return install;
  }
  return null;
}

// La geometría se obtiene en el proceso principal. El renderer no envía coordenadas.
const READ_SLOT = `(() => {
  const slot = document.querySelector("[data-libreoffice-experiment-slot]");
  if (!slot || document.querySelector('[aria-modal="true"]')) return null;
  const {left, top, right, bottom} = slot.getBoundingClientRect();
  if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight + 1 ||
      getComputedStyle(slot).visibility !== "visible") return null;
  return [left, top, right, bottom, devicePixelRatio];
})()`;

function rectangle(rect, size) {
  if (!Array.isArray(rect) || rect.length !== 5 || !rect.every(Number.isFinite)) return null;
  const [left, top, right, bottom, scale] = rect;
  if (left < 0 || top < 0 || right > size[0] + 1 || bottom > size[1] + 1 || scale < 0.5 || scale > 4) return null;
  const [x, y, endX, endY] = [left, top, right, bottom].map(value => Math.round(value * scale));
  return endX - x >= 100 && endY - y >= 100 && endX <= 32768 && endY <= 32768 ?
    [x, y, endX - x, endY - y] : null;
}

function registerNativeOffice({ ipcMain, dialog, getWindow, origin, bridge }) {
  let install = null;
  let detecting = false;
  let detection = "idle";
  let active = null;
  let error;
  const state = () => ({
    enabled: true, detection, version: install?.version,
    module: active?.module, ready: active?.ready ?? false, error,
  });
  const visible = session => !session.win.isDestroyed() && !session.win.isMinimized() &&
    isDocuments(session.win.webContents.getURL(), origin);
  function send(session, message) {
    if (session.child.stdin.writable) session.child.stdin.write(JSON.stringify(message) + "\n");
  }
  function hide(session) {
    if (session.last) send(session, ["hide"]);
    session.last = "";
  }
  async function update(session) {
    if (session.closing || session.updating) return;
    if (!visible(session)) { hide(session); return; }
    session.updating = true;
    try {
      const rect = await session.win.webContents.mainFrame.executeJavaScript(READ_SLOT);
      if (active !== session || session.closing) return;
      if (!visible(session)) { hide(session); return; }
      const bounds = rectangle(rect, session.win.getContentSize());
      if (!bounds) { hide(session); return; }
      const key = bounds.join(",");
      if (session.last !== key) {
        send(session, ["view", ...bounds]);
        session.started = true;
        session.last = key;
      }
    } finally {
      session.updating = false;
    }
  }

  function close(session, closeWindow) {
    if (session.closing) return;
    session.closing = true;
    session.closeWindow = closeWindow;
    if (!session.started) session.child.stdin.end();
    else send(session, ["close"]);
  }

  function launch(win, module) {
    const handle = win.getNativeWindowHandle();
    const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
    const output = mkdtempSync(join(tmpdir(), "atlantium-lo-sintetico-"));
    const child = spawn(install.python, ["-s", bridge, install.program, output, module, String(hwnd)], {
      cwd: output, env: install.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    const session = { win, child, module, ready: false, last: "", closing: false };
    active = session;
    error = undefined;
    const tick = () => void update(session).catch(() => hide(session));
    const timer = setInterval(tick, 120);
    const timeout = setTimeout(() => {
      if (session.ready || session.closing) return;
      error = "LibreOffice no inició a tiempo. Comprueba que el área del editor esté visible.";
      session.closing = true;
      child.stdin.end();
    }, 35000);
    const beforeClose = event => {
      event.preventDefault();
      close(session, true);
    };
    const away = (_event, url, _inPlace, mainFrame) => {
      if (mainFrame && !isDocuments(url, origin)) hide(session);
    };
    const inPage = (event, url, mainFrame) => away(event, url, true, mainFrame);
    const minimized = () => hide(session);
    const closed = () => child.stdin.end();
    win.on("close", beforeClose);
    win.on("closed", closed);
    win.on("minimize", minimized);
    win.webContents.on("did-start-navigation", away);
    win.webContents.on("did-navigate-in-page", inPage);
    child.stdin.on("error", () => {});
    child.stderr.on("data", data => console.warn("[LibreOffice]", data.toString().trim()));
    child.on("error", problem => console.warn("[LibreOffice]", problem.message));
    const lines = createInterface({ input: child.stdout });
    lines.on("line", async line => {
      console.log("[LibreOffice]", line);
      if (line.startsWith(module + " guardado y reabierto")) session.ready = true;
      if (active !== session || !session.closing || win.isDestroyed()) return;
      if (line === "Cierre bloqueado") {
        session.closing = false;
        session.closeWindow = false;
        error = "LibreOffice sigue abierto. Cierra los diálogos o documentos adicionales.";
      }
      if (line !== "Cambios pendientes") return;
      try {
        const { response } = await dialog.showMessageBox(win, {
          type: "warning", message: "El documento sintético tiene cambios.",
          buttons: ["Volver", "Guardar y cerrar", "Descartar y cerrar"], defaultId: 0, cancelId: 0,
        });
        if (active !== session) return;
        if (response === 0) { session.closing = false; session.closeWindow = false; }
        else send(session, [response === 1 ? "save-close" : "discard"]);
      } catch {
        session.closing = false;
        session.closeWindow = false;
      }
    });
    child.once("close", code => {
      clearInterval(timer);
      clearTimeout(timeout);
      win.removeListener("close", beforeClose);
      win.removeListener("closed", closed);
      win.removeListener("minimize", minimized);
      if (!win.isDestroyed()) {
        win.webContents.removeListener("did-start-navigation", away);
        win.webContents.removeListener("did-navigate-in-page", inPage);
      }
      if (active === session) active = null;
      if (code !== 0) error = "LibreOffice se cerró con un error.";
      if (session.closeWindow && !win.isDestroyed()) win.close();
    });
    tick();
  }

  ipcMain.handle(CHANNEL, async (event, operation, ...args) => {
    const win = getWindow();
    if (!authorized(event, win, origin)) throw new Error("Origen no autorizado");
    if (operation === "open" ? args.length !== 1 || !MODULES.has(args[0]) : args.length !== 0) {
      throw new Error("Solicitud de LibreOffice inválida");
    }
    switch (operation) {
      case "status": break;
      case "detect":
      case "choose": {
        if (detecting || active) break;
        detecting = true;
        const previous = detection;
        detection = "checking";
        error = undefined;
        try {
          let result;
          if (operation === "detect") result = await locate(bridge);
          else {
            const picked = await dialog.showOpenDialog(win, {
              title: "Selecciona la carpeta de LibreOffice", properties: ["openDirectory"],
            });
            if (picked.canceled || !authorized(event, getWindow(), origin)) {
              detection = previous;
              break;
            }
            const [folder] = picked.filePaths;
            result = await verifyInstallation(folder, bridge) ||
              await verifyInstallation(resolve(folder, "program"), bridge);
          }
          if (authorized(event, getWindow(), origin)) {
            install = result;
            detection = install ? "available" : "missing";
          } else detection = previous;
        } finally {
          detecting = false;
        }
        break;
      }
      case "open":
        if (!install || detecting || active) throw new Error("LibreOffice no está listo para abrir otro módulo");
        if (args[0] === "base" && parseInt(install.version, 10) < 26) {
          error = "Para probar Base, selecciona una instalación de LibreOffice 26 o posterior.";
          break;
        }
        launch(win, args[0]);
        break;
      case "close":
        if (active?.win === win) close(active, false);
        break;
      default: throw new Error("Operación de LibreOffice desconocida");
    }
    return state();
  });
  return { isActive: win => active?.win === win };
}

module.exports = { authorized, isLocalExperiment, rectangle, registerNativeOffice };
