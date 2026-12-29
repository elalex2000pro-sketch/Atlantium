/* npm run test:audit. No despliega ni utiliza la API de producción. */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { frontend, local, build } = require('./build.cjs');
const { report } = require('./report.cjs');

const { suites } = require('./suites.cjs');

function run(dir, selected = Object.keys(suites)) {
  const statusFile = path.join(dir, 'suites.json');
  const status = fs.existsSync(statusFile) ? JSON.parse(fs.readFileSync(statusFile, 'utf8'))
    : Object.fromEntries(Object.keys(suites).map(name => [name, 'pendiente']));
  for (const name of selected) {
    if (!Object.hasOwn(suites, name)) throw new Error('Recorrido desconocido: ' + name);
    const output = path.join(dir, name);
    if (fs.existsSync(output)) fs.renameSync(output, output + '.previous-' + Date.now());
    fs.mkdirSync(output);
    const [file, ...args] = suites[name];
    console.log('Prueba:', name);
    status[name] = 'en curso';
    fs.writeFileSync(statusFile, JSON.stringify(status, null, 2));
    const child = spawnSync(process.execPath, [path.join('tests', file), ...args], {
      cwd: frontend, stdio: 'inherit',
      env: {
        ...process.env, ...local, SMOKE_AUDIT_DIR: dir, SMOKE_OUTPUT: output,
        ADMIN_SCREENSHOTS: output, STORAGE_E2E_OUTPUT: output,
        CHAT_TEST_API: local.SMOKE_API, CHAT_TEST_WEB: local.SMOKE_WEB,
        CHAT_TEST_OUTPUT: output, TIMETABLE_OUTPUT: output, REVIEW_OUTPUT: output, OFFICE_TRACE_OUTPUT: output,
      },
    });
    const log = path.join(output, 'controls.ndjson');
    const captured = fs.existsSync(log) && fs.statSync(log).size > 0;
    status[name] = child.status === 77 ? 'bloqueada' : child.status === 0 && captured ? 'superada' : 'fallida';
    fs.writeFileSync(statusFile, JSON.stringify(status, null, 2));
    report(dir);
    if (child.error) throw child.error;
    if (child.signal) break;
  }
  if (selected.some(name => status[name] !== 'superada')) process.exitCode = 1;
}

if (require.main === module) run(build());
module.exports = { run };
