"use strict";

const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { existsSync, readdirSync, realpathSync, watch } = require("node:fs");
const fs = require("node:fs/promises");
const { basename, dirname, join, isAbsolute, resolve, relative } = require("node:path");
const {
  alive, formats, odf, extension, draftId, localPath, revision, recovery,
} = require("./documents.cjs");
const { createInstaller, registeredVersion } = require("./installer.cjs");

const run = promisify(execFile);
const MODULES = new Set(["writer", "calc", "impress", "draw", "base", "math"]);
const CHANNEL = "libreoffice:experiment";
const INSTALL_CHANNEL = "libreoffice:installation";
const NATIVE_FLAGS = ["--norestore", "--nofirststartwizard", "--nologo"];
const MAX_RECENTS = 8;
const LOCK_FILE_RE = /^\.~lock\./;

const samePath = (a, b) => (
  typeof a === "string" && typeof b === "string" &&
  (process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b)
);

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
  return join(process.env.SystemRoot || "C:\\Windows", "System32", ...segments);
}

async function defaultProbeRunningOffice() {
  try {
    if (process.platform === "win32") {
      const tasklist = systemExecutable("tasklist.exe");
      for (const image of ["soffice.bin", "soffice.exe"]) {
        const { stdout } = await run(
          tasklist,
          ["/FI", `IMAGENAME eq ${image}`, "/FO", "CSV", "/NH"],
          { windowsHide: true, timeout: 2500 },
        );
        if (/^"soffice\.(?:bin|exe)"/im.test(stdout)) {
          return { running: true };
        }
      }
      return { running: false };
    }
    const { stdout } = await run("ps", ["-eo", "comm="], { timeout: 2500 });
    return { running: /^(?:soffice(?:\.bin)?|libreoffice)$/im.test(stdout) };
  } catch {
    return { running: null };
  }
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
    const soffice = realpathSync(join(program, "soffice.exe"));
    const binaries = [python, soffice, ...["soffice.bin", "pyuno.pyd"].map(name => join(program, name))];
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
    if (bridge && existsSync(bridge)) {
      await run(python, ["-s", bridge, program, "--detect"], { env, windowsHide: true, timeout: 10000 });
    }
    return { program, soffice, python, env, version };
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

function rectangle(rect, size) {
  if (!Array.isArray(rect) || rect.length !== 5 || !rect.every(Number.isFinite)) return null;
  const [left, top, right, bottom, scale] = rect;
  if (left < 0 || top < 0 || right > size[0] + 1 || bottom > size[1] + 1 || scale < 0.5 || scale > 4) return null;
  const [x, y, endX, endY] = [left, top, right, bottom].map(value => Math.round(value * scale));
  return endX - x >= 100 && endY - y >= 100 && endX <= 32768 && endY <= 32768 ?
    [x, y, endX - x, endY - y] : null;
}

function sofficeExecutable(installation) {
  return installation?.soffice || (installation?.program ? join(installation.program, "soffice.exe") : "");
}

function normalizeRecentEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  if (typeof entry.path !== "string" || !isAbsolute(entry.path)) return null;
  if (typeof entry.name !== "string" || !entry.name) return null;
  if (typeof entry.module !== "string" || !MODULES.has(entry.module)) return null;
  const lastOpenedAt = typeof entry.lastOpenedAt === "string" ? entry.lastOpenedAt : null;
  const lastSavedAt = typeof entry.lastSavedAt === "string" ? entry.lastSavedAt : null;
  return {
    path: entry.path,
    name: entry.name,
    module: entry.module,
    lastOpenedAt,
    lastSavedAt,
  };
}

function createRecentsStore(root) {
  const file = root ? join(root, "recents.json") : null;
  let loaded = false;
  let items = [];

  async function ensureLoaded() {
    if (loaded) return items;
    loaded = true;
    if (!file) return items;
    try {
      if (!samePath(await fs.realpath(root), root)) return items;
      const raw = JSON.parse(await fs.readFile(file, "utf8"));
      if (Array.isArray(raw)) {
        const seen = [];
        for (const candidate of raw) {
          const entry = normalizeRecentEntry(candidate);
          if (entry && !seen.some(existing => samePath(existing.path, entry.path))) {
            seen.push(entry);
          }
          if (seen.length >= MAX_RECENTS) break;
        }
        items = seen;
      }
    } catch {
      items = [];
    }
    return items;
  }

  async function persist() {
    if (!file) return;
    try {
      await fs.mkdir(root, { recursive: true });
      if (!samePath(await fs.realpath(root), root)) return;
      const tmp = file + ".tmp";
      await fs.writeFile(tmp, JSON.stringify(items, null, 2), "utf8");
      await fs.rename(tmp, file);
    } catch (problem) {
      console.warn("[LibreOffice] No se pudieron guardar los recientes:", problem.message);
    }
  }

  async function upsert(entry) {
    await ensureLoaded();
    const normalized = normalizeRecentEntry(entry);
    if (!normalized) return;
    items = [
      normalized,
      ...items.filter(existing => !samePath(existing.path, normalized.path)),
    ].slice(0, MAX_RECENTS);
    await persist();
  }

  async function updateSavedAt(filePath, lastSavedAt) {
    await ensureLoaded();
    let changed = false;
    items = items.map(item => {
      if (!samePath(item.path, filePath)) return item;
      changed = true;
      return { ...item, lastSavedAt };
    });
    if (changed) await persist();
  }

  async function list() {
    await ensureLoaded();
    return items.map(item => ({ ...item }));
  }

  async function find(filePath) {
    await ensureLoaded();
    return items.find(item => samePath(item.path, filePath)) ?? null;
  }

  return { list, upsert, updateSavedAt, find };
}

function registerNativeOffice({
  ipcMain,
  dialog,
  shell,
  getWindow,
  origin,
  bridge,
  recoveryPath,
  getSurface,
  isLocalSender,
  editorEnabled = true,
  locateInstall = locate,
  verifyInstall = verifyInstallation,
  spawnProcess = spawn,
  watchFile = watch,
  fileExists = existsSync,
  watchDebounceMs = 150,
  probeRunningOffice = defaultProbeRunningOffice,
}) {
  const drafts = recovery(recoveryPath);
  const recents = createRecentsStore(recoveryPath);
  const isEditorEnabled = () => (
    typeof editorEnabled === "function" ? Boolean(editorEnabled()) : Boolean(editorEnabled)
  );

  let install = null;
  let selectedProgram;
  let incompatibleVersion;
  let detecting = false;
  let detection = "idle";
  let selecting = false;
  let error;
  let detectionError;
  let incompatiblePath;
  let tracked = null;
  let watcher = null;
  let watchTimer = null;
  let missingRetryTimer = null;
  let trackedWin = null;
  let trackedCloseHandler = null;
  let launchedInSession = false;
  const activeChildren = new Set();

  const canAccess = (event, win, page) => {
    if (!getSurface) return authorized(event, win, origin, page);
    return isLocalSender(event, getSurface(page), win) && isPage(win.webContents.getURL(), origin, page);
  };

  async function ensureInstall() {
    if (!install) return false;
    const exe = sofficeExecutable(install);
    if (exe && fileExists(exe)) return true;
    install = null;
    await scan();
    return Boolean(install);
  }

  async function scan() {
    try {
      const result = await locateInstall(bridge, selectedProgram);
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
    detection,
    version: install?.version ?? incompatibleVersion,
    busy: detecting || selecting,
    supported: installer.supported,
    documentOpen: false,
    progress: installer.state(),
    error: detectionError,
  });

  async function detect(win, choose, canContinue) {
    if (detecting || selecting || installerBusy()) return;
    detecting = true;
    const previous = detection;
    detection = "checking";
    detectionError = undefined;
    try {
      if (!choose) {
        install = null;
        await scan();
        return;
      }
      const picked = await dialog.showOpenDialog(win, {
        title: "Selecciona la carpeta de LibreOffice", properties: ["openDirectory"],
      });
      const [folder] = picked.filePaths;
      if (picked.canceled || !folder || !canContinue()) { detection = previous; return; }
      const program = resolve(folder, "program");
      const result = await verifyInstall(folder, bridge) || await verifyInstall(program, bridge);
      if (!canContinue()) { detection = previous; return; }
      if (result) {
        selectedProgram = result.program;
        incompatiblePath = undefined;
        install = result;
        detection = "available";
      } else {
        incompatiblePath ||= [folder, program].find(path => fileExists(join(path, "soffice.exe")));
        detection = previous === "idle" ? "missing" : previous;
        detectionError = "La carpeta seleccionada no contiene una instalación compatible.";
        if (!install && incompatiblePath) detection = "incompatible";
      }
    } finally { detecting = false; }
  }

  function stopWatching() {
    if (watchTimer) { clearTimeout(watchTimer); watchTimer = null; }
    if (missingRetryTimer) { clearTimeout(missingRetryTimer); missingRetryTimer = null; }
    if (watcher) {
      try { watcher.close(); } catch { /* Ignorar cierre de watcher. */ }
      watcher = null;
    }
    if (trackedWin && trackedCloseHandler && !trackedWin.isDestroyed?.()) {
      trackedWin.removeListener?.("closed", trackedCloseHandler);
    }
    trackedWin = null;
    trackedCloseHandler = null;
  }

  async function inspectTrackedFile(session, isRetry = false) {
    if (tracked !== session) return;
    try {
      const stat = await fs.lstat(session.path, { bigint: true });
      if (tracked !== session) return;
      if (!stat.isFile()) {
        session.exists = false;
        return;
      }
      const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
      const wasMissing = !session.exists;
      session.exists = true;
      if (stamp !== session.stamp) {
        const rev = await revision(session.path).catch(() => null);
        if (tracked !== session) return;
        const hashChanged = !rev || rev.hash !== session.hash;
        session.stamp = rev?.stamp ?? stamp;
        if (rev) session.hash = rev.hash;
        if (hashChanged || wasMissing) {
          const savedAt = new Date(Number(stat.mtimeMs)).toISOString();
          session.lastSavedAt = savedAt;
          await recents.updateSavedAt(session.path, savedAt);
        }
      }
    } catch (problem) {
      if (tracked !== session) return;
      if (problem.code === "ENOENT") {
        // LibreOffice guarda de forma atómica renombrando archivos temporales;
        // reintentar brevemente evita falsos negativos durante el guardado.
        if (!isRetry) {
          if (missingRetryTimer) clearTimeout(missingRetryTimer);
          missingRetryTimer = setTimeout(() => {
            missingRetryTimer = null;
            void inspectTrackedFile(session, true);
          }, Math.max(80, watchDebounceMs));
        } else {
          session.exists = false;
        }
      }
    }
  }

  function startWatching(win, session) {
    stopWatching();
    tracked = session;
    const dir = dirname(session.path);
    const targetName = basename(session.path);
    const scheduleInspect = () => {
      if (tracked !== session) return;
      if (watchTimer) clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        watchTimer = null;
        void inspectTrackedFile(session);
      }, watchDebounceMs);
    };
    try {
      watcher = watchFile(dir, { persistent: false }, (_eventType, filename) => {
        if (typeof filename === "string" && filename.length > 0) {
          if (LOCK_FILE_RE.test(filename)) return;
          if (!samePath(filename, targetName)) return;
        }
        scheduleInspect();
      });
      watcher?.on?.("error", () => {});
    } catch (problem) {
      console.warn("[LibreOffice] No se pudo vigilar el archivo:", problem.message);
    }
    if (win && typeof win.once === "function") {
      trackedWin = win;
      trackedCloseHandler = () => stopWatching();
      win.once("closed", trackedCloseHandler);
    }
  }

  function hasLiveSpawnedChild() {
    for (const entry of activeChildren) {
      if (entry.exited || !alive(entry.pid)) {
        entry.exited = true;
        activeChildren.delete(entry);
      } else {
        return true;
      }
    }
    return false;
  }

  function spawnNative(args) {
    const exe = sofficeExecutable(install);
    launchedInSession = true;
    const child = spawnProcess(exe, [...NATIVE_FLAGS, ...args], {
      cwd: install.program,
      detached: true,
      windowsHide: false,
      stdio: "ignore",
    });
    if (Number.isSafeInteger(child?.pid) && child.pid > 0) {
      const entry = { pid: child.pid, exited: false };
      activeChildren.add(entry);
      child?.on?.("exit", () => {
        entry.exited = true;
        activeChildren.delete(entry);
      });
      child?.on?.("error", () => {
        entry.exited = true;
        activeChildren.delete(entry);
      });
    }
    child?.on?.("error", problem => {
      console.warn("[LibreOffice] Error al abrir LibreOffice:", problem.message);
      error = "No se pudo abrir LibreOffice.";
    });
    child?.unref?.();
    return child;
  }

  async function openNativeFile(win, candidatePath, recordInRecents = true) {
    const filePath = await localPath(candidatePath);
    const ext = extension(filePath);
    if (!Object.hasOwn(formats, ext)) {
      throw new Error("Formato de documento incompatible.");
    }
    const module = formats[ext];
    if (module === "base" && parseInt(install.version, 10) < 26) {
      throw new Error("Para usar Base, selecciona LibreOffice 26 o posterior.");
    }
    const rev = await revision(filePath);
    if (!rev) {
      if (tracked && samePath(tracked.path, filePath)) tracked.exists = false;
      throw new Error("El archivo ya no existe en su ubicación original.");
    }
    const stat = await fs.lstat(filePath);
    const nowIso = new Date().toISOString();
    const savedIso = stat.mtime.toISOString();
    spawnNative([filePath]);
    const session = {
      path: filePath,
      name: basename(filePath),
      module,
      lastOpenedAt: nowIso,
      lastSavedAt: savedIso,
      exists: true,
      stamp: rev.stamp,
      hash: rev.hash,
    };
    startWatching(win, session);
    if (recordInRecents) {
      await recents.upsert({
        path: filePath,
        name: session.name,
        module,
        lastOpenedAt: nowIso,
        lastSavedAt: savedIso,
      });
    }
  }

  async function isAuthorizedFile(filePath) {
    if (tracked && samePath(tracked.path, filePath)) return tracked.path;
    const recent = await recents.find(filePath);
    return recent?.path ?? null;
  }

  ipcMain.handle(INSTALL_CHANNEL, async (event, operation, ...args) => {
    const win = getWindow();
    const canContinue = () => getWindow() === win && canAccess(event, win, "/settings");
    if (!canContinue()) throw new Error("Origen no autorizado");
    if (args.length) throw new Error("Solicitud de instalación inválida");
    if (operation === "detect" || operation === "choose") await detect(win, operation === "choose", canContinue);
    else if (operation === "install") {
      if (!detecting && !selecting && detection === "missing") {
        void installer.start(canContinue);
      }
    } else if (operation === "cancel") installer.cancel();
    else if (operation !== "status") throw new Error("Operación de instalación desconocida");
    return installationState();
  });

  const state = async () => ({
    enabled: isEditorEnabled(),
    detection: detection === "incompatible" && !getSurface ? "missing" : detection,
    version: install?.version,
    error,
    active: tracked ? {
      path: tracked.path,
      name: tracked.name,
      module: tracked.module,
      lastOpenedAt: tracked.lastOpenedAt,
      lastSavedAt: tracked.lastSavedAt,
      exists: tracked.exists,
    } : null,
    recents: await recents.list(),
    drafts: await drafts.list(),
  });

  ipcMain.handle(CHANNEL, async (event, operation, ...args) => {
    const win = getWindow();
    const canContinue = () => getWindow() === win && canAccess(event, win, "/documents");
    if (!isEditorEnabled() || !canContinue()) throw new Error("Origen no autorizado");
    const valid = operation === "create"
      ? args.length === 1 && MODULES.has(args[0])
      : ["openRecent", "reveal"].includes(operation)
        ? args.length === 1 && typeof args[0] === "string" && args[0].trim().length > 0
        : ["recover", "discardDraft"].includes(operation)
          ? args.length === 1 && typeof args[0] === "string" && draftId.test(args[0])
          : args.length === 0;
    if (!valid) {
      throw new Error("Solicitud de LibreOffice inválida");
    }

    switch (operation) {
      case "status":
        break;
      case "detect":
      case "choose":
        error = undefined;
        await detect(win, operation === "choose", canContinue);
        error = detectionError;
        break;
      case "create": {
        if (detecting || selecting || !(await ensureInstall())) {
          throw new Error("LibreOffice no está listo para abrir otro módulo");
        }
        const module = args[0];
        if (module === "base" && parseInt(install.version, 10) < 26) {
          error = "Para usar Base, selecciona LibreOffice 26 o posterior.";
          break;
        }
        error = undefined;
        spawnNative(["--" + module]);
        break;
      }
      case "open": {
        if (detecting || selecting || !(await ensureInstall())) {
          throw new Error("LibreOffice no está listo para abrir otro módulo");
        }
        selecting = true;
        error = undefined;
        try {
          const result = await dialog.showOpenDialog(win, {
            title: "Abrir documento local",
            properties: ["openFile"],
            filters: [{ name: "Documentos de LibreOffice", extensions: Object.keys(formats) }],
          });
          if (result.canceled || !result.filePaths?.[0] || !canContinue()) break;
          await openNativeFile(win, result.filePaths[0], true);
        } catch (problem) {
          if (problem.code) console.warn("[LibreOffice] Apertura de documento:", problem.code);
          error = problem.code ? "No se pudo abrir el documento local." : problem.message;
        } finally {
          selecting = false;
        }
        break;
      }
      case "openRecent": {
        const authorizedPath = await isAuthorizedFile(args[0]);
        if (!authorizedPath) throw new Error("Archivo no autorizado");
        if (detecting || selecting || !(await ensureInstall())) {
          throw new Error("LibreOffice no está listo para abrir otro módulo");
        }
        selecting = true;
        error = undefined;
        try {
          await openNativeFile(win, authorizedPath, true);
        } catch (problem) {
          if (problem.code) console.warn("[LibreOffice] Reapertura de documento:", problem.code);
          error = problem.code ? "No se pudo abrir el documento local." : problem.message;
        } finally {
          selecting = false;
        }
        break;
      }
      case "reveal": {
        const authorizedPath = await isAuthorizedFile(args[0]);
        if (!authorizedPath) throw new Error("Archivo no autorizado");
        error = undefined;
        try {
          const validPath = await localPath(authorizedPath);
          if (!fileExists(validPath)) {
            if (tracked && samePath(tracked.path, validPath)) tracked.exists = false;
            error = "El archivo ya no existe en su ubicación original.";
            break;
          }
          if (typeof shell?.showItemInFolder !== "function") {
            error = "No se puede abrir la carpeta en este entorno.";
            break;
          }
          shell.showItemInFolder(validPath);
        } catch (problem) {
          error = problem.code ? "No se pudo abrir la carpeta del archivo." : problem.message;
        }
        break;
      }
      case "recover":
      case "discardDraft": {
        if (detecting || selecting || (operation !== "discardDraft" && !(await ensureInstall()))) {
          throw new Error("LibreOffice no está listo para abrir otro módulo");
        }
        selecting = true;
        error = undefined;
        try {
          const draft = await drafts.load(args[0]);
          if (!draft) throw new Error("El borrador ya no está disponible.");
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
          if (!canContinue()) break;
          const draftFile = join(draft.folder, "draft." + odf[draft.meta.module]);
          await openNativeFile(win, draftFile, false);
        } catch (problem) {
          if (problem.code) console.warn("[LibreOffice] Recuperación de borrador:", problem.code);
          error = problem.code ? "No se pudo abrir el borrador de recuperación." : problem.message;
        } finally {
          selecting = false;
        }
        break;
      }
      case "save":
      case "saveAs":
        break;
      case "close":
        stopWatching();
        tracked = null;
        break;
      default:
        throw new Error("Operación de LibreOffice desconocida");
    }
    return state();
  });

  async function hasActiveRecoverySession() {
    if (!recoveryPath) return null;
    try {
      const entries = await fs.readdir(recoveryPath);
      for (const id of entries) {
        if (!draftId.test(id)) continue;
        try {
          const raw = await fs.readFile(join(recoveryPath, id, "document.json"), "utf8");
          const meta = JSON.parse(raw);
          if (Number.isSafeInteger(meta?.pid) && meta.pid > 0 && alive(meta.pid)) {
            return {
              name: typeof meta.source === "string" ? basename(meta.source) : "documento sin título",
            };
          }
        } catch {
          // Ignorar carpetas sin metadatos activos.
        }
      }
    } catch {
      // Sin carpeta de recuperación creada aún.
    }
    return null;
  }

  async function findLockedDocument() {
    const candidates = [];
    if (tracked?.path) candidates.push(tracked.path);
    for (const item of await recents.list()) {
      if (item?.path && !candidates.some(existing => samePath(existing, item.path))) {
        candidates.push(item.path);
      }
    }
    for (const filePath of candidates) {
      const lockPath = join(dirname(filePath), `.~lock.${basename(filePath)}#`);
      try {
        const stat = await fs.lstat(lockPath);
        if (stat.isFile()) {
          return {
            path: filePath,
            name: basename(filePath),
            isTracked: Boolean(tracked && samePath(tracked.path, filePath)),
          };
        }
      } catch {
        // No existe archivo lock para este candidato.
      }
    }
    return null;
  }

  async function checkSafeToRestart() {
    if (installerBusy()) {
      return {
        ok: false,
        reason: "libreoffice-installing",
        message: "LibreOffice se está descargando o instalando desde Atlantium. Espera a que termine o cancélalo en Ajustes antes de reiniciar.",
      };
    }
    if (detecting || selecting) {
      return {
        ok: false,
        reason: "libreoffice-busy",
        message: "Hay un selector o comprobación de LibreOffice abierto en Atlantium. Ciérralo antes de reiniciar.",
      };
    }
    if (watchTimer !== null || missingRetryTimer !== null) {
      return {
        ok: false,
        reason: "libreoffice-saving",
        message: "LibreOffice acaba de modificar un documento y Atlantium está verificando su escritura en disco. Espera unos segundos y vuelve a intentarlo.",
      };
    }
    const recoverySession = await hasActiveRecoverySession();
    if (recoverySession) {
      return {
        ok: false,
        reason: "libreoffice-open",
        message: `Tienes una sesión activa en LibreOffice («${recoverySession.name}»). Guarda tus cambios y cierra LibreOffice antes de actualizar.`,
      };
    }
    if (hasLiveSpawnedChild()) {
      const detail = tracked?.name ? ` con «${tracked.name}»` : "";
      return {
        ok: false,
        reason: "libreoffice-open",
        message: `LibreOffice sigue abierto${detail}. Guarda tus documentos (incluidos los nuevos sin título) y cierra LibreOffice antes de reiniciar.`,
      };
    }

    const locked = await findLockedDocument();
    const shouldProbeProcess = Boolean(launchedInSession || tracked || locked || isEditorEnabled());
    if (shouldProbeProcess) {
      const probe = await Promise.resolve(probeRunningOffice()).catch(() => ({ running: null }));
      if (probe?.running === true) {
        const detail = locked?.name
          ? ` («${locked.name}»)`
          : tracked?.name
            ? ` (último documento abierto: «${tracked.name}»)`
            : "";
        return {
          ok: false,
          reason: "libreoffice-open",
          message: `LibreOffice está en ejecución${detail}. Guarda todos tus cambios en LibreOffice y ciérralo por completo antes de actualizar Atlantium.`,
        };
      }
      if (probe?.running === false) {
        launchedInSession = false;
      } else if (launchedInSession || tracked || locked) {
        return {
          ok: false,
          reason: "libreoffice-unverified",
          message: "No se pudo confirmar que LibreOffice esté cerrado de forma segura. Guarda tus documentos, cierra LibreOffice y pulsa «Cerrar seguimiento» en Documentos antes de actualizar.",
        };
      }
    }

    if (locked) {
      return {
        ok: false,
        reason: "libreoffice-lock",
        message: `El archivo «${locked.name}» conserva un bloqueo pendiente de LibreOffice. Ábrelo en LibreOffice para verificar que tus cambios estén guardados y ciérralo limpiamente antes de actualizar.`,
      };
    }

    return { ok: true };
  }

  return {
    isActive: () => (
      installerBusy() ||
      detecting ||
      selecting ||
      watchTimer !== null ||
      missingRetryTimer !== null ||
      hasLiveSpawnedChild()
    ),
    checkSafeToRestart,
    dispose: () => {
      stopWatching();
      tracked = null;
      activeChildren.clear();
      launchedInSession = false;
    },
  };
}

module.exports = { authorized, isLocalExperiment, rectangle, registerNativeOffice };
