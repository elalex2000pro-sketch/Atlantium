const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { test } = require("node:test");

const source = fs.readFileSync(path.join(__dirname, "../src/lib/grade-target.ts"), "utf8");
const exported = {};
vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  { exports: exported },
);
const { gradeTarget, targetNumber } = exported;
const row = (percentage, weight = null) => ({ percentage, weight });
const old = [row(80, 40), row(60, 20), row(null, 40)];

test("normaliza escalas y no cuenta dos veces el examen pendiente", () => {
  const result = gradeTarget(old, 8, 20, 40);
  assert.equal(result.required, 18);
  assert.equal(result.best, 8.4);
  assert.equal(result.projected, 8);
  assert.equal(result.method, "weighted");
  assert.equal(result.count, 2);
  assert.equal(gradeTarget(old, 5, 20, 40).required, 3);
  assert.equal(gradeTarget(old, 8, 10, 4).required, null);
  assert.equal(gradeTarget(old, 8.4, 20, 40).required, 20);
});

test("pesos relativos, peso cero y cambio a media simple si falta algún peso", () => {
  assert.equal(gradeTarget([row(80, 1)], 7, 10, 2).required, 6.5);
  assert.equal(gradeTarget([row(80, 1)], 7, 10, 0).method, "ignored");
  assert.equal(gradeTarget([row(80, 1)], 9, 10, 0).required, null);
  assert.equal(gradeTarget([row(80, 1)], 7, 10, 0).required, 0);
  assert.equal(gradeTarget([row(80, 0)], 7, 10, 0).required, 6);
  assert.equal(gradeTarget([row(80, 0)], 7, 10, 1).required, 7);
  assert.equal(gradeTarget(old, 7, 10, null).required, 7);
  assert.equal(gradeTarget([row(50), row(80, 3)], 7, 10, 1).required, 8);
  assert.equal(gradeTarget([row(50), row(80, 3)], 7, 10, 1).method, "simple");
});

test("una calificación cero cuenta, una pendiente no y se distinguen los objetivos ya cubiertos e imposibles", () => {
  assert.equal(gradeTarget([row(0), row(null)], 5, 10, null).required, 10);
  assert.equal(gradeTarget([row(0)], 6, 10, null).required, null);
  assert.equal(gradeTarget([row(null)], 5, 20, null).required, 10);
  assert.equal(gradeTarget([], 5, 10, 0).required, 5);
  assert.equal(gradeTarget(old, 4, 20, 40).required, 0);
  assert.equal(gradeTarget(old, 8.5, 20, 40).required, null);
});

test("redondea al alza sin depender de un empate favorable en la media", () => {
  assert.equal(gradeTarget([], 5.01, 3, null).required, 1.51);
  assert.equal(gradeTarget([], 10, 7.5, null).required, 7.5);
  assert.equal(gradeTarget([row(66.67)], 7.5, 10, null).required, 8.34);
  assert.equal(gradeTarget([], 8.25, 20, 2.5).required, 16.5);
  assert.equal(gradeTarget([row(60), row(80)], 7.5, 10, null).required, 8.5);
  assert.equal(gradeTarget([row(2.2), row(82.9), row(71.1)], 4.13, 100, null).required, 9);
  assert.equal(gradeTarget([], 5, 1000, null).required, 500);
});

test("rechaza campos incompletos, valores no finitos y rangos inválidos sin inventar una media", () => {
  assert.equal(targetNumber(" ,5 "), 0.5);
  assert.equal(targetNumber("8,25"), 8.25);
  assert.equal(targetNumber("8.25"), 8.25);
  assert.equal(targetNumber("  "), null);
  for (const invalid of ["8,2,2", "-2", "1e2", "0x10", "50%", "2 4", "8,", "Infinity"]) {
    assert.ok(Number.isNaN(targetNumber(invalid)));
  }
  for (const invalid of [NaN, Infinity, -1, 10.01]) assert.equal(gradeTarget(old, invalid, 10, 30), null);
  for (const invalid of [NaN, Infinity, 0, -1, 1e20]) assert.equal(gradeTarget(old, 7, invalid, 30), null);
  assert.equal(gradeTarget(old, 7, 10, -1), null);
  assert.equal(gradeTarget([row(NaN)], 7, 10, null), null);
});
