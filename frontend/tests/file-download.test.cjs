const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const libDir = path.join(__dirname, "../src/lib");
const transpiledCache = new Map();
function transpileFile(filePath) {
  const resolved = filePath.endsWith(".ts") ? filePath : filePath + ".ts";
  if (!transpiledCache.has(resolved)) {
    transpiledCache.set(
      resolved,
      ts.transpileModule(fs.readFileSync(resolved, "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
      }).outputText,
    );
  }
  return { resolved, code: transpiledCache.get(resolved) };
}

function setup(reply) {
  const events = [];
  const anchor = { click: () => events.push("click"), remove: () => events.push("remove") };
  const document = { createElement: () => anchor, body: { appendChild() {} } };
  const window = { document, location: { port: "" }, localStorage: { getItem: () => "test" } };
  const loaded = new Map();
  const globals = {
    window, document,
    fetch: async (url, init) => {
      assert.equal(url, "/api/v1/files/id/download");
      assert.equal(init.headers.Authorization, "Bearer test");
      return reply();
    },
    URL: {
      createObjectURL: () => "blob:test",
      revokeObjectURL: url => events.push(url),
    },
    setTimeout: fn => queueMicrotask(fn),
  };
  function load(filePath) {
    const { resolved, code } = transpileFile(filePath);
    if (loaded.has(resolved)) return loaded.get(resolved).exports;
    const mod = { exports: {} };
    loaded.set(resolved, mod);
    vm.runInNewContext(code, {
      ...globals,
      exports: mod.exports,
      require(name) {
        if (name.startsWith("./") || name.startsWith("../")) {
          return load(path.resolve(path.dirname(resolved), name));
        }
        if (name.startsWith("@/lib/api/")) {
          return load(path.join(libDir, name.slice("@/lib/".length)));
        }
        return { normalizeFilename: value => value.normalize("NFC") };
      },
    });
    return mod.exports;
  }
  const exports = load(path.join(libDir, "api.ts"));
  return { download: () => exports.api.downloadFile("id", "gui\u0301a.pdf"), events, anchor };
}

test("descarga íntegra con nombre normalizado y liberación de URL", async () => {
  const { download, events, anchor } = setup(() => new Response("abc", { headers: { "Content-Length": "3" } }));
  await download();
  assert.equal(anchor.download, "guía.pdf");
  assert.deepEqual(events, ["click", "remove", "blob:test"]);
});

for (const [status, message] of [[401, /sesión/], [403, /permiso/], [404, /disponible/], [503, /temporalmente/], [504, /tiempo/]]) {
  test("error seguro de descarga HTTP " + status, async () => {
    const { download, events } = setup(() => new Response("private storage path", { status }));
    await assert.rejects(download, err => err.status === status && message.test(err.message) && !err.message.includes("private"));
    assert.deepEqual(events, []);
  });
}

test("no guarda una respuesta parcial, truncada o interrumpida", async () => {
  for (const reply of [
    () => new Response("abc", { status: 206 }),
    () => new Response("abc", { headers: { "Content-Length": "9" } }),
    () => ({ ok: true, headers: new Headers(), blob: async () => { throw new TypeError("network"); } }),
    () => { throw new TypeError("network"); },
  ]) {
    const { download, events } = setup(reply);
    await assert.rejects(download, /incompleta|interrumpi|conexión/);
    assert.deepEqual(events, []);
  }
});

test("la longitud comprimida no se compara con el blob descomprimido", async () => {
  const { download, events } = setup(() => new Response("abc", {
    headers: { "Content-Encoding": "gzip", "Content-Length": "22" },
  }));
  await download();
  assert.equal(events[0], "click");
});
