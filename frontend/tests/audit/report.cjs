const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { labels } = require('./suites.cjs');

const states = ['Sin observar', 'Deshabilitado', 'Visible sin activar', 'Activado'];
const outcomes = ['superada', 'fallida', 'bloqueada', 'pendiente'];

function routeName(value, routes) {
  // Descartar búsquedas, fragmentos e identificadores de los datos de prueba.
  const route = String(value || '').split(/[?#]/, 1)[0].replace(/^\/(office|library|classes)\/[^/]+$/, '/$1/[id]');
  return routes.includes(route) ? route : null;
}

function classify(evidence, results, steps) {
  const level = Math.max(0, ...evidence.map(([, n]) => n));
  const activation = evidence.some(([key, n]) => n === 3 && results[key.split(' · ')[0]] === 'superada');
  const failure = steps.find(step => step.status === 'fallida');
  const blocked = steps.find(step => step.status === 'bloqueada');
  let status = 'pendiente', reason = 'Sin observar en estos recorridos';
  if (failure) {
    status = 'fallida';
    reason = failure.reason;
  } else if (activation || steps.some(step => step.status === 'superada')) {
    status = 'superada';
    reason = activation ? 'Activación en un recorrido superado' : 'Activación comprobada en la exploración';
  } else if (level === 3) {
    reason = 'Interacción registrada en un recorrido sin completar';
  } else if (blocked || level === 1) {
    status = 'bloqueada';
    reason = blocked?.reason || 'Solo se encontró deshabilitado';
  } else if (level === 2) {
    reason = 'Visible sin interacción registrada';
  }
  return { state: states[level], status, reason };
}

function summarize(inventory, suites, results = {}, steps = []) {
  const rows = inventory.controls.map(control => ({ ...control, evidence: {}, attempts: [] }));
  for (const [suite, events] of Object.entries(suites)) {
    for (const { route, entries } of events) {
      assert.ok(inventory.routes.includes(route), 'Ruta ajena al inventario');
      for (const [id, level] of entries) {
        const row = rows[id];
        assert.ok(row && Number.isInteger(id) && [1, 2, 3].includes(level));
        const key = suite + ' · ' + route;
        row.evidence[key] = Math.max(row.evidence[key] || 0, level);
      }
    }
  }
  for (const step of steps) {
    assert.ok(Number.isInteger(step.id) && rows[step.id] && inventory.routes.includes(step.route));
    assert.ok(outcomes.includes(step.status));
    rows[step.id].attempts.push(step);
  }
  for (const row of rows) {
    const evidence = Object.entries(row.evidence);
    Object.assign(row, classify(evidence, results, row.attempts));
    if (row.imported === false && !evidence.length && !row.attempts.length) {
      row.reason = 'Sin importación detectada desde las rutas. Revisar si sigue en uso.';
    }
    const routes = new Set([...evidence.map(([key]) => key.split(' · ')[1]), ...row.attempts.map(step => step.route)]);
    row.byRoute = Object.fromEntries([...routes].map(route => [
      route, classify(evidence.filter(([key]) => key.endsWith(' · ' + route)), results,
        row.attempts.filter(step => step.route === route)),
    ]));
  }
  return rows;
}

function readChecks(dir, routes, results) {
  const checks = [];
  function read(suite, file) {
    const src = path.join(dir, suite, file);
    if (!results[suite] || !fs.existsSync(src)) return [];
    return [JSON.parse(fs.readFileSync(src, 'utf8'))].flat();
  }
  for (const item of [...read('smoke', 'report.json'), ...read('smoke', 'guest.json')]) {
    const route = routeName(item.route, routes);
    if (!route) continue;
    const label = route === '/login' ? 'Cambiar entre registro y acceso' : 'Abrir ' + route;
    checks.push({ suite: 'smoke', routes: [route], label: label + ' · ' + item.viewport, status: item.ok ? 'superada' : 'fallida' });
  }
  if (results.admin === 'superada') {
    checks.push({ suite: 'admin', routes: ['/admin'], label: 'Acceso de alumnado y administración · 390 y 1440', status: 'superada' });
  }
  for (const { label, status, start, end } of read('pilot', 'pilot/checks.json')) {
    const visited = [start, end].map(value => routeName(value, routes)).filter(Boolean);
    checks.push({ suite: 'pilot', routes: [...new Set(visited)], label, status });
  }
  for (const item of read('planner', 'report.json')) {
    checks.push({
      suite: 'planner', routes: ['/planner'], label: item.name + ' · ' + item.viewport,
      status: item.status === 'passed' ? 'superada' : item.status === 'pending' ? 'pendiente' : 'fallida',
    });
  }
  for (const item of read('timetable-mobile', 'after/results.json')) {
    const [width, page] = item.key.split('-');
    const route = routeName('/' + page, routes);
    if (route) checks.push({
      suite: 'timetable-mobile', routes: [route], label: 'Editar y recargar horario · ' + route + ' · ' + width,
      status: item.status === 'passed' ? 'superada' : 'fallida',
    });
  }
  return checks;
}

function routeCoverage(routes, rows, checks) {
  return routes.map(route => {
    const observed = rows.filter(row => row.byRoute[route]);
    const visits = checks.filter(check => check.routes.includes(route));
    return {
      route, observed: observed.length,
      activated: observed.filter(row => row.byRoute[route].state === 'Activado').length,
      series: [...new Set(visits.map(v => v.suite))],
      passed: visits.filter(v => v.status === 'superada').length,
      status: visits.some(v => v.status === 'fallida') ? 'fallida'
        : visits.length && visits.every(v => v.status === 'superada') ? 'superada' : 'pendiente',
    };
  });
}

function report(dir) {
  const read = file => JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
  const inventory = read('inventory.json');
  const results = read('suites.json');
  const suites = {};
  for (const name of Object.keys(results)) {
    const file = path.join(dir, name, 'controls.ndjson');
    if (!fs.existsSync(file)) continue;
    const lines = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean);
    suites[name] = lines.map(line => JSON.parse(line));
  }
  const attempts = path.join('explore', 'attempts.json');
  const steps = fs.existsSync(path.join(dir, attempts)) ? read(attempts) : [];
  const rows = summarize(inventory, suites, results, steps);
  const counts = Object.fromEntries(states.map(s => [s, rows.filter(r => r.state === s).length]));
  const totals = Object.fromEntries(outcomes.map(s => [s, rows.filter(r => r.status === s).length]));
  const checks = readChecks(dir, inventory.routes, results);
  const navigation = routeCoverage(inventory.routes, rows, checks);
  const data = { routes: inventory.routes, counts, totals, labels, results, checks, navigation, rows };
  fs.writeFileSync(path.join(dir, 'coverage.json'), JSON.stringify(data, null, 2));
  const html = fs.readFileSync(path.join(__dirname, 'report.html'), 'utf8');
  fs.writeFileSync(path.join(dir, 'auditoria.html'), html.replace('/*AUDIT_DATA*/', () =>
    JSON.stringify(data).replaceAll('<', '\\u003c')));
  console.log(counts, path.join(dir, 'auditoria.html'));
  return data;
}

if (require.main === module) report(process.argv[2]);
module.exports = { summarize, report, routeName, routeCoverage, readChecks };
