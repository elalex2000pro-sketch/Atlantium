"use strict";

const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { createInterface } = require("node:readline");
const { existsSync, readdirSync, realpathSync } = require("node:fs");
const fs = require("node:fs/promises");
const { basename, dirname, extname, join, isAbsolute, resolve, relative } = require("node:path");
const {
  formats, odf, extension, draftId, localPath, revision, unchanged, importCopy, publish, recovery,
} = require("./documents.cjs");
const { createInstaller, registeredVersion } = require("./installer.cjs");

const run = promisify(execFile);
const MODULES = new Set(["writer", "calc", "impress", "draw", "base", "math"]);
const CHANNEL = "libreoffice:experiment";
const INSTALL_CHANNEL = "libreoffice:installation";

function isLocalExperiment(url, enabled, platform = process.platform) {
  const { protocol, hostname } = new URL(url);
  return enabled === "1" && platform === "win32" && protocol === "http:" && hostname === "127.0.0.1";
}

function isPage(url, origin, page) {
  if (!URL.canParse(url)) return false;
  const { origin: source, pathname } = new URL(url);
  return source === origin && pathname === page;
}

const isDocuments = (url, origin) => isPage(url, origin, "/documents");

function authorized(event, win, origin, page = "/documents") {
  return !!win && !win.isDestroyed() && event.sender === win.webContents &&
    !!event.senderFrame && event.senderFrame === win.webContents.mainFrame &&
    isPage(event.senderFrame.url, origin, page);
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

async function locate(bridge, selected) {
  const registry = await registryPrograms();
  const candidates = new Set([...(selected ? [selected] : []), ...registry,
    ...[process.env.ProgramW6432, process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]
      .filter(Boolean).map(root => join(root, "LibreOffice", "program"))]);
  for (const candidate of candidates) {
    const install = await verifyInstallation(candidate, bridge);
    if (install) return { install };
  }
  const registered = await registeredVersion();
  return { incompatible: registry.length > 0 || Boolean(registered) ||
    [...candidates].some(candidate => existsSync(join(candidate, "soffice.exe"))),
  version: registered === "unknown" ? undefined : registered ?? undefined };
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

function registerNativeOffice({
  ipcMain, dialog, getWindow, origin, bridge, recoveryPath, getSurface, isLocalSender, editorEnabled = true,
}) {
  const drafts = recovery(recoveryPath);
  let install = null;
  let selectedProgram;
  let incompatibleVersion;
  let detecting = false;
  let detection = "idle";
  let active = null;
  let selecting = false;
  let error;
  let detectionError;
  let incompatiblePath;
  const canAccess = (event, win, page) => {
    if (!getSurface) return authorized(event, win, origin, page);
    return isLocalSender(event, getSurface(page), win) && isPage(win.webContents.getURL(), origin, page);
  };
  async function scan() {
    try {
      const result = await locate(bridge, selectedProgram);
      install = result.install ?? null;
      incompatibleVersion = result.version;
      detection = install ? "available" : result.incompatible || incompatiblePath ? "incompatible" : "missing";
      detectionError = undefined;
      return detection;
    } catch {
      install = null;
      detection = "incompatible";
      detectionError = "No se pudo comprobar el registro de Windows. Vuelve a detectar antes de instalar.";
      return detection;
    }
  }

  const installer = createInstaller({
    scan,
    confirm: async version => {
      const win = getWindow();
      if (!win || win.isDestroyed()) return false;
      const { response } = await dialog.showMessageBox(win, {
        type: "warning", title: "Instalar LibreOffice",
        message: "¿Abrir el instalador oficial de LibreOffice " + version + "?",
        detail: "Windows mostrará el asistente de instalación y puede solicitar permisos de administrador.",
        buttons: ["Cancelar", "Abrir instalador"], cancelId: 0, defaultId: 0,
      });
      return response === 1;
    },
  });
  const installerBusy = () => ["checking", "downloading", "verifying", "confirming", "installing"].includes(installer.state().phase);
  const installationState = () => ({
    detection, version: install?.version ?? incompatibleVersion, busy: detecting || selecting,
    supported: installer.supported, documentOpen: Boolean(active),
    progress: installer.state(), error: detectionError,
  });
  async function detect(win, choose, canContinue) {
    if (detecting || selecting || active || installerBusy()) return;
    detecting = true;
    const previous = detection;
    detection = "checking";
    detectionError = undefined;
    try {
      if (!choose) { await scan(); return; }
      const picked = await dialog.showOpenDialog(win, {
        title: "Selecciona la carpeta de LibreOffice", properties: ["openDirectory"],
      });
      const [folder] = picked.filePaths;
      if (picked.canceled || !folder || !canContinue()) { detection = previous; return; }
      const program = resolve(folder, "program");
      const result = await verifyInstallation(folder, bridge) || await verifyInstallation(program, bridge);
      if (!canContinue()) { detection = previous; return; }
      if (result) {
        selectedProgram = result.program;
        incompatiblePath = undefined;
        install = result;
        detection = "available";
      } else {
        incompatiblePath ||= [folder, program].find(path => existsSync(join(path, "soffice.exe")));
        detection = previous === "idle" ? "missing" : previous;
        detectionError = "La carpeta seleccionada no contiene una instalación compatible.";
        if (!install && incompatiblePath) detection = "incompatible";
      }
    } finally { detecting = false; }
  }

  ipcMain.handle(INSTALL_CHANNEL, async (event, operation, ...args) => {
    const win = getWindow();
    const canContinue = () => getWindow() === win && canAccess(event, win, "/settings");
    if (!canContinue()) throw new Error("Origen no autorizado");
    if (args.length) throw new Error("Solicitud de instalación inválida");
    if (operation === "detect" || operation === "choose") await detect(win, operation === "choose", canContinue);
    else if (operation === "install") {
      if (!detecting && !selecting && !active && detection === "missing") {
        void installer.start(canContinue);
      }
    } else if (operation === "cancel") installer.cancel();
    else if (operation !== "status") throw new Error("Operación de instalación desconocida");
    return installationState();
  });
  const state = async () => ({
    enabled: true, detection: detection === "incompatible" && !getSurface ? "missing" : detection, version: install?.version,
    module: active?.module, ready: active?.ready ?? false, error,
    name: active ? (active.meta.source ? basename(active.meta.source) : "Sin título") : undefined,
    dirty: active?.dirty ?? false,
    drafts: active ? [] : await drafts.list(),
  });
  const visible = session => !session.win.isDestroyed() && !session.win.isMinimized() &&
    isDocuments(session.win.webContents.getURL(), origin) && (!getSurface || getSurface("/documents")?.visible);
  const isCurrent = session => active === session && getWindow() === session.win &&
    !session.win.isDestroyed();
  function send(session, message) {
    if (session.child.stdin.writable) session.child.stdin.write(JSON.stringify(message) + "\n");
  }
  function hide(session) {
    if (session.last) send(session, ["hide"]);
    session.last = "";
  }
  async function update(session) {
    if (session.closing || session.saving || session.updating) return;
    if (!visible(session)) { hide(session); return; }
    session.updating = true;
    try {
      const surface = getSurface?.("/documents");
      const source = surface?.contents ?? session.win.webContents;
      const rect = await source.mainFrame.executeJavaScript(READ_SLOT);
      if (active !== session || session.closing || session.saving) return;
      if (!visible(session)) { hide(session); return; }
      if (getSurface && getSurface("/documents") !== surface) return;
      const area = surface?.bounds;
      const bounds = rectangle(rect, area ? [area.width, area.height] : session.win.getContentSize());
      if (!bounds) { hide(session); return; }
      if (area) {
        bounds[0] += Math.round(area.x * rect[4]);
        bounds[1] += Math.round(area.y * rect[4]);
      }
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
    if (session.closing || session.saving) return;
    session.closing = true;
    session.closeWindow = closeWindow;
    if (!session.started) session.child.stdin.end();
    else send(session, ["close"]);
  }

  async function save(session, saveAs, confirmedWindowClose = false) {
    const { win, output, meta } = session;
    const canSave = () => isCurrent(session) && !session.exited && session.child.stdin.writable &&
      (confirmedWindowClose ? session.closing && session.closeWindow : visible(session));
    if (!session.ready || session.saving) return false;
    session.saving = true;
    let finish;
    session.saveDone = new Promise(resolve => { finish = resolve; });
    error = undefined;
    hide(session);
    let exportRequested = false;
    let committed = false;
    try {
      if (!canSave()) throw new Error("La sesión de LibreOffice ya no permite guardar el documento.");
      const offered = Object.keys(formats).filter(ext => formats[ext] === meta.module);
      const sourceChanged = meta.source && !unchanged(await revision(meta.source), meta.baseline);
      if (!canSave()) throw new Error("La sesión de LibreOffice ya no permite guardar el documento.");
      const selected = await dialog.showSaveDialog(win, {
        title: sourceChanged ? "El original cambió. Guarda una copia nueva" :
          saveAs || meta.source ? "Guardar una copia de LibreOffice" : "Guardar documento de LibreOffice",
        defaultPath: meta.source ? join(dirname(meta.source), basename(meta.source, extname(meta.source)) + " (copia)." + meta.ext)
          : "Sin título." + meta.ext,
        filters: [{ name: "Formatos compatibles", extensions: offered }],
      });
      if (selected.canceled || !selected.filePath) return false;
      let destination = selected.filePath;
      if (!extension(destination)) destination += "." + meta.ext;
      destination = await localPath(destination);
      const ext = extension(destination);
      if (!offered.includes(ext)) throw new Error("La extensión no corresponde al módulo abierto.");
      if (await revision(destination)) {
        throw new Error("Ese archivo ya existe. Elige un nombre nuevo para conservarlo.");
      }
      if (ext !== odf[meta.module] || ext !== meta.ext) {
        const { response } = await dialog.showMessageBox(win, {
          type: "warning", message: "¿Guardar en el formato seleccionado?",
          detail: basename(destination) + "\nLa conversión puede cambiar el formato, el diseño o algunas funciones del documento.",
          buttons: ["Cancelar", "Guardar"], defaultId: 0, cancelId: 0,
        });
        if (response !== 1) return false;
      }
      if (!canSave()) throw new Error("La sesión de LibreOffice ya no permite guardar el documento.");
      exportRequested = true;
      const request = ++session.exportSequence;
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("LibreOffice no respondió al guardado. Comprueba el borrador.")), 30000);
        session.exported = (ok, reply = request) => {
          if (reply !== request) return;
          clearTimeout(timeout);
          if (ok) resolve();
          else reject(new Error("LibreOffice no pudo exportar el documento."));
        };
        send(session, ["export", ext, request]);
      });
      if (!canSave()) throw new Error("La sesión de LibreOffice ya no permite guardar el documento.");
      await publish(join(output, "export." + ext), destination);
      const next = { ...meta, source: destination, ext, baseline: await revision(destination) };
      await drafts.record(output, next);
      session.meta = next;
      committed = true;
      send(session, ["saved"]);
      return true;
    } catch (problem) {
      error = problem.code ? "No se pudo guardar el archivo. Comprueba los permisos y conserva el borrador." : problem.message;
      return false;
    } finally {
      if (exportRequested && !committed) send(session, ["save-failed"]);
      session.exported = null;
      session.saving = false;
      finish();
    }
  }

  function launch(win, output, meta, mode) {
    const { module } = meta;
    const handle = win.getNativeWindowHandle();
    const hwnd = handle.length === 8 ? handle.readBigUInt64LE() : handle.readUInt32LE();
    const child = spawn(install.python, ["-s", bridge, install.program, output, module, String(hwnd), mode, meta.ext], {
      cwd: install.program, env: install.env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    });
    const session = { win, child, module, output, meta, ready: false, last: "", closing: false, exportSequence: 0 };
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
      if (line === "Documento listo") session.ready = true;
      if (line === "Modificado") session.dirty = true;
      if (line === "Sin cambios") session.dirty = false;
      if (line === "Borrador no guardado") error = "No se pudo actualizar la copia de recuperación.";
      const exported = /^(Exportado|Error de exportación) (\d+)$/.exec(line);
      if (exported) session.exported?.(exported[1] === "Exportado", Number(exported[2]));
      if (active !== session || !session.closing || win.isDestroyed()) return;
      if (line === "Cierre bloqueado") {
        session.closing = false;
        session.closeWindow = false;
        error = "LibreOffice sigue abierto. Cierra los diálogos o documentos adicionales.";
      }
      if (line !== "Cambios pendientes" || session.closeDecisionPending) return;
      session.closeDecisionPending = true;
      try {
        const { response } = await dialog.showMessageBox(win, {
          type: "warning", message: "El documento tiene cambios pendientes.",
          buttons: ["Volver", "Guardar y cerrar", "Descartar y cerrar"], defaultId: 0, cancelId: 0,
        });
        if (!isCurrent(session) || session.exited || !session.closing) return;
        if (response === 2 || (response === 1 && await save(session, false, session.closeWindow))) {
          if (!isCurrent(session) || session.exited) return;
          session.closeDecisionPending = false;
          send(session, [response === 2 ? "discard" : "close"]);
          return;
        }
        if (response === 1 && error && isCurrent(session) && session.closeWindow) {
          await dialog.showMessageBox(win, {
            type: "error", message: "No se pudo guardar el documento.", detail: error,
          });
        }
      } catch (problem) {
        console.warn("[LibreOffice] Diálogo de cierre:", problem.message);
      } finally {
        if (session.closeDecisionPending) {
          session.closeDecisionPending = false;
          session.closing = false;
          session.closeWindow = false;
        }
      }
    });
    child.once("close", async code => {
      session.exited = true;
      const closeWindow = session.closeWindow && !session.closeDecisionPending && code === 0;
      clearInterval(timer);
      clearTimeout(timeout);
      win.removeListener("close", beforeClose);
      win.removeListener("closed", closed);
      win.removeListener("minimize", minimized);
      if (!win.isDestroyed()) {
        win.webContents.removeListener("did-start-navigation", away);
        win.webContents.removeListener("did-navigate-in-page", inPage);
      }
      session.exported?.(false);
      await session.saveDone;
      if (code !== 0) error ||= "LibreOffice se cerró con un error. Comprueba los borradores.";
      try {
        const hasDraft = await fs.access(join(output, "draft." + odf[module])).then(() => true, problem => {
          if (problem.code === "ENOENT") return false;
          throw problem;
        });
        if (hasDraft) await drafts.record(output, session.meta, 0);
        else await fs.rm(output, { recursive: true, force: true, maxRetries: 5 });
      } catch {
        error ||= "No se pudo completar la limpieza de la sesión local.";
      }
      if (active === session) active = null;
      if (closeWindow && getWindow() === win && !win.isDestroyed()) win.close();
    });
    tick();
  }

  ipcMain.handle(CHANNEL, async (event, operation, ...args) => {
    const win = getWindow();
    const canContinue = () => getWindow() === win && canAccess(event, win, "/documents");
    if (!editorEnabled || !canContinue()) throw new Error("Origen no autorizado");
    const valid = operation === "create" ? args.length === 1 && MODULES.has(args[0]) :
      ["recover", "discardDraft"].includes(operation) ? args.length === 1 &&
        typeof args[0] === "string" && draftId.test(args[0]) : args.length === 0;
    if (!valid) {
      throw new Error("Solicitud de LibreOffice inválida");
    }
    switch (operation) {
      case "status": break;
      case "detect":
      case "choose":
        error = undefined;
        await detect(win, operation === "choose", canContinue);
        error = detectionError;
        break;
      case "create":
      case "open":
      case "recover":
      case "discardDraft": {
        if (detecting || selecting || active || (!install && operation !== "discardDraft")) {
          throw new Error("LibreOffice no está listo para abrir otro módulo");
        }
        selecting = true;
        error = undefined;
        let output;
        let draft;
        try {
          let meta;
          let picked;
          if (operation === "open") {
            const result = await dialog.showOpenDialog(win, {
              title: "Abrir documento local", properties: ["openFile"],
              filters: [{ name: "Documentos de LibreOffice", extensions: Object.keys(formats) }],
            });
            if (result.canceled) break;
            [picked] = result.filePaths;
          } else if (operation === "create") {
            meta = { module: args[0], ext: odf[args[0]] };
          } else {
            draft = await drafts.load(args[0]);
            if (!draft) throw new Error("El borrador ya no está disponible.");
            meta = draft.meta;
            if (operation === "discardDraft") {
              const { response } = await dialog.showMessageBox(win, {
                type: "warning", message: "¿Descartar este borrador de recuperación?",
                buttons: ["Cancelar", "Descartar"], defaultId: 0, cancelId: 0,
              });
              if (response === 1 && canContinue()) {
                const owned = await drafts.create(draft);
                await fs.rm(owned, { recursive: true, force: true, maxRetries: 5 });
              }
              break;
            }
          }
          if (!canContinue()) break;
          if (picked) {
            output = await drafts.create();
            meta = await importCopy(picked, output);
          }
          if (meta.module === "base" && parseInt(install.version, 10) < 26) {
            throw new Error("Para usar Base, selecciona LibreOffice 26 o posterior.");
          }
          if (!canContinue()) break;
          output ||= await drafts.create(draft);
          await drafts.record(output, meta);
          if (!canContinue()) {
            if (draft) await drafts.record(output, meta, 0);
            break;
          }
          launch(win, output, meta, operation);
          output = undefined;
        } catch (problem) {
          if (problem.code) console.warn("[LibreOffice] Preparación de documento:", problem.code);
          error = problem.code ? "No se pudo preparar el documento local." : problem.message;
        } finally {
          if (output && !draft) await fs.rm(output, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
          selecting = false;
        }
        break;
      }
      case "save":
      case "saveAs":
        if (active?.win === win && !active.closing) await save(active, operation === "saveAs");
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
