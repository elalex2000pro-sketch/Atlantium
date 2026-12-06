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
