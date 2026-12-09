const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/upload.ts"), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
});

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function setupUpload({ sendChunk, completeUpload } = {}) {
  const reserved = new Set();
  const calls = { create: 0, abort: [], complete: [], chunks: 0 };
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    setTimeout: queueMicrotask,
    require(module) {
      if (module === "@/lib/filename") return { normalizeFilename: (name) => name };
      assert.equal(module, "@/lib/api");
      return {
        ApiError,
        apiBase: () => "",
        tokenStore: { get: () => null },
        api: {
          async createUpload(body) {
            const id = String(++calls.create);
            reserved.add(id);
            return { id, received_bytes: 0, chunk_size: body.size_bytes };
          },
          async uploadStatus() {
            return { received_bytes: 0 };
          },
          async abortUpload(id) {
            calls.abort.push(id);
            reserved.delete(id);
          },
          async completeUpload(id) {
            calls.complete.push(id);
            return completeUpload?.(id, reserved);
          },
        },
      };
    },
    XMLHttpRequest: class {
      upload = {};
      open() {}
      setRequestHeader() {}
      send(blob) {
        calls.chunks += 1;
        if (sendChunk) return sendChunk(this);
        this.status = 200;
        this.responseText = JSON.stringify({ received_bytes: blob.size });
        this.onload();
      }
      abort() {
        this.onabort();
      }
    },
  });
  const file = new File(["contenido"], "apuntes.pdf", { type: "application/pdf" });
  return { upload: (options) => exports.uploadFileInChunks(file, options), reserved, calls };
}

test("un fallo definitivo de trozo libera la reserva antes de volver a intentar", async () => {
  const { upload, reserved, calls } = setupUpload({ sendChunk: (xhr) => xhr.onerror() });

  await assert.rejects(upload(), /Error de red durante la subida/);
  const firstReservationCount = reserved.size;
  await assert.rejects(upload(), /Error de red durante la subida/);

  assert.deepEqual([firstReservationCount, reserved.size], [0, 0]);
  assert.equal(calls.create, 2);
  assert.deepEqual(calls.abort, ["1", "2"]);
  assert.deepEqual(calls.complete, []);
});

test("cancelar un trozo libera la reserva de la subida", async () => {
  const controller = new AbortController();
  const { upload, reserved, calls } = setupUpload({ sendChunk: () => controller.abort() });

  await assert.rejects(upload({ signal: controller.signal }), /Subida cancelada/);

  assert.deepEqual(calls.abort, ["1"]);
  assert.equal(reserved.size, 0);
  assert.deepEqual(calls.complete, []);
});

test("una respuesta de finalización perdida nunca provoca un aborto", async () => {
  const controller = new AbortController();
  const document = { id: "documento-completado" };
  let published = false;
  const { upload, reserved, calls } = setupUpload({
    completeUpload(id, activeReservations) {
      if (published) return document;
      published = true;
      activeReservations.delete(id);
      controller.abort();
      throw new ApiError(0, "Respuesta perdida");
    },
  });

  await assert.rejects(upload({ signal: controller.signal }), /Respuesta perdida/);

  assert.ok(published);
  assert.equal(reserved.size, 0);
  assert.deepEqual(calls.abort, []);
});

test("una respuesta de finalización perdida se recupera con la misma sesión", async () => {
  const document = { id: "documento-completado" };
  let published = false;
  const { upload, reserved, calls } = setupUpload({
    completeUpload(id, activeReservations) {
      if (published) return document;
      published = true;
      activeReservations.delete(id);
      throw new ApiError(0, "Respuesta perdida");
    },
  });

  assert.equal(await upload(), document);
  assert.deepEqual(calls.complete, ["1", "1"]);
  assert.deepEqual(calls.abort, []);
  assert.equal(reserved.size, 0);
});

test("cancelar antes de finalizar evita el envío de complete y libera la reserva", async () => {
  const controller = new AbortController();
  const { upload, reserved, calls } = setupUpload({
    sendChunk(xhr) {
      xhr.status = 200;
      xhr.responseText = JSON.stringify({ received_bytes: 9 });
      xhr.onload();
      controller.abort();
    },
  });

  await assert.rejects(upload({ signal: controller.signal }), /Subida cancelada/);

  assert.deepEqual(calls.complete, []);
  assert.deepEqual(calls.abort, ["1"]);
  assert.equal(reserved.size, 0);
});

test("una denegación definitiva antes de publicar libera la reserva", async () => {
  const { upload, reserved, calls } = setupUpload({
    completeUpload() {
      throw new ApiError(403, "No eres miembro de esta clase");
    },
  });

  await assert.rejects(upload(), /No eres miembro de esta clase/);
  assert.deepEqual(calls.complete, ["1"]);
  assert.deepEqual(calls.abort, ["1"]);
  assert.equal(reserved.size, 0);
});

test("si la finalización sigue siendo incierta, se conserva la sesión", async () => {
  const { upload, reserved, calls } = setupUpload({
    completeUpload() {
      throw new ApiError(409, "La subida no tiene datos en el almacenamiento");
    },
  });

  await assert.rejects(upload(), /no tiene datos/);
  assert.deepEqual(calls.complete, ["1", "1"]);
  assert.deepEqual(calls.abort, []);
  assert.equal(reserved.size, 1);
});
