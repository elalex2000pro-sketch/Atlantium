"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { mkdtemp, rmdir } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { authorized, isLocalExperiment, rectangle, registerNativeOffice } = require("./host.cjs");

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
    ipcMain: { handle: (_channel, callback) => { handle = callback; } },
    dialog: {}, getWindow: () => win, origin,
  });
  assert.equal((await handle(event, "status")).detection, "idle");
  await assert.rejects(handle(event, "open", "C:\\otro.exe"), /inválida/);
  await assert.rejects(handle(event, "open", "writer", {}), /inválida/);
  await assert.rejects(handle(event, "choose", "C:\\otra"), /inválida/);
  await assert.rejects(handle(event, "status", 1), /inválida/);
  await assert.rejects(handle(event, "exec"), /desconocida/);
  await assert.rejects(handle(event, "open", "writer"), /no está listo/);
  await assert.rejects(handle({ ...event, senderFrame: {} }, "status"), /no autorizado/);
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
      ipcMain: { handle: (_channel, callback) => { handle = callback; } },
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
