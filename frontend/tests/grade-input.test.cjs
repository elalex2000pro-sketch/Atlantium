const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/lib/grade-input.ts'), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const grades = {};
vm.runInNewContext(code, { exports: grades });

test('Puntuaciones y pesos con coma o punto, incluido el cero', () => {
  for (const score of ['8,5', ' 8.50 ', '08,50']) {
    const result = grades.gradeNumbers(score, '20,0', '35.5');
    assert.equal(result.score, 8.5);
    assert.equal(result.max_score, 20);
    assert.equal(result.weight, 35.5);
  }
  assert.equal(grades.gradeNumbers(',5', '1', '0').score, 0.5);
  assert.equal(grades.gradeNumbers('0', '1', '0').weight, 0);
  assert.equal(grades.gradeNumbers('0', '1', '').score, 0);
  assert.equal(grades.gradeNumbers('', '1', '').score, null);
  assert.equal(grades.gradeNumbers(' ', '1', '').weight, null);
});

test('Nunca equipara un número inválido a una calificación en blanco', () => {
  for (const input of ['8,3.4', '—', '5,', '0x8', '1e1', '1 0', '-1', 'NaN', 'Infinity', '9'.repeat(320)]) {
    assert.ok(grades.gradeNumbers(input, '10', '').error);
    assert.ok(grades.gradeNumbers('8', input, '').error);
    assert.ok(grades.gradeNumbers('8', '10', input).error);
  }
  assert.ok(grades.gradeNumbers('11', '10', '').error);
  assert.ok(grades.gradeNumbers('5', '0', '').error);
  assert.ok(grades.gradeNumbers('5', '', '').error);
  assert.ok(grades.gradeNumbers('5', '10', '100,1', true).error);
  assert.equal(grades.gradeNumbers('5', '10', '110').weight, 110);
});

test('Editar un campo no reenvía puntuación, grupo ni comentarios heredados', () => {
  const before = { title: 'Trabajo', notes: 'Tema 1', weight: 20, score: 0, unit: null };
  assert.deepEqual({ ...grades.gradeChanges(before, { title: 'Trabajo', notes: 'Tema 2', score: 0, unit: null }) },
    { notes: 'Tema 2' });
  assert.deepEqual({ ...grades.gradeChanges(before, { score: null, weight: 0 }) }, { score: null, weight: 0 });
  assert.deepEqual({ ...grades.gradeChanges(before, { trimester: null }) }, {});
});
