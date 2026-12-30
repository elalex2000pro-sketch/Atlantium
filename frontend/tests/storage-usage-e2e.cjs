/* Pruebas E2E de gestión de almacenamiento (ATL-135) contra API SQLite aislada.
 * Cubre: subida/borrado reales, refresco automático, avisos 80/95/100 % en claro/oscuro,
 * cuota global agotada con 0 B, fallo de refreshUsage sin bloqueo con datos antiguos,
 * protección ante subidas simultáneas, aislamiento de sesión y límite en Aulas.
 */
const { launchBrowser, webDirectory } = require('./browser-options.cjs');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');

const API = process.env.SMOKE_API || 'http://127.0.0.1:8000';
const WEB = process.env.SMOKE_WEB || 'http://localhost:3000';
const FRONTEND = path.resolve(__dirname, '..');
const ROOT = path.resolve(FRONTEND, '..');
const NO_START = process.argv.includes('--no-start');
const servers = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const MB = 1024 * 1024;

async function until(check, label, timeout = 90000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(200);
  }
  throw new Error('Timeout: ' + label);
}

function start(command, args, cwd, env) {
  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: 'ignore',
  });
  servers.push(child);
  return child;
}

function stopServers() {
  for (const child of servers) {
    if (!child || child.exitCode !== null) continue;
    try {
      if (process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch {
      // already stopped
    }
  }
}

async function registerAccount(prefix) {
  const id = randomUUID().slice(0, 8);
  const email = `${prefix}-${id}@example.com`;
  const res = await fetch(`${API}/api/v1/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'StoragePassword123', full_name: `${prefix} ${id}` }),
  });
  const raw = await res.text();
  assert.equal(res.status, 201, raw);
  const data = JSON.parse(raw);
  return { token: data.access_token, email };
}

async function openWithToken(context, token, targetPath, theme = 'light') {
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('Encountered two children with the same key')) {
      consoleErrors.push(msg.text());
    }
  });
  await page.addInitScript(
    ({ tok, th }) => {
      // Sembrar solo la primera carga. Una navegación posterior debe respetar
      // el cambio de cuenta, sin volver a inyectar la sesión anterior.
      if (!sessionStorage.getItem('storage-e2e-seeded')) {
        window.localStorage.setItem('autopilot_token', tok);
        sessionStorage.setItem('storage-e2e-seeded', '1');
      }
      window.localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      window.localStorage.setItem('academic-autopilot-theme-v18', th);
      if (th === 'dark') {
        document.documentElement.classList.add('dark');
        document.documentElement.dataset.theme = 'dark';
      } else {
        document.documentElement.classList.remove('dark');
        document.documentElement.dataset.theme = 'light';
      }
    },
    { tok: token, th: theme },
  );
  await page.goto(`${WEB}${targetPath}`, { waitUntil: 'domcontentloaded' });
  return { page, consoleErrors };
}

async function run() {
  const output = process.env.STORAGE_E2E_OUTPUT || (await fs.mkdtemp(path.join(os.tmpdir(), 'atl135-e2e-')));
  await fs.mkdir(output, { recursive: true });
  const dataDir = path.join(output, 'api-data');

  if (!NO_START) {
    const python = process.env.SMOKE_PYTHON || 'python3';
    start(python, ['-m', 'uvicorn', 'chat_test_server:app', '--app-dir', 'tests', '--port', '8000'], path.join(ROOT, 'backend'), {
      AUTOPILOT_TEST_DIR: dataDir,
    });
    start(process.execPath, [require.resolve('next/dist/bin/next'), process.env.SMOKE_WEB_MODE === 'start' ? 'start' : 'dev', '-H', '127.0.0.1', '-p', '3000'], webDirectory, {
      NEXT_PUBLIC_API_URL: API,
      NEXT_TELEMETRY_DISABLED: '1',
    });
    await until(async () => {
      try {
        const res = await fetch(`${API}/health`);
        return res.ok && (await res.json()).environment === 'isolated-chat-test';
      } catch {
        return false;
      }
    }, 'API health');
    await until(async () => {
      try { return (await fetch(`${WEB}/login`)).ok; } catch { return false; }
    }, 'Web ready');
  }

  assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test');
  const browser = await launchBrowser();

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });

    // 1) Subida y eliminación reales en /files con almacenamiento de prueba
    const user1 = await registerAccount('upload');
    const { page, consoleErrors } = await openWithToken(context, user1.token, '/files', 'light');
    await page.getByText('Almacenamiento', { exact: true }).waitFor();
    await page.getByText('0 B de 200.0 MB').waitFor();
    assert.equal(await page.getByText('20 GB').count(), 0, 'No debe aparecer 20 GB en /files');

    const tmpFile = path.join(output, 'apuntes-prueba.txt');
    await fs.writeFile(tmpFile, Buffer.alloc(12 * 1024, 'a'));
    await page.locator('input[type="file"]').setInputFiles(tmpFile);
    await page.getByText('apuntes-prueba.txt').waitFor({ timeout: 20000 });
    await page.getByText('12.0 KB de 200.0 MB').waitFor({ timeout: 15000 });
    await page.getByRole('list').getByText('Documentos').waitFor();

    // Comprobar el nombre accesible y la integridad antes de borrar el archivo.
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Descargar apuntes-prueba.txt', exact: true }).click(),
    ]);
    assert.equal(download.suggestedFilename(), 'apuntes-prueba.txt');
    assert.deepEqual(await fs.readFile(await download.path()), await fs.readFile(tmpFile));
    // La papelera oculta el archivo, pero conserva sus bytes hasta la purga.
    const remove = page.getByRole('button', { name: 'Borrar apuntes-prueba.txt', exact: true });
    const refreshedUsage = page.waitForResponse(
      response => response.request().method() === 'GET' && new URL(response.url()).pathname === '/api/v1/files/usage',
    );
    await remove.click();
    await remove.waitFor({ state: 'detached' });
    assert.equal((await (await refreshedUsage).json()).used_bytes, 12 * 1024);
    await page.getByText('12.0 KB de 200.0 MB').waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Mis materiales y favoritos' }).click();
    const panel = page.getByRole('dialog', { name: 'Mi espacio' });
    await panel.getByRole('button', { name: 'Papelera', exact: true }).click();
    const trashed = panel.getByLabel('Seleccionar apuntes-prueba.txt', { exact: true });
    await trashed.check();
    assert.equal(await remove.count(), 0, 'El archivo retirado no debe volver a la lista activa');
    page.once('dialog', dialog => dialog.accept());
    await panel.getByRole('button', { name: 'Eliminar definitivamente' }).click();
    await panel.getByRole('status').filter({ hasText: '1 elemento procesado' }).waitFor();
    await trashed.waitFor({ state: 'detached' });
    await panel.getByRole('button', { name: 'Papelera', disabled: false }).waitFor();
    await panel.getByRole('button', { name: 'Cerrar panel' }).click();
    await page.getByText('0 B de 200.0 MB').waitFor({ timeout: 15000 });
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    await page.close();

    // 2) Fallo de refreshUsage NO debe impedir una subida válida usando datos antiguos
    const user2 = await registerAccount('stale');
    const staleCase = await openWithToken(context, user2.token, '/files', 'light');
    let stalePhase = 'stale';
    await staleCase.page.route('**/api/v1/files/usage', async (route) => {
      if (stalePhase === 'stale') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            used_bytes: 200 * MB,
            reserved_bytes: 0,
            available_bytes: 0,
            limit_bytes: 200 * MB,
            max_file_bytes: 100 * MB,
            limiting_scope: 'user',
            over_quota: false,
            modules: { documents_bytes: 200 * MB, chat_bytes: 0, classes_bytes: 0 },
          }),
        });
      } else if (stalePhase === 'fail') {
        await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ detail: 'Temporal' }) });
      } else {
        await route.continue();
      }
    });
    await staleCase.page.reload({ waitUntil: 'domcontentloaded' });
    await staleCase.page.getByText('Almacenamiento completo').waitFor();
    stalePhase = 'fail';
    const okFile = path.join(output, 'permitido-por-backend.txt');
    await fs.writeFile(okFile, 'contenido valido');
    await staleCase.page.locator('input[type="file"]').setInputFiles(okFile);
    await staleCase.page.getByText('permitido-por-backend.txt').waitFor({ timeout: 20000 });
    await staleCase.page.close();

    // 3) Protección ante subidas simultáneas durante la comprobación previa
    const user3 = await registerAccount('lock');
    const lockCase = await openWithToken(context, user3.token, '/files', 'light');
    let uploadPosts = 0;
    let releasePrecheck;
    let precheckHit = false;
    await lockCase.page.route('**/api/v1/files/uploads', async (route) => {
      if (route.request().method() === 'POST') uploadPosts += 1;
      await route.continue();
    });
    await lockCase.page.getByText('0 B de 200.0 MB').waitFor();
    await lockCase.page.waitForLoadState('networkidle');
    let armPrecheck = false;
    await lockCase.page.route('**/api/v1/files/usage', async (route) => {
      if (armPrecheck && !precheckHit) {
        precheckHit = true;
        await new Promise((r) => { releasePrecheck = r; });
      }
      await route.continue();
    });
    const f1 = path.join(output, 'uno.txt');
    const f2 = path.join(output, 'dos.txt');
    await fs.writeFile(f1, 'uno');
    await fs.writeFile(f2, 'dos');
    armPrecheck = true;
    await lockCase.page.locator('input[type="file"]').setInputFiles(f1);
    await until(() => Boolean(releasePrecheck), 'precheck intercepted', 10000);
    const uploadBtn = lockCase.page.getByRole('button', { name: /Subir archivo/i });
    await until(() => uploadBtn.isDisabled(), 'upload button disabled during precheck', 5000);
    await lockCase.page.locator('input[type="file"]').setInputFiles(f2);
    releasePrecheck();
    await lockCase.page.getByText('uno.txt').waitFor({ timeout: 20000 });
    await sleep(400);
    assert.equal(uploadPosts, 1, `Expected 1 upload, got ${uploadPosts}`);
    assert.equal(await lockCase.page.getByText('dos.txt').count(), 0);
    await lockCase.page.close();

    // 4) Aislamiento entre cuentas con respuesta asíncrona pendiente al cambiar de sesión
    const acctA = await registerAccount('acctA');
    const acctB = await registerAccount('acctB');
    const isoCase = await openWithToken(context, acctA.token, '/files', 'light');
    let resolveA;
    let sawA = false;
    let sawB = false;
    await isoCase.page.route('**/api/v1/files/usage', async (route) => {
      const auth = route.request().headers().authorization || '';
      if (auth === `Bearer ${acctA.token}`) {
        sawA = true;
        await new Promise((r) => { resolveA = r; });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            used_bytes: 180 * MB,
            reserved_bytes: 0,
            available_bytes: 20 * MB,
            limit_bytes: 200 * MB,
            max_file_bytes: 100 * MB,
            limiting_scope: 'user',
            over_quota: false,
            modules: { documents_bytes: 180 * MB, chat_bytes: 0, classes_bytes: 0 },
          }),
        });
      } else {
        if (auth === `Bearer ${acctB.token}`) sawB = true;
        await route.continue();
      }
    });
    await isoCase.page.reload({ waitUntil: 'domcontentloaded' });
    await until(() => sawA && Boolean(resolveA), 'acctA usage in-flight', 10000);
    // Cambio de sesión a cuenta B antes de que llegue la respuesta de cuenta A
    await isoCase.page.evaluate((tok) => {
      window.localStorage.setItem('autopilot_token', tok);
      window.dispatchEvent(new StorageEvent('storage', { key: 'autopilot_token', newValue: tok, storageArea: window.localStorage }));
    }, acctB.token);
    // Resolvemos la respuesta retrasada de A con su vista privada ya desmontada.
    await isoCase.page.getByRole('heading', { name: 'La sesión ha cambiado' }).waitFor();
    const late = isoCase.page.waitForResponse('**/api/v1/files/usage');
    resolveA();
    await late;
    assert.equal(await isoCase.page.getByText('180.0 MB').count(), 0, 'No debe reaparecer la cuota de A');
    assert.equal(sawB, false, 'La pestaña saliente no puede consultar la cuota de B');
    await isoCase.page.getByRole('button', { name: 'Continuar' }).click();
    await isoCase.page.waitForURL(WEB + '/');
    await isoCase.page.goto(WEB + '/files');
    await isoCase.page.getByText('0 B de 200.0 MB').waitFor({ timeout: 15000 });
    assert.ok(sawB, 'La cuota debe proceder de una petición de B');
    assert.equal(await isoCase.page.getByText('180.0 MB').count(), 0, 'No debe mezclarse la cuota de A en B');
    await isoCase.page.close();

    // 5) Límite efectivo del servidor en class-files-tab.tsx (sin «20 GB»)
    const classUser = await registerAccount('aula');
    const clsRes = await fetch(`${API}/api/v1/classes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${classUser.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Aula Cuota' }),
    });
    const clsRaw = await clsRes.text();
    assert.equal(clsRes.status, 201, clsRaw);
    const cls = JSON.parse(clsRaw);
    const classCase = await openWithToken(context, classUser.token, `/classes/${cls.id}`, 'light');
    await classCase.page.getByRole('tab', { name: 'Materiales', exact: true }).click();
    await classCase.page.getByRole('button', { name: 'Archivos', exact: true }).click();
    await classCase.page.getByText(/hasta 100\.0 MB por archivo/i).waitFor({ timeout: 15000 });
    assert.equal(await classCase.page.getByText('20 GB').count(), 0, 'No debe aparecer 20 GB en Aulas');
    await classCase.page.close();

    // 6) Avisos visuales de cuota alta (80 %, 95 %, 100 % y global agotado con 0 B) en claro y oscuro
    const scenarios = [
      {
        name: 'warn80',
        expected: 'Has usado más del 80 % del almacenamiento',
        body: {
          used_bytes: 420 * MB, reserved_bytes: 0, available_bytes: 80 * MB,
          limit_bytes: 500 * MB, max_file_bytes: 200 * MB, limiting_scope: 'user',
          over_quota: false, modules: { documents_bytes: 300 * MB, chat_bytes: 70 * MB, classes_bytes: 50 * MB },
        },
      },
      {
        name: 'warn95',
        expected: 'Casi sin espacio (95 %)',
        body: {
          used_bytes: 470 * MB, reserved_bytes: 10 * MB, available_bytes: 20 * MB,
          limit_bytes: 500 * MB, max_file_bytes: 200 * MB, limiting_scope: 'user',
          over_quota: false, modules: { documents_bytes: 400 * MB, chat_bytes: 40 * MB, classes_bytes: 30 * MB },
        },
      },
      {
        name: 'full-global-zero',
        expected: 'Sin espacio disponible',
        body: {
          used_bytes: 0, reserved_bytes: 0, available_bytes: 0,
          limit_bytes: 0, max_file_bytes: 200 * MB, limiting_scope: 'project',
          over_quota: false, modules: { documents_bytes: 0, chat_bytes: 0, classes_bytes: 0 },
        },
      },
      {
        name: 'over',
        expected: 'Has superado tu cuota',
        body: {
          used_bytes: 540 * MB, reserved_bytes: 0, available_bytes: 0,
          limit_bytes: 500 * MB, max_file_bytes: 200 * MB, limiting_scope: 'user',
          over_quota: true, modules: { documents_bytes: 500 * MB, chat_bytes: 20 * MB, classes_bytes: 20 * MB },
        },
      },
    ];

    for (const theme of ['light', 'dark']) {
      for (const sc of scenarios) {
        const { page: p, consoleErrors: errs } = await openWithToken(context, user1.token, '/files', theme);
        await p.route('**/api/v1/files/usage', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(sc.body),
          });
        });
        await p.reload({ waitUntil: 'domcontentloaded' });
        await p.getByText(sc.expected).waitFor({ timeout: 15000 });
        await p.screenshot({ path: path.join(output, `${sc.name}-${theme}.png`), fullPage: false });
        assert.equal(errs.length, 0, `${sc.name}-${theme} console errors: ${errs.join('; ')}`);
        await p.close();
      }
    }

    await context.close();
    console.log(`storage-usage-e2e: ok (screenshots in ${output})`);
  } finally {
    await browser.close();
    stopServers();
  }
}

run().catch((err) => {
  stopServers();
  console.error(err);
  process.exit(1);
});
