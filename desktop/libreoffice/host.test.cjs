"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { mkdtemp, rmdir, rm, mkdir, writeFile, readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { authorized, isLocalExperiment, rectangle, registerNativeOffice } = require("./host.cjs");
const { importCopy, publish, recovery } = require("./documents.cjs");

const origin = "http://127.0.0.1:3106";

function fixture(url = origin + "/documents") {
  const frame = { url };
  const sender = { mainFrame: frame };
  const win = { webContents: sender, isDestroyed: () => false };
  return { win, frame, sender, event: { sender, senderFrame: frame } };
}

test("el experimento solo se habilita expresamente en Windows con frontend local", () => {
  assert.equal(isLocalExperiment(origin, "1", "win32"), true);
  assert.equal(isLocalExperiment(origin, undefined, "win32"), false);
  assert.equal(isLocalExperiment(origin, "1", "linux"), false);
  assert.equal(isLocalExperiment("https://atlantium.vercel.app", "1", "win32"), false);
  assert.equal(isLocalExperiment("http://127.0.0.1.example.org", "1", "win32"), false);
});

test("IPC solo admite el frame principal de Documentos de la ventana actual", async () => {
  const { win, event, sender } = fixture();
  for (const candidate of [
    { ...event, senderFrame: null },
    { ...event, senderFrame: { ...event.senderFrame } },
    { ...event, sender: {} },
  ]) assert.equal(authorized(candidate, win, origin), false);
  assert.equal(authorized(event, win, origin), true);
  sender.mainFrame.url = "https://atlantium.vercel.app/documents";
  assert.equal(authorized(event, win, origin), false);
  sender.mainFrame.url = origin + "/office";
  assert.equal(authorized(event, win, origin), false);
  sender.mainFrame.url = origin + "/documents";
  let handle;
  registerNativeOffice({
    ipcMain: { handle: (channel, callback) => { if (channel === "libreoffice:experiment") handle = callback; } },
    dialog: {}, getWindow: () => win, origin,
  });
  assert.equal((await handle(event, "status")).detection, "idle");
  await assert.rejects(handle(event, "open", "C:\\otro.exe"), /inválida/);
  await assert.rejects(handle(event, "open", "writer", {}), /inválida/);
  await assert.rejects(handle(event, "choose", "C:\\otra"), /inválida/);
  await assert.rejects(handle(event, "status", 1), /inválida/);
  await assert.rejects(handle(event, "exec"), /desconocida/);
  await assert.rejects(handle(event, "create", "writer"), /no está listo/);
  await assert.rejects(handle(event, "saveAs", "C:\\otro.odt"), /inválida/);
  await assert.rejects(handle(event, "save", true), /inválida/);
  await assert.rejects(handle(event, "recover", "../otro"), /inválida/);
  await assert.rejects(handle({ ...event, senderFrame: {} }, "status"), /no autorizado/);
  event.senderFrame.url = origin + "/";
  for (const operation of ["save", "saveAs", "close"]) {
    await assert.rejects(handle(event, operation), /no autorizado/);
  }
});

test("Ajustes autoriza solo su frame principal y rechaza rutas, URLs y argumentos", async () => {
  const { win, event } = fixture(origin + "/settings");
  const channels = new Map();
  registerNativeOffice({
    ipcMain: { handle: (channel, callback) => channels.set(channel, callback) },
    dialog: {}, getWindow: () => win, origin,
  });
  const install = channels.get("libreoffice:installation");
  assert.equal((await install(event, "status")).detection, "idle");
  for (const payload of ["https://example.org", "C:\\archivo.msi", ["/quiet"]]) {
    await assert.rejects(install(event, "install", payload), /inválida/);
  }
  await assert.rejects(install({ ...event, senderFrame: {} }, "install"), /no autorizado/);
  await assert.rejects(channels.get("libreoffice:experiment")(event, "status"), /no autorizado/);
  event.senderFrame.url = origin + "/documents";
  await assert.rejects(install(event, "install"), /no autorizado/);
});

test("guarda con copia, valida la revisión y conserva el original en caso de fallo", async () => {
  const root = await mkdtemp(join(tmpdir(), "atlantium-lo-revisions-"));
  try {
    const source = join(root, "original.docx");
    const working = join(root, "working");
    await mkdir(working);
    await writeFile(source, "original");
    const meta = await importCopy(source, working);
    assert.equal(meta.module, "writer");
    assert.equal(await readFile(join(working, "input.docx"), "utf8"), "original");
    const staged = join(working, "stage.docx");
    await writeFile(staged, "edited");
    await writeFile(source, "external");
    await assert.rejects(publish(staged, source), /cambió/);
    await assert.rejects(publish(join(root, "missing"), join(root, "new.docx")), /ENOENT/);
    assert.equal(await readFile(source, "utf8"), "external");
    const copy = join(root, "new.docx");
    await publish(staged, copy);
    assert.equal(await readFile(copy, "utf8"), "edited");
    await assert.rejects(publish(staged, copy), /cambió/);
    assert.equal(await readFile(source, "utf8"), "external");
    const results = await Promise.allSettled([publish(staged, join(root, "race.docx")), publish(staged, join(root, "race.docx"))]);
    assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
    assert.equal(await readFile(join(root, "race.docx"), "utf8"), "edited");
  } finally { await rm(root, { force: true, recursive: true }); }
});

test("solo lista borradores completos de sesiones terminadas", async () => {
  const root = await mkdtemp(join(tmpdir(), "atlantium-lo-drafts-"));
  try {
    const drafts = recovery(root);
    const folder = await drafts.create();
    const meta = { module: "writer", ext: "docx" };
    await drafts.record(folder, meta, 0);
    assert.deepEqual(await drafts.list(), []);
    await writeFile(join(folder, "draft.odt"), "snapshot");
    await drafts.record(folder, meta);
    assert.deepEqual(await drafts.list(), []);
    await drafts.record(folder, meta, 0);
    const [item] = await drafts.list();
    assert.equal(item.module, "writer");
    assert.equal((await drafts.load(item.id)).folder, folder);
  } finally { await rm(root, { force: true, recursive: true }); }
});

test("límites nativos al 100, 125 y 150 por ciento, con rechazo de geometría inválida", () => {
  assert.deepEqual(rectangle([200, 80, 1000, 680, 1], [1360, 900]), [200, 80, 800, 600]);
  assert.deepEqual(rectangle([200, 80, 1000, 680, 1.25], [1360, 900]), [250, 100, 1000, 750]);
  assert.deepEqual(rectangle([200, 80, 1000, 680, 1.5], [1360, 900]), [300, 120, 1200, 900]);
  assert.equal(rectangle([200, -2, 1000, 680, 1], [1360, 900]), null);
  assert.equal(rectangle([200, 80, 1000, 920, 1], [1360, 900]), null);
  assert.equal(rectangle([200, 80, 1000, 680, NaN], [1360, 900]), null);
});

test("una carpeta sin LibreOffice se declara incompatible sin ejecutar un puente", async () => {
  const { win, event } = fixture();
  const folder = await mkdtemp(join(tmpdir(), "atlantium-lo-missing-"));
  try {
    let handle;
    registerNativeOffice({
      ipcMain: { handle: (channel, callback) => { if (channel === "libreoffice:experiment") handle = callback; } },
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [folder] }) },
      getWindow: () => win, origin,
    });
    const result = await handle(event, "choose");
    assert.equal(result.detection, "missing");
    assert.equal(result.version, undefined);
  } finally {
    await rmdir(folder);
  }
});

test("rechaza rutas y argumentos inválidos o no autorizados en create, open, openRecent y reveal", async () => {
  const { win, event } = fixture();
  let handle;
  registerNativeOffice({
    ipcMain: { handle: (channel, callback) => { if (channel === "libreoffice:experiment") handle = callback; } },
    dialog: {}, getWindow: () => win, origin,
  });
  await assert.rejects(handle(event, "create", "invalid"), /inválida/);
  await assert.rejects(handle(event, "create", "writer", "--extra"), /inválida/);
  await assert.rejects(handle(event, "openRecent"), /inválida/);
  await assert.rejects(handle(event, "openRecent", ""), /inválida/);
  await assert.rejects(handle(event, "openRecent", 123), /inválida/);
  await assert.rejects(handle(event, "openRecent", "/tmp/no-autorizado.odt"), /no autorizado/);
  await assert.rejects(handle(event, "reveal"), /inválida/);
  await assert.rejects(handle(event, "reveal", "   "), /inválida/);
  await assert.rejects(handle(event, "reveal", "/tmp/no-autorizado.odt"), /no autorizado/);
});

test("lanza soffice nativo sin bridge.py, cachea la instalación y vigila guardados en vivo", async () => {
  const root = await mkdtemp(join(tmpdir(), "atlantium-lo-native-"));
  const { win, event } = fixture();
  win.once = () => {};
  win.removeListener = () => {};
  let controller;
  try {
    const recoveryRoot = join(root, "recovery");
    const docPath = join(root, "apuntes.odt");
    await writeFile(docPath, "versión inicial");

    const spawned = [];
    const revealed = [];
    let locateCalls = 0;
    let exePresent = true;
    const fakeInstall = {
      program: join(root, "program"),
      soffice: join(root, "program", "soffice.exe"),
      version: "26.2.1",
    };

    let handle;
    controller = registerNativeOffice({
      ipcMain: { handle: (channel, callback) => { if (channel === "libreoffice:experiment") handle = callback; } },
      dialog: {
        showOpenDialog: async () => ({ canceled: false, filePaths: [docPath] }),
      },
      shell: {
        showItemInFolder: target => revealed.push(target),
      },
      getWindow: () => win,
      origin,
      recoveryPath: recoveryRoot,
      locateInstall: async () => {
        locateCalls += 1;
        return { install: exePresent ? fakeInstall : null };
      },
      fileExists: candidate => (candidate === fakeInstall.soffice ? exePresent : true),
      spawnProcess: (cmd, args, opts) => {
        spawned.push({ cmd, args, opts });
        return { on: () => {}, unref: () => {} };
      },
      watchDebounceMs: 40,
    });

    const detected = await handle(event, "detect");
    assert.equal(detected.detection, "available");
    assert.equal(detected.version, "26.2.1");
    assert.equal(locateCalls, 1);

    // Crear documento nuevo: lanza directamente soffice con --writer, sin bridge.py ni re-detección
    await handle(event, "create", "writer");
    await handle(event, "create", "calc");
    assert.equal(locateCalls, 1);
    assert.equal(spawned.length, 2);
    assert.equal(spawned[0].cmd, fakeInstall.soffice);
    assert.deepEqual(spawned[0].args, ["--norestore", "--nofirststartwizard", "--nologo", "--writer"]);
    assert.equal(spawned[0].args.some(arg => arg.includes("bridge.py")), false);
    assert.deepEqual(spawned[1].args, ["--norestore", "--nofirststartwizard", "--nologo", "--calc"]);

    // Abrir archivo local real: lanza directamente sobre docPath, registra reciente y vigila cambios
    const opened = await handle(event, "open");
    assert.equal(locateCalls, 1);
    assert.equal(spawned.length, 3);
    assert.deepEqual(spawned[2].args, ["--norestore", "--nofirststartwizard", "--nologo", docPath]);
    assert.equal(opened.active.path, docPath);
    assert.equal(opened.active.name, "apuntes.odt");
    assert.equal(opened.active.module, "writer");
    assert.equal(opened.active.exists, true);
    assert.equal(opened.recents.length, 1);
    assert.equal(opened.recents[0].path, docPath);

    // Persistencia atómica en recents.json
    const persisted = JSON.parse(await readFile(join(recoveryRoot, "recents.json"), "utf8"));
    assert.equal(persisted.length, 1);
    assert.equal(persisted[0].path, docPath);

    // Reveal autorizado
    await handle(event, "reveal", docPath);
    assert.deepEqual(revealed, [docPath]);

    // Archivo temporal .~lock no dispara falso guardado; escritura real sí actualiza lastSavedAt
    const beforeSavedAt = opened.active.lastSavedAt;
    await writeFile(join(root, ".~lock.apuntes.odt#"), "lock");
    await new Promise(resolve => setTimeout(resolve, 90));
    assert.equal((await handle(event, "status")).active.lastSavedAt, beforeSavedAt);

    await new Promise(resolve => setTimeout(resolve, 25));
    await writeFile(docPath, "versión editada con Ctrl+S");
    let after = await handle(event, "status");
    for (let attempt = 0; attempt < 20 && after.active.lastSavedAt === beforeSavedAt; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 40));
      after = await handle(event, "status");
    }
    assert.notEqual(after.active.lastSavedAt, beforeSavedAt);
    assert.equal(after.recents[0].lastSavedAt, after.active.lastSavedAt);

    // Reabrir reciente autorizado
    await handle(event, "openRecent", docPath);
    assert.equal(spawned.length, 4);
    assert.deepEqual(spawned[3].args, ["--norestore", "--nofirststartwizard", "--nologo", docPath]);

    // Si desaparece el ejecutable cacheado, invalida caché y re-verifica
    exePresent = false;
    await assert.rejects(handle(event, "create", "writer"), /no está listo/);
    assert.equal(locateCalls, 2);
  } finally {
    controller?.dispose();
    await rm(root, { force: true, recursive: true });
  }
});

test("checkSafeToRestart bloquea documentos sin título (sin .~lock), procesos activos, sesiones de recuperación y sondas fallidas", async () => {
  const root = await mkdtemp(join(tmpdir(), "atlantium-lo-safe-restart-"));
  const { win, event } = fixture();
  win.once = () => {};
  win.removeListener = () => {};
  let controller;
  try {
    const recoveryRoot = join(root, "recovery");
    const docPath = join(root, "memoria.odt");
    await writeFile(docPath, "contenido guardado");

    let processProbeResult = { running: false };
    const exitListeners = [];
    let spawnWithLivePid = true;

    const fakeInstall = {
      program: join(root, "program"),
      soffice: join(root, "program", "soffice.exe"),
      version: "26.2.1",
    };

    let handle;
    controller = registerNativeOffice({
      ipcMain: {
        handle: (channel, callback) => {
          if (channel === "libreoffice:experiment") handle = callback;
        },
      },
      dialog: {
        showOpenDialog: async () => ({ canceled: false, filePaths: [docPath] }),
      },
      getWindow: () => win,
      origin,
      recoveryPath: recoveryRoot,
      locateInstall: async () => ({ install: fakeInstall }),
      fileExists: () => true,
      probeRunningOffice: async () => processProbeResult,
      spawnProcess: () => ({
        pid: spawnWithLivePid ? process.pid : undefined,
        on: (evt, cb) => {
          if (evt === "exit") exitListeners.push(cb);
        },
        unref: () => {},
      }),
      watchDebounceMs: 40,
    });

    await handle(event, "detect");
    assert.deepEqual(await controller.checkSafeToRestart(), { ok: true });

    // 1) Documento nuevo sin título («create writer»): NO existe ningún archivo .~lock en disco,
    // pero el proceso hijo sigue vivo -> bloquea el reinicio.
    await handle(event, "create", "writer");
    const blockedByChildPid = await controller.checkSafeToRestart();
    assert.equal(blockedByChildPid.ok, false);
    assert.equal(blockedByChildPid.reason, "libreoffice-open");
    assert.match(blockedByChildPid.message, /sin título|cierra LibreOffice/i);

    // El proceso lanzador soffice.exe termina tras delegar en soffice.bin ya abierto:
    // sigue sin haber archivo .~lock, pero la sonda detecta soffice.bin en ejecución -> bloquea.
    while (exitListeners.length) exitListeners.pop()();
    processProbeResult = { running: true };
    const blockedByRunningSoffice = await controller.checkSafeToRestart();
    assert.equal(blockedByRunningSoffice.ok, false);
    assert.equal(blockedByRunningSoffice.reason, "libreoffice-open");

    // 2) Si la sonda del SO falla tras haber iniciado sesión en LibreOffice, falla en cerrado.
    processProbeResult = { running: null };
    const blockedByUnknownProbe = await controller.checkSafeToRestart();
    assert.equal(blockedByUnknownProbe.ok, false);
    assert.equal(blockedByUnknownProbe.reason, "libreoffice-unverified");

    // 3) Al cerrarse LibreOffice (running: false) sin bloqueos pendientes -> permite reiniciar.
    processProbeResult = { running: false };
    assert.deepEqual(await controller.checkSafeToRestart(), { ok: true });

    // 4) Sesión de recuperación con PID vivo en recoveryPath -> bloquea aunque no haya .~lock.
    const drafts = recovery(recoveryRoot);
    const draftFolder = await drafts.create();
    await writeFile(join(draftFolder, "draft.odt"), "borrador vivo");
    await drafts.record(draftFolder, { module: "writer", ext: "odt", source: docPath }, process.pid);
    const blockedByRecovery = await controller.checkSafeToRestart();
    assert.equal(blockedByRecovery.ok, false);
    assert.equal(blockedByRecovery.reason, "libreoffice-open");
    await drafts.record(draftFolder, { module: "writer", ext: "odt", source: docPath }, 0);
    assert.deepEqual(await controller.checkSafeToRestart(), { ok: true });

    // 5) Archivo abierto con bloqueo .~lock residual también impide cierre inseguro.
    spawnWithLivePid = false;
    await handle(event, "open");
    const lockFile = join(root, ".~lock.memoria.odt#");
    await writeFile(lockFile, "locked");
    const blockedByLock = await controller.checkSafeToRestart();
    assert.equal(blockedByLock.ok, false);
    assert.equal(blockedByLock.reason, "libreoffice-lock");
    await rm(lockFile, { force: true });
    assert.deepEqual(await controller.checkSafeToRestart(), { ok: true });
  } finally {
    controller?.dispose();
    await rm(root, { force: true, recursive: true });
  }
});

