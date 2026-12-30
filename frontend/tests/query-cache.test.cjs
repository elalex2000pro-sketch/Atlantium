"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const vm = require("node:vm");

function loadQueryCache() {
  const source = fs.readFileSync(path.join(__dirname, "../src/lib/query-cache.ts"), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;

  const l2Store = new Map();
  const localCacheMock = {
    async cacheApiResponse(key, data, accountId, isCurrent) {
      if (!isCurrent()) return false;
      l2Store.set(`${accountId}::${key}`, { path: key, accountId, data, savedAt: new Date().toISOString() });
      return true;
    },
    async readCachedApiResponse(key, accountId) {
      return l2Store.get(`${accountId}::${key}`) ?? null;
    },
    async deleteCachedApiResponse(key) {
      for (const k of l2Store.keys()) {
        if (k.endsWith(`::${key}`)) l2Store.delete(k);
      }
    },
    async deleteCachedApiResponsesByPrefix(prefix) {
      for (const k of l2Store.keys()) {
        const [, p] = k.split("::");
        if (p && p.startsWith(prefix)) l2Store.delete(k);
      }
    },
  };

  const exportsObj = {};
  const moduleObj = { exports: exportsObj };
  vm.runInNewContext(code, {
    exports: exportsObj,
    module: moduleObj,
    require(id) {
      if (id === "@/lib/local-cache") return localCacheMock;
      throw new Error(`Unexpected require: ${id}`);
    },
  });
  return { mod: moduleObj.exports, l2Store };
}

test("query-cache: lectura síncrona L1, hidratación L2 y aislamiento estricto por cuenta", async () => {
  const { mod, l2Store } = loadQueryCache();
  let activeAccount = "user-a";
  mod.configureQueryCacheSession({
    getAccountId: () => activeAccount,
    isAccountCurrent: (id) => id === activeAccount,
  });

  mod.writeQueryCache("/api/v1/tasks", [{ id: "t1", title: "Mate" }]);
  assert.deepEqual(mod.readQuerySync("/api/v1/tasks"), [{ id: "t1", title: "Mate" }]);
  assert.equal(l2Store.has("user-a::/api/v1/tasks"), true);

  // Cambio de cuenta: user-b jamás debe leer datos de user-a
  activeAccount = "user-b";
  assert.equal(mod.readQuerySync("/api/v1/tasks"), null);

  // Limpiar memoria y verificar hidratación en frío desde L2 para user-a
  activeAccount = "user-a";
  mod.clearMemoryQueryCache("user-a");
  assert.equal(mod.readQuerySync("/api/v1/tasks"), null);
  const hydrated = await mod.hydrateQuery("/api/v1/tasks");
  assert.deepEqual(hydrated, [{ id: "t1", title: "Mate" }]);
  assert.deepEqual(mod.readQuerySync("/api/v1/tasks"), [{ id: "t1", title: "Mate" }]);
});

test("query-cache: deduplica peticiones GET concurrentes para el mismo usuario y ruta", async () => {
  const { mod } = loadQueryCache();
  let calls = 0;
  const fetcher = () =>
    new Promise((resolve) => {
      calls += 1;
      setTimeout(() => resolve({ count: calls }), 15);
    });

  const [a, b, c] = await Promise.all([
    mod.dedupeQueryRequest("user-a", "/api/v1/courses", fetcher),
    mod.dedupeQueryRequest("user-a", "/api/v1/courses", fetcher),
    mod.dedupeQueryRequest("user-a", "/api/v1/courses", fetcher),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(a, { count: 1 });
  assert.deepEqual(b, { count: 1 });
  assert.deepEqual(c, { count: 1 });

  // Tras finalizar, una nueva petición vuelve a ejecutarse
  const d = await mod.dedupeQueryRequest("user-a", "/api/v1/courses", fetcher);
  assert.equal(calls, 2);
  assert.deepEqual(d, { count: 2 });
});

test("query-cache: trata null cacheado en L1 como hit sin volver a leer L2", async () => {
  const { mod, l2Store } = loadQueryCache();
  mod.configureQueryCacheSession({
    getAccountId: () => "user-a",
    isAccountCurrent: (id) => id === "user-a",
  });

  mod.writeQueryCache("/api/v1/empty", null, "user-a", { persist: false });
  // Si hydrateQuery releyera L2, devolvería el valor centinela distinto de null.
  l2Store.set("user-a::/api/v1/empty", {
    accountId: "user-a",
    data: { sentinel: true },
    savedAt: new Date().toISOString(),
  });

  const hydrated = await mod.hydrateQuery("/api/v1/empty", "user-a");
  assert.equal(hydrated, null);
});
