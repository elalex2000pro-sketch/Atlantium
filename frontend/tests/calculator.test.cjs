const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/lib/calculator.ts'), 'utf8');
const lib = {};
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, { exports: lib });
const { evaluateExpression: calculate, formatNumber, CalcError } = lib;

test('el resultado del historial se puede volver a usar en notación científica', () => {
  for (const n of [0, -0.5, 1e-8, -3.2e-20, 1e12, 1.5e25]) {
    assert.equal(calculate(formatNumber(n)), n);
  }
  assert.equal(calculate('1.2e-3 + 3e+2'), 300.0012);
  assert.equal(calculate('2*e'), 2 * Math.E);
  assert.equal(calculate('1,5 × 4'), 6);
});

test('la calculadora respeta la prioridad de las potencias, porcentajes y Ans', () => {
  assert.equal(calculate('2^3^2'), 512);
  assert.equal(calculate('-2^2'), -4);
  assert.equal(calculate('2^-3'), 0.125);
  assert.equal(calculate('ans*(50%+25%)', 'deg', 12), 9);
  assert.equal(calculate('sqrt(9) + log(100) - ln(e)'), 4);
});

test('los giros de un cuarto de vuelta son exactos y la tangente indefinida se avisa', () => {
  assert.equal(calculate('cos(90)'), 0);
  assert.equal(calculate('sin(-180)'), 0);
  assert.equal(calculate('sin(3*pi/2)', 'rad'), -1);
  assert.equal(calculate('tan(180)'), 0);
  assert.throws(() => calculate('tan(-90)'), /tangente/);
  assert.throws(() => calculate('tan(pi/2)', 'rad'), /tangente/);
  assert.ok(calculate('tan(89.9999)') > 10000);
});

test('las operaciones inválidas muestran errores y no producen resultados reutilizables', () => {
  for (const value of ['2/0','sqrt(-1)','1..5','1.2,3','3*','4e-','cos(','constructor(1)','2+()','log(0)']) {
    assert.throws(() => calculate(value), CalcError, value);
  }
});
