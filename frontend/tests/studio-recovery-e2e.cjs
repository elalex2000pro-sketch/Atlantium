/* Materiales históricos y recuperación contra la API SQLite aislada.
 * Se ejecuta contra servidores aislados (chat_test_server + Next.js dev/start).
 */
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const JSZip = require('jszip');

const API = process.env.SMOKE_API || 'http://127.0.0.1:8000';
const WEB = process.env.SMOKE_WEB || 'http://localhost:3000';
const FRONTEND = path.resolve(__dirname, '..');
const ROOT = path.resolve(FRONTEND, '..');
const servers = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, label, timeout = 90000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(200);
  }
  throw new Error('Timeout: ' + label);
}

async function freePort(url) {
  const port = Number(new URL(url).port || 80);
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', () => reject(new Error(`Port ${port} occupied`)));
    probe.listen(port, () => probe.close(resolve));
  });
}

function start(command, args, cwd, env) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const entry = { child, log: '' };
  servers.push(entry);
  const collect = (d) => { entry.log = (entry.log + d).slice(-12000); };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  return entry;
}

async function request(route, token, method = 'GET', data) {
  const res = await fetch(API + '/api/v1' + route, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      'Content-Type': 'application/json',
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  assert.ok(res.ok, `${route}: ${res.status} ${res.ok ? '' : await res.text()}`);
  return res.status === 204 ? null : res.json();
}

async function main() {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'atlantium-studio-recovery-'));
  await freePort(API);
  await freePort(WEB);

  const python =
    process.env.SMOKE_PYTHON ||
    (process.platform === 'win32' ? path.join(ROOT, '.venv311', 'Scripts', 'python.exe') : 'python3');
  const apiServer = start(
    python,
    ['-m', 'uvicorn', 'chat_test_server:app', '--app-dir', 'tests', '--host', '0.0.0.0', '--port', new URL(API).port],
    path.join(ROOT, 'backend'),
    { AUTOPILOT_TEST_DIR: path.join(output, 'database'), DEBUG: 'false' },
  );
  await until(async () => {
    if (apiServer.child.exitCode !== null) throw new Error(apiServer.log);
    try { return (await fetch(API + '/health')).ok; } catch { return false; }
  }, 'API startup');

  start(
    process.execPath,
    [require.resolve('next/dist/bin/next'), 'dev', '-p', new URL(WEB).port],
    FRONTEND,
    { NEXT_PUBLIC_API_URL: API, NEXT_TELEMETRY_DISABLED: '1' },
  );
  await until(async () => {
    try { return (await fetch(WEB + '/login')).ok; } catch { return false; }
  }, 'web startup', 180000);

  const channel = process.env.SMOKE_BROWSER_CHANNEL || 'chrome';
  const browser = await chromium.launch({
    headless: true,
    ...(channel === 'chromium' ? {} : { channel }),
  });

  try {
    assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test');

    async function register(name) {
      const session = await request('/auth/register', null, 'POST', {
        email: name.toLowerCase().replaceAll(' ', '-') + '-' + randomUUID() + '@example.com',
        password: 'RecoveryUser123',
        full_name: name,
      });
      return { token: session.access_token, user: await request('/auth/me', session.access_token) };
    }

    const alice = await register('Alice Archive');
    const bob = await register('Bob Archive');
    const upload = new FormData();
    upload.set('file', new Blob(['%PDF-1.4\n%%EOF\n'], { type: 'application/pdf' }), 'historico.pdf');
    const pdfResponse = await fetch(API + '/api/v1/files', {
      method: 'POST', body: upload, headers: { Authorization: 'Bearer ' + alice.token },
    });
    assert.equal(pdfResponse.status, 201);
    const pdf = await pdfResponse.json();

    const task = await request('/tasks', alice.token, 'POST', { title: 'Tarea sintética pendiente' });
    const expiredTask = await request('/tasks', alice.token, 'POST', { title: 'Tarea sintética caducada' });
    const rejectedTask = await request('/tasks', alice.token, 'POST', { title: 'Tarea sintética rechazada' });
    const hex = (id) => id.replaceAll('-', '');
    const sqlDate = (time) => new Date(time).toISOString().replace('T', ' ').replace('Z', '');
    const now = Date.now();
    const db = new DatabaseSync(path.join(output, 'database', 'chat.sqlite'));
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
    const insertMaterial = db.prepare(
      'INSERT INTO ai_outputs (id,user_id,output_document_id,kind,title,content,source,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    );
    insertMaterial.run(hex(randomUUID()), hex(alice.user.id), hex(pdf.id), 'summary',
      'Resumen con PDF', 'Lectura académica desde el archivo.', 'heuristic', sqlDate(now), sqlDate(now));
    const mapId = randomUUID();
    insertMaterial.run(hex(mapId), hex(alice.user.id), null, 'mindmap',
      'Mapa sin PDF', JSON.stringify({ center: 'Concepto principal', branches: [{ title: 'Detalle', children: ['Idea recuperada'] }] }),
      'heuristic', sqlDate(now), sqlDate(now));

    function seedProposal(target, time) {
      const replyId = hex(randomUUID());
      const requestId = randomUUID();
      const proposalId = randomUUID();
      db.prepare('INSERT INTO assistant_messages (id,user_id,role,content,source,attachments,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(replyId, hex(alice.user.id), 'assistant', 'Propuesta académica histórica', 'ai', '[]', sqlDate(time), sqlDate(time));
      db.prepare('INSERT INTO assistant_operations (user_id,request_id,fingerprint,started_at,state,effects,reply_id,proposal_id,tool,target_id) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(hex(alice.user.id), hex(requestId), 'a'.repeat(64), sqlDate(time), 'completed', '[]', replyId, hex(proposalId), 'delete_task', hex(target.id));
      return { requestId, proposalId };
    }
    const pending = seedProposal(task, now);
    const expired = seedProposal(expiredTask, now - 21 * 60 * 1000);
    const rejected = seedProposal(rejectedTask, now);
    db.close();

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.addInitScript(({ token, user, other }) => {
      if (!localStorage.getItem('autopilot_token')) {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(other));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        for (const id of [user.id, other.id]) {
          localStorage.setItem('autopilot:cookie-outfit:' + id, 'outfit');
          localStorage.setItem('autopilot:cookie-notified-level:' + id, '2');
          sessionStorage.setItem('atlantium:cookie-welcome:' + id, '1');
        }
        localStorage.setItem('autopilot:gamification:' + user.id, '{"xp":25}');
      }
    }, { ...alice, other: bob.user });
    const readCookieKeys = (id) => page.evaluate((uid) => [
      localStorage.getItem('autopilot:cookie-outfit:' + uid),
      localStorage.getItem('autopilot:cookie-notified-level:' + uid),
      sessionStorage.getItem('atlantium:cookie-welcome:' + uid),
    ], id);
    let writes = 0;
    let operationReads = 0;
    let lostResponse = true;
    await page.route('**/api/v1/assistant/operations/*', async (route) => {
      operationReads++;
      await route.continue();
    });
    await page.route('**/api/v1/assistant/chat', async (route) => {
      throw new Error('La recuperación no debe reenviar el chat: ' + route.request().method());
    });
    await page.route('**/api/v1/assistant/confirm', async (route) => {
      writes++;
      if (lostResponse) {
        lostResponse = false;
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        await route.abort();
      } else {
        await route.continue();
      }
    });

    await page.goto(WEB + '/files#materiales-anteriores');
    await until(async () => (await readCookieKeys(alice.user.id)).every((value) => value === null),
      'limpieza de Cookie para el perfil validado');
    assert.deepEqual(await readCookieKeys(bob.user.id), ['outfit', '2', '1']);
    assert.equal(await page.evaluate((id) => JSON.parse(localStorage.getItem('autopilot:gamification:' + id)).xp,
      alice.user.id), 25);
    await page.getByText('Resumen con PDF', { exact: false }).click();
    await page.getByText('Lectura académica desde el archivo.').waitFor();
    const summary = page.locator('details').filter({ has: page.locator('summary').getByText('Resumen con PDF', { exact: false }) }).last();
    const [downloadPdf] = await Promise.all([
      page.waitForEvent('download'), summary.getByRole('button', { name: 'Descargar PDF' }).click(),
    ]);
    assert.match(await fs.readFile(await downloadPdf.path(), 'utf8'), /^%PDF/);

    await page.getByText('Mapa sin PDF', { exact: false }).click();
    await page.getByText('Idea recuperada', { exact: false }).waitFor();
    const map = page.locator('details').filter({ has: page.locator('summary').getByText('Mapa sin PDF', { exact: false }) }).last();
    assert.equal(await map.getByRole('button', { name: 'Descargar PDF' }).count(), 0);
    const [word] = await Promise.all([
      page.waitForEvent('download'), map.getByRole('button', { name: 'Exportar a Word' }).click(),
    ]);
    const docx = await JSZip.loadAsync(await fs.readFile(await word.path()));
    assert.match(await docx.file('word/document.xml').async('string'), /Idea recuperada/);
    const [json] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar historial JSON' }).click(),
    ]);
    assert.ok(JSON.parse(await fs.readFile(await json.path(), 'utf8')).messages.some(
      (message) => message.content === 'Propuesta académica histórica',
    ));

    await page.addInitScript((uid) => {
      if (!sessionStorage.getItem('test-cookie-blocked')) return;
      const removeItem = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (key) {
        if (key === 'autopilot:cookie-outfit:' + uid) throw new DOMException('Denied', 'SecurityError');
        return removeItem.call(this, key);
      };
    }, alice.user.id);
    await page.evaluate((uid) => {
      sessionStorage.setItem('test-cookie-blocked', '1');
      localStorage.setItem('autopilot:cookie-outfit:' + uid, 'blocked');
      localStorage.setItem('autopilot:cookie-notified-level:' + uid, '2');
      sessionStorage.setItem('atlantium:cookie-welcome:' + uid, '1');
    }, alice.user.id);
    await page.reload();
    await page.getByText('Resumen con PDF', { exact: false }).waitFor();
    await until(async () => (await readCookieKeys(alice.user.id))[1] === null, 'limpieza con almacenamiento bloqueado');
    assert.deepEqual(await readCookieKeys(alice.user.id), ['blocked', null, null]);
    await page.evaluate(() => sessionStorage.removeItem('test-cookie-blocked'));
    await page.reload();
    await until(async () => (await readCookieKeys(alice.user.id)).every((value) => value === null),
      'reintento idempotente de limpieza');
    assert.deepEqual(await readCookieKeys(bob.user.id), ['outfit', '2', '1']);

    await page.getByText('Resumen con PDF', { exact: false }).click();
    await page.route('**/api/v1/files/' + pdf.id + '/download', (route) => route.fulfill({ status: 503 }));
    await summary.getByRole('button', { name: 'Descargar PDF' }).click();
    await page.getByText('El PDF no está disponible o no se pudo descargar.').waitFor();
    await page.route('**/api/v1/studio/outputs', (route) => route.fulfill({ status: 503 }));
    await page.reload();
    await page.getByText('No se pudieron cargar los materiales anteriores.').waitFor();
    await page.unroute('**/api/v1/studio/outputs');
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await page.getByText('Mapa sin PDF', { exact: false }).waitFor();

    const key = 'atlantium_studio_pending_op:' + alice.user.id;
    const storeOperation = (operation) => page.evaluate(([key, op]) => {
      localStorage.setItem(key, JSON.stringify(op));
    }, [key, { mode: 'chat', documentId: null, startedAt: Date.now(), ...operation }]);
    await storeOperation({ kind: 'chat', requestId: pending.requestId });
    const operationPath = '**/api/v1/assistant/operations/' + pending.requestId;
    const routeMissing = (route) => route.fulfill({ status: 404, json: { detail: 'Not Found' } });
    await page.route(operationPath, routeMissing);
    await page.reload();
    await page.getByText('No se pudo comprobar el resultado.', { exact: false }).waitFor();
    assert.ok(await page.evaluate((key) => localStorage.getItem(key), key));
    await page.unroute(operationPath, routeMissing);
    await page.getByRole('button', { name: 'Consultar estado' }).click();
    await page.getByText('Eliminar tarea · Tarea sintética pendiente').waitFor();
    assert.equal(writes, 0);
    await page.getByRole('button', { name: 'Confirmar borrado' }).click();
    await page.getByText('No se pudo comprobar el resultado.', { exact: false }).waitFor();
    assert.equal(writes, 1);
    await page.reload();
    await page.getByText('Listo. He eliminado: Tarea sintética pendiente.').waitFor();
    assert.equal(writes, 1);

    await storeOperation({ kind: 'confirm', proposalId: expired.proposalId, approve: null, tool: 'delete_task' });
    await page.reload();
    await page.getByText('La operación ha caducado o ya no está disponible.').waitFor();
    assert.equal(writes, 1);

    await storeOperation({ kind: 'confirm', proposalId: rejected.proposalId, approve: null, tool: 'delete_task' });
    await page.reload();
    await page.getByRole('button', { name: 'Rechazar propuesta' }).click();
    await page.getByText('De acuerdo, no he realizado ningún cambio.').waitFor();
    assert.equal(writes, 2);
    const tasks = await request('/tasks', alice.token);
    assert.ok(!tasks.some((item) => item.id === task.id));
    assert.ok(tasks.some((item) => item.id === expiredTask.id));
    assert.ok(tasks.some((item) => item.id === rejectedTask.id));

    await storeOperation({ kind: 'chat', requestId: pending.requestId });
    const previousReads = operationReads;
    const otherTab = await context.newPage();
    await otherTab.goto(WEB + '/login');
    await otherTab.evaluate(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
    }, bob);
    await page.getByText('Mapa sin PDF', { exact: false }).waitFor({ state: 'detached' });
    await otherTab.close();
    await page.reload();
    await page.getByText('Todavía no hay materiales anteriores.').waitFor();
    assert.equal(operationReads, previousReads);
    assert.ok(await page.evaluate((key) => localStorage.getItem(key), key));
    assert.equal((await fetch(API + '/api/v1/studio/outputs/' + mapId + '/word', {
      headers: { Authorization: 'Bearer ' + bob.token },
    })).status, 404);

    await page.addInitScript(() => {
      const get = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key.startsWith('atlantium_studio_pending_op:')) throw new DOMException('Storage unavailable', 'SecurityError');
        return get.call(this, key);
      };
    });
    await page.reload();
    await page.getByText('No se pudo leer el registro de operaciones de este navegador.').waitFor();
    assert.equal(writes, 2);
    console.log('PASS materiales históricos, PDF/Word/JSON, aislamiento, errores, caducidad y recuperación sin reenvíos');
  } finally {
    await browser.close();
    for (const { child } of servers) child.kill();
    await fs.rm(output, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch((error) => {
  for (const server of servers) {
    if (server.log) console.error(server.log.replace(/([?&]token=)[^\s"'<>]+/g, "$1[REDACTED]"));
    server.child.kill();
  }
  console.error(error);
  process.exitCode = 1;
});
