"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const vm = require("node:vm");

function loadOutbox() {
  const source = fs.readFileSync(path.join(__dirname, "../src/lib/offline-outbox.ts"), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;

  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  vm.runInNewContext(code, {
    exports: exportsObj,
    module: moduleObj,
    crypto: globalThis.crypto,
    navigator: { onLine: true },
  });
  return moduleObj.exports;
}

test("offline-outbox: encola en orden FIFO, remapea IDs temporales al drenar y notifica onSynced", async () => {
  const outbox = loadOutbox();
  const executed = [];
  let syncedReport = null;

  outbox.configureOfflineOutbox({
    getAccountId: () => "acc-1",
    executor: async (mutation) => {
      executed.push({ method: mutation.method, path: mutation.path, body: mutation.body });
      if (mutation.method === "POST" && mutation.path === "/api/v1/tasks") {
        return { ok: true, status: 201, data: { id: "real-task-42" } };
      }
      return { ok: true, status: 200, data: { ok: true } };
    },
    onSynced: (accountId, kinds) => {
      syncedReport = { accountId, kinds };
    },
  });

  const tempId = outbox.createTempOfflineId();
  assert.equal(outbox.isTempOfflineId(tempId), true);

  await outbox.enqueueOfflineMutation({
    accountId: "acc-1",
    kind: "task",
    method: "POST",
    path: "/api/v1/tasks",
    body: JSON.stringify({ title: "Estudiar física" }),
    tempId,
  });
  await outbox.enqueueOfflineMutation({
    accountId: "acc-1",
    kind: "task",
    method: "POST",
    path: `/api/v1/tasks/${tempId}/complete`,
    targetTempId: tempId,
  });

  const pendingBefore = await outbox.listOutboxMutations("acc-1");
  assert.equal(pendingBefore.length, 2);

  const result = await outbox.flushOfflineOutbox("acc-1");
  assert.equal(result.synced, 2);
  assert.equal(result.remaining, 0);
  assert.equal(executed.length, 2);
  assert.equal(executed[0].path, "/api/v1/tasks");
  // El ID temporal fue reemplazado automáticamente por el ID real del servidor
  assert.equal(executed[1].path, "/api/v1/tasks/real-task-42/complete");
  assert.deepEqual(
    { accountId: syncedReport.accountId, kinds: Array.from(syncedReport.kinds) },
    { accountId: "acc-1", kinds: ["task"] },
  );
});

test("offline-outbox: compacta creación + eliminación de un ID temporal sin enviar nada al servidor", async () => {
  const outbox = loadOutbox();
  const tempId = outbox.createTempOfflineId();

  await outbox.enqueueOfflineMutation({
    accountId: "acc-2",
    kind: "task",
    method: "POST",
    path: "/api/v1/tasks",
    body: JSON.stringify({ title: "Borrador temporal" }),
    tempId,
  });
  await outbox.enqueueOfflineMutation({
    accountId: "acc-2",
    kind: "task",
    method: "DELETE",
    path: `/api/v1/tasks/${tempId}`,
    targetTempId: tempId,
  });

  const remaining = await outbox.listOutboxMutations("acc-2");
  assert.equal(remaining.length, 0);
});

test("offline-outbox: pausa ante error 401 o de red sin perder cambios pendientes", async () => {
  const outbox = loadOutbox();
  outbox.configureOfflineOutbox({
    getAccountId: () => "acc-3",
    executor: async () => ({ ok: false, status: 401, retryable: false }),
  });

  await outbox.enqueueOfflineMutation({
    accountId: "acc-3",
    kind: "grade",
    method: "POST",
    path: "/api/v1/grades",
    body: JSON.stringify({ title: "Parcial", score: 9 }),
  });

  const res = await outbox.flushOfflineOutbox("acc-3");
  assert.equal(res.synced, 0);
  assert.equal(res.remaining, 1);
  assert.match(res.error || "", /Inicia sesión/);
});

test("offline-outbox: conserva cambios ante errores 500 y 429 para reintentar", async () => {
  for (const status of [500, 429, 408]) {
    const outbox = loadOutbox();
    outbox.configureOfflineOutbox({
      getAccountId: () => `acc-retry-${status}`,
      executor: async () => ({ ok: false, status, retryable: false, errorMessage: `HTTP ${status}` }),
    });

    await outbox.enqueueOfflineMutation({
      accountId: `acc-retry-${status}`,
      kind: "task",
      method: "POST",
      path: "/api/v1/tasks",
      body: JSON.stringify({ title: `Reintento ${status}` }),
    });

    const res = await outbox.flushOfflineOutbox(`acc-retry-${status}`);
    assert.equal(res.synced, 0);
    assert.equal(res.remaining, 1);
    const items = await outbox.listOutboxMutations(`acc-retry-${status}`);
    assert.equal(items.length, 1);
    assert.equal(items[0].attempts, 1);
  }
});

test("offline-outbox: propaga errores inesperados lanzados durante flush", async () => {
  const outbox = loadOutbox();
  outbox.configureOfflineOutbox({
    getAccountId: () => "acc-throw",
    executor: async () => {
      throw new Error("fallo inesperado");
    },
  });

  await outbox.enqueueOfflineMutation({
    accountId: "acc-throw",
    kind: "task",
    method: "POST",
    path: "/api/v1/tasks",
    body: JSON.stringify({ title: "Error" }),
  });

  await assert.rejects(() => outbox.flushOfflineOutbox("acc-throw"), /fallo inesperado/);
});
