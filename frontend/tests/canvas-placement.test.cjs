const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../src/lib/canvas-placement.ts'), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const placement = {};
vm.runInNewContext(code, { exports: placement });

const note = { width: 240, height: 156 };
const viewport = { x: 30, y: -80, width: 1020, height: 570 };

test('Pizarra vacía centrada en las coordenadas del lienzo', () => {
  const pos = placement.findCanvasSlot([], note, viewport);
  assert.equal(pos.x + note.width / 2, viewport.x + viewport.width / 2);
  assert.equal(pos.y + note.height / 2, viewport.y + viewport.height / 2);
});

test('Aprovecha el hueco visible, incluso si hay una imagen alta', () => {
  const tall = { x: 365, y: -100, width: 220, height: 600 };
  const pos = placement.findCanvasSlot([tall], note, viewport);
  assert.ok(pos.x >= viewport.x && pos.x + note.width <= viewport.x + viewport.width);
  assert.ok(pos.y >= viewport.y && pos.y + note.height <= viewport.y + viewport.height);
  assert.ok(pos.x > tall.x + tall.width || pos.x + note.width < tall.x);
});

test('Crear en serie no apila notas ni desplaza los contenidos anteriores', () => {
  for (const width of [280, 770, 1250]) {
    const view = { x: -40, y: -110, width, height: 350 };
    const occupied = [];
    for (let i = 0; i < 80; i++) {
      const size = i % 4 ? note : { width: 220, height: 260 };
      const pos = placement.findCanvasSlot(occupied, size, view);
      for (const rect of occupied) {
        assert.ok(pos.x >= rect.x + rect.width + 20 || pos.x + size.width + 20 <= rect.x ||
          pos.y >= rect.y + rect.height + 20 || pos.y + size.height + 20 <= rect.y);
      }
      occupied.push(Object.freeze({ ...pos, ...size }));
    }
  }
});

test('Revelar una nota mueve solo lo necesario sin cambiar un zoom que ya cabe', () => {
  const screen = { width: 330, height: 420 };
  const visible = { x: 40, y: 30, ...note };
  const view = { x: 0, y: 0, zoom: 1 };
  assert.equal(placement.revealCanvasItem(view, screen, visible), null);
  const added = { ...visible, y: 590 };
  const adjusted = placement.revealCanvasItem(view, screen, added);
  assert.equal(adjusted.zoom, 1);
  assert.equal(adjusted.x, 0);
  assert.ok(adjusted.y + added.y + added.height < screen.height);
  assert.ok(adjusted.y + added.y >= 0);
});

test('Un zoom manual grande se reduce solo lo justo para que la nueva nota quepa', () => {
  const screen = { width: 274, height: 340 };
  const pos = { x: -410, y: 50, ...note };
  const view = placement.revealCanvasItem({ x: 35, y: 40, zoom: 2.5 }, screen, pos);
  assert.ok(view.zoom >= 0.9 && view.zoom <= 1.1);
  assert.ok(view.x + pos.x * view.zoom >= 0);
  assert.ok(view.x + (pos.x + note.width) * view.zoom <= screen.width);
});
