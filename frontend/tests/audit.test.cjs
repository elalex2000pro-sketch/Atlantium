const assert = require('node:assert/strict');
const test = require('node:test');
const { instrument } = require('./audit/inventory.cjs');
const { summarize, routeName, routeCoverage } = require('./audit/report.cjs');

test('el inventario mantiene el origen JSX y evita contar dos veces Button asChild', () => {
  const source = [
    '<div>',
    '  <Button asChild><Link href="/">Inicio</Link></Button>',
    '  <input type="hidden" value="ignorado" />',
    '  <motion.button aria-label="Enviar" onClick={save}><Icon/></motion.button>',
    '  <form onSubmit={submit}><Input placeholder="Nombre" /></form>',
    '  <div role="button" onClick={open}>{name}</div>',
    '</div>',
  ].join('\n');
  const controls = [];
  const marked = instrument(source, 'app/page.tsx', controls);
  assert.deepEqual(controls.map(c => [c.line, c.type, c.label]), [
    [2, 'Link', 'Inicio'], [4, 'button', 'Enviar'], [5, 'form', ''],
    [5, 'Input', 'Nombre'], [6, 'button', ''],
  ]);
  assert.equal(marked.replace(/ data-pilot-control="\d+"/g, ''), source);
  assert.equal((marked.match(/data-pilot-control/g) || []).length, controls.length);
  assert.ok(!JSON.stringify(controls).includes('ignorado'));
});

test('la cobertura distingue controles, estados, rutas y series sin sumar duplicados', () => {
  const inventory = { routes: ['/', '/documents'], controls: [{ id: 0 }, { id: 1 }, { id: 2 }, { id: 3 }] };
  const rows = summarize(inventory, {
    smoke: [{ route: '/', entries: [[0, 3], [0, 2], [1, 2], [2, 1]] }],
    pilot: [{ route: '/documents', entries: [[0, 1], [1, 1]] }],
  });
  assert.deepEqual(rows.map(row => row.state), ['Activado', 'Visible sin activar', 'Deshabilitado', 'Sin observar']);
  assert.deepEqual(rows[0].evidence, { 'smoke · /': 3, 'pilot · /documents': 1 });
  assert.throws(() => summarize(inventory, { test: [{ route: '/otra', entries: [] }] }));
  assert.throws(() => summarize(inventory, { test: [{ route: '/', entries: [[99, 2]] }] }));
});

test('la barra de herramientas conserva la identidad de cada uso del botón', () => {
  const controls = [];
  const code = [
    'function ToolButton({label}) { return <button aria-label={label} /> }',
    'function View() { return <><ToolButton label="Imprimir" /><ToolButton label="Copiar" /></> }',
  ].join('\n');
  const marked = instrument(code, 'components/office/view.tsx', controls);
  assert.equal(controls.length, 2);
  assert.deepEqual(controls.map(c => c.label), ['Imprimir', 'Copiar']);
  assert.ok(marked.includes('data-pilot-control={arguments[0]["data-pilot-control"]}'));
  const typed = instrument('<SegmentedControl<Filter> ariaLabel="Filtrar" />', 'app/page.tsx', []);
  assert.equal(typed, '<SegmentedControl<Filter> data-pilot-control="0" ariaLabel="Filtrar" />');
});

test('una interacción aislada no acredita efectos ni oculta fallos de otra ruta', () => {
  const inventory = { routes: ['/', '/documents'], controls: [{ id: 0 }, { id: 1 }, { id: 2 }, { id: 3 }] };
  const rows = summarize(inventory, {
    smoke: [{ route: '/', entries: [[0, 3], [1, 2], [2, 1]] }],
    pilot: [{ route: '/documents', entries: [[0, 3], [1, 3]] }],
  }, { smoke: 'superada', pilot: 'fallida' }, [
    { id: 0, route: '/documents', status: 'fallida', reason: 'Error al abrir' },
  ]);
  assert.deepEqual(rows.map(row => row.status), ['fallida', 'pendiente', 'bloqueada', 'pendiente']);
  assert.equal(rows[0].byRoute['/'].status, 'superada');
  assert.equal(rows[0].byRoute['/documents'].reason, 'Error al abrir');
  assert.equal(rows[1].byRoute['/'].state, 'Visible sin activar');
  const nav = routeCoverage(inventory.routes, rows, [
    { routes: ['/'], suite: 'smoke', status: 'superada' },
  ]);
  assert.equal(nav[0].status, 'superada');
  assert.equal(nav[1].status, 'pendiente');
});

test('el informe descarta rutas ajenas, identificadores, consultas y fragmentos', () => {
  const routes = ['/', '/office/[id]', '/documents'];
  assert.equal(routeName('/office/123?name=secreto', routes), '/office/[id]');
  assert.equal(routeName('/documents#privado', routes), '/documents');
  assert.equal(routeName('/documents?notebook=otro', routes), '/documents');
  assert.equal(routeName('/otra', routes), null);
});

test('un fallo tras navegar desde about:blank invalida el resultado de la ruta de destino', t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'audit-route-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'pilot', 'pilot'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'pilot', 'pilot', 'checks.json'), JSON.stringify([
    { label: 'Abrir', start: '/documents', end: '/documents', status: 'superada' },
    { label: 'Calculadora', start: 'blank', end: '/documents', status: 'fallida' },
  ]));
  const routes = ['/documents'];
  const checks = require('./audit/report.cjs').readChecks(dir, routes, { pilot: 'fallida' });
  assert.equal(routeCoverage(routes, [], checks)[0].status, 'fallida');
});
