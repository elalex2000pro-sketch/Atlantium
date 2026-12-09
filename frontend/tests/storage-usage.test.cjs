// Lógica pura de /files: niveles de cuota, avisos, validación previa y ordenación.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function load() {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, '../src/lib/storage-usage.ts'), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { exports, Intl, Date, Infinity, Number, Math, require: () => ({}) });
  return exports;
}

const lib = load();
const MB = 1024 * 1024;
const base = {
  used_bytes: 0, reserved_bytes: 0, available_bytes: 500 * MB, limit_bytes: 500 * MB,
  max_file_bytes: 200 * MB, limiting_scope: 'user', over_quota: false,
  modules: { documents_bytes: 0, chat_bytes: 0, classes_bytes: 0 },
};
const usage = (used, extra = {}) => {
  const reserved = extra.reserved_bytes ?? 0;
  const limit = extra.limit_bytes ?? base.limit_bytes;
  return {
    ...base, used_bytes: used, reserved_bytes: reserved,
    available_bytes: Math.max(0, limit - used - reserved), ...extra,
  };
};

// Estados de cuota: vacía, parcial, 80 %, 95 %, completa y excedida.
assert.equal(lib.quotaLevel(usage(0)), 'ok');
assert.equal(lib.quotaNotice(usage(0)), null);
assert.equal(lib.quotaLevel(usage(250 * MB)), 'ok');
assert.equal(lib.quotaLevel(usage(400 * MB)), 'warn80');
assert.equal(lib.quotaLevel(usage(475 * MB)), 'warn95');
assert.equal(lib.quotaLevel(usage(500 * MB)), 'full');
assert.equal(lib.quotaLevel(usage(600 * MB, { over_quota: true })), 'over');
// Las reservas pendientes cuentan para el umbral.
assert.equal(lib.quotaLevel(usage(300 * MB, { reserved_bytes: 100 * MB })), 'warn80');
// Límite efectivo reducido por el proyecto: sin espacio aunque la cuota personal no se agote.
assert.equal(lib.quotaLevel(usage(100 * MB, { limit_bytes: 100 * MB })), 'full');
assert.match(lib.quotaNotice(usage(100 * MB, { limit_bytes: 100 * MB, limiting_scope: 'project' })).message, /global/);
assert.equal(lib.quotaNotice(usage(400 * MB)).tone, 'info');
assert.equal(lib.quotaNotice(usage(475 * MB)).tone, 'warning');
assert.equal(lib.quotaNotice(usage(600 * MB, { over_quota: true })).tone, 'danger');
assert.match(lib.quotaNotice(usage(600 * MB, { over_quota: true })).message, /100\.0 MB/);

// Porcentajes honestos.
assert.equal(lib.percentLabel(usage(0)), 0);
assert.equal(lib.percentLabel(usage(1)), 1);
assert.equal(lib.percentLabel(usage(250 * MB)), 50);
assert.equal(lib.percentLabel(usage(500 * MB - 1)), 99);
assert.equal(lib.percentLabel(usage(500 * MB)), 100);
assert.equal(lib.percentLabel(usage(600 * MB, { over_quota: true })), 120);
assert.equal(lib.percentLabel(usage(0, { limit_bytes: 0, available_bytes: 0 })), 0);

// Validación previa con límites del servidor, no con cifras fijas.
const file = (size) => ({ name: 'a.pdf', size });
assert.equal(lib.checkUploadFits(file(10 * MB), usage(0)), null);
assert.match(lib.checkUploadFits(file(201 * MB), usage(0)), /supera el límite de 200\.0 MB por archivo/);
assert.match(lib.checkUploadFits(file(201 * MB), usage(0, { max_file_bytes: 3 * MB })), /3\.0 MB/);
assert.match(lib.checkUploadFits(file(60 * MB), usage(450 * MB)), /No hay espacio suficiente.*50\.0 MB/);
assert.match(
  lib.checkUploadFits(file(60 * MB), usage(0, { limit_bytes: 50 * MB, limiting_scope: 'project' })),
  /almacenamiento global/,
);
assert.equal(lib.checkUploadFits(file(50 * MB), usage(450 * MB)), null);
assert.ok(lib.checkUploadFits(file(1), usage(600 * MB, { over_quota: true })));

// Ordenación por nombre, tamaño y fecha, con empates estables.
const doc = (id, filename, size, created_at) => ({ id, filename, size_bytes: size, created_at });
const docs = [
  doc('1', 'apuntes10.pdf', 300, '2026-01-02T00:00:00Z'),
  doc('2', 'Apuntes2.pdf', 100, '2026-03-01T00:00:00Z'),
  doc('3', 'zeta.pdf', 100, '2026-02-01T00:00:00Z'),
];
const ids = (list) => list.map((d) => d.id).join('');
assert.equal(ids(lib.sortFiles(docs, 'name', 'asc')), '213');
assert.equal(ids(lib.sortFiles(docs, 'name', 'desc')), '312');
assert.equal(ids(lib.sortFiles(docs, 'size', 'desc')), '123');
assert.equal(ids(lib.sortFiles(docs, 'size', 'asc')), '231');
assert.equal(ids(lib.sortFiles(docs, 'date', 'desc')), '231');
assert.equal(ids(lib.sortFiles(docs, 'date', 'asc')), '132');
assert.equal(ids(docs), '123', 'no muta el original');

// Formato
assert.equal(lib.formatBytes(0), '0 B');
assert.equal(lib.formatBytes(500 * MB), '500.0 MB');
assert.equal(lib.formatBytes(4096 * MB), '4.00 GB');

console.log('storage-usage: ok');
