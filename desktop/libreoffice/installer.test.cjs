"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { mkdtemp, rm, writeFile, access } = require("node:fs/promises");
const { createInstaller, download, checkHash, checkSignature } = require("./installer.cjs");

function fixture(overrides = {}) {
  const calls = [];
  let detection = "missing";
  let file;
  const installer = createInstaller({
    supported: true,
    verifyPlatform: async () => {},
    scan: async () => { calls.push("scan"); return detection; },
    fetchMsi: async (target, _signal, progress) => {
      calls.push("download"); file = target; progress(1, 2); await writeFile(file, "fixture");
    },
    verifyHash: async () => { calls.push("hash"); },
    verifySignature: async () => { calls.push("signature"); },
    confirm: async () => { calls.push("confirm"); return true; },
    launch: async () => { calls.push("msi"); detection = "available"; return 0; },
    ...overrides,
  });
  return { installer, calls, file: () => file };
}

test("no descarga si ya hay una instalación existente o el sistema es incompatible", async () => {
  for (const status of ["available", "incompatible"]) {
    const { installer } = fixture({ scan: async () => status, fetchMsi: async () => assert.fail() });
    await installer.start(() => true);
    assert.equal(installer.state().phase, "idle");
  }
  const { installer, calls } = fixture({ supported: false });
  await installer.start(() => true);
  assert.deepEqual(calls, []);
});

test("verifica, pide confirmación, ejecuta de forma interactiva y detecta tras terminar", async () => {
  const { installer, calls, file } = fixture();
  await installer.start(() => true);
  assert.deepEqual(calls, ["scan", "download", "hash", "signature", "confirm", "scan", "hash", "msi", "scan"]);
  assert.equal(installer.state().phase, "done");
  await assert.rejects(access(file()), /ENOENT/);
});

test("bloquea un lanzamiento tras cancelar, cambiar de ruta o aparecer una instalación", async () => {
  let authorized = true;
  let scans = 0;
  for (const { changes, expected } of [
    { changes: { confirm: async () => false }, expected: "canceled" },
    { changes: { confirm: async () => { authorized = false; return true; } }, expected: "canceled" },
    { changes: { scan: async () => ++scans === 1 ? "missing" : "available" }, expected: "idle" },
  ]) {
    authorized = true;
    const { installer, calls, file } = fixture(changes);
    await installer.start(() => authorized);
    assert.equal(installer.state().phase, expected);
    assert.ok(!calls.includes("msi"));
    await assert.rejects(access(file()), /ENOENT/);
  }
  const { installer } = fixture({ launch: async () => 1602 });
  await installer.start(() => true);
  assert.equal(installer.state().phase, "canceled");
});

test("cancela una descarga y limpia el MSI parcial", async () => {
  let started;
  const downloading = new Promise(resolve => { started = resolve; });
  let file;
  const { installer, calls } = fixture({
    fetchMsi: async (target, signal, progress) => {
      file = target;
      await writeFile(file, "partial");
      const finish = new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
      progress(7, 10);
      started();
      await finish;
    },
  });
  const task = installer.start(() => true);
  await downloading;
  assert.deepEqual(installer.state(), { phase: "downloading", received: 7, total: 10 });
  installer.cancel();
  await task;
  assert.equal(installer.state().phase, "canceled");
  assert.deepEqual(calls, ["scan"]);
  await assert.rejects(access(file), /ENOENT/);
});

test("un fallo de red, hash o firma impide la confirmación y la ejecución", async () => {
  for (const [step, text] of [
    ["fetchMsi", "Descarga interrumpida"], ["verifyHash", "SHA-256 incorrecto"], ["verifySignature", "Firma incorrecta"],
  ]) {
    const { installer, calls } = fixture({ [step]: async () => { throw new Error(text); } });
    await installer.start(() => true);
    assert.deepEqual(installer.state(), { phase: "error", error: text });
    assert.ok(!calls.includes("confirm") && !calls.includes("msi"));
  }
});

test("el descargador rechaza truncamiento y redirecciones HTTP", async () => {
  const root = await mkdtemp(join(tmpdir(), "atlantium-lo-install-test-"));
  try {
    const file = join(root, "fixture.msi");
    const signal = new AbortController().signal;
    await assert.rejects(download(file, signal, () => {}, async (url) => {
      assert.equal(url.hostname, "download.documentfoundation.org");
      return new Response(null, { status: 302, headers: { location: url.href.replace("https:", "http:") } });
    }), /HTTPS/);
    await assert.rejects(download(file, signal, () => {}, async () =>
      new Response("short", { headers: { "content-length": "100" } })), /incompleta/);
    await assert.rejects(checkHash(file), /SHA-256/);
    await assert.rejects(checkSignature(file, async () => { throw new Error("Untrusted"); }), /firma/);
  } finally { await rm(root, { force: true, recursive: true }); }
});
