// Pruebas E2E de AUD-04 fase C: sincronización por cuenta y entre dispositivos del horario.
// Requiere API aislada (`chat_test_server.py` en :8000) y frontend local en :3000.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const API_ORIGIN = 'http://127.0.0.1:8000';
const API = `${API_ORIGIN}/api/v1`;
const WEB = 'http://localhost:3000';

const LEGACY_SENTINEL = JSON.stringify([
  {
    id: 'local-legacy-sentinel',
    course_id: null,
    title: 'HORARIO_ANTIGUO_NO_TOCAR',
    day_of_week: 0,
    start_time: '07:00',
    end_time: '08:00',
    location: 'Legado',
  },
]);

async function waitForUrl(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // Servidor arrancando
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Tiempo agotado esperando ${url}`);
}

async function apiJson(pathSuffix, token, method = 'GET', body) {
  const res = await fetch(`${API}${pathSuffix}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`HTTP ${res.status} ${pathSuffix}: ${text}`);
  return data;
}

async function createAccount(prefix) {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const auth = await apiJson('/auth/register', null, 'POST', {
    email,
    password: 'TimetableSync123!',
    full_name: `Usuario ${prefix}`,
  });
  const user = await apiJson('/auth/me', auth.access_token);
  return { token: auth.access_token, user };
}

async function openAuthedContext(browser, account, seedLegacy = true) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
    serviceWorkers: 'block',
  });
  await context.addInitScript(
    ({ token, user, legacy, shouldSeedLegacy }) => {
      if (!localStorage.getItem('autopilot_token')) {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
      }
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      if (shouldSeedLegacy && localStorage.getItem('customTimetable') === null) {
        localStorage.setItem('customTimetable', legacy);
      }
    },
    { token: account.token, user: account.user, legacy: LEGACY_SENTINEL, shouldSeedLegacy: seedLegacy },
  );
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(`${WEB}/schedule`, { waitUntil: 'networkidle' });
  await page.locator('#planner-timetable').waitFor({ timeout: 20000 });
  return { context, page, errors };
}

async function startIsolatedServers() {
  const repoRoot = path.resolve(__dirname, '../..');
  const backendDir = path.join(repoRoot, 'backend');
  const pythonBin = process.env.SMOKE_PYTHON || 'python3';
  const backend = spawn(
    pythonBin,
    ['-m', 'uvicorn', 'chat_test_server:app', '--app-dir', 'tests', '--host', '127.0.0.1', '--port', '8000'],
    {
      cwd: backendDir,
      env: { ...process.env, PYTHONPATH: backendDir },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const frontend = spawn(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['run', 'dev'],
    {
      cwd: path.join(repoRoot, 'frontend'),
      env: { ...process.env, NEXT_PUBLIC_API_URL: API_ORIGIN },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const killTree = (child) => {
    try {
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch {}
  };
  const stop = () => {
    killTree(backend);
    killTree(frontend);
  };
  try {
    const healthRes = await waitForUrl(`${API_ORIGIN}/health`, 30000);
    const health = await healthRes.json();
    assert.equal(health.environment, 'isolated-chat-test');
    await waitForUrl(`${WEB}/login`, 60000);
  } catch (error) {
    stop();
    throw error;
  }
  return { stop };
}

(async () => {
  const noStart = process.argv.includes('--no-start');
  const servers = noStart ? null : await startIsolatedServers();
  const channel = process.env.SMOKE_BROWSER_CHANNEL || 'chrome';
  const browser = await chromium.launch({ channel, headless: true });

  try {
    const health = await (await fetch(`${API_ORIGIN}/health`)).json();
    assert.equal(health.environment, 'isolated-chat-test');

    const accountA = await createAccount('sync-a');
    const accountB = await createAccount('sync-b');

    // Cuenta B tiene su propia clase privada desde el inicio.
    await apiJson('/timetable', accountB.token, 'POST', {
      day_of_week: 3,
      start_time: '12:00',
      end_time: '13:00',
      title: 'Clase Privada Cuenta B',
    });

    const devA1 = await openAuthedContext(browser, accountA, true);
    const devA2 = await openAuthedContext(browser, accountA, true);
    const devB = await openAuthedContext(browser, accountB, true);
    const grid = (page) => page.getByRole('region', { name: 'Horario semanal' });

    try {
      // 1. Verificar que customTimetable legado NO se muestra, NO se migra y sigue intacto.
      assert.equal(await devA1.page.getByText('HORARIO_ANTIGUO_NO_TOCAR').count(), 0);
      assert.equal(
        await devA1.page.evaluate(() => localStorage.getItem('customTimetable')),
        LEGACY_SENTINEL,
      );
      await grid(devB.page).getByText('Clase Privada Cuenta B', { exact: true }).waitFor();
      assert.equal(await devA1.page.getByText('Clase Privada Cuenta B').count(), 0);

      // 2. CRUD: Crear clase en Dispositivo A1 -> sincroniza por WebSocket a Dispositivo A2 y no aparece en B.
      const panelA1 = devA1.page.locator('#planner-timetable');
      await panelA1.locator('#planner-class-day').selectOption('0');
      await panelA1.locator('#planner-class-start').fill('08:30');
      await panelA1.locator('#planner-class-end').fill('09:30');
      await panelA1.locator('#planner-class-title').fill('Redes Sincronizadas');
      await panelA1.locator('#planner-class-location').fill('Aula 101');
      await panelA1.getByRole('button', { name: 'Añadir Asignatura al Horario', exact: true }).click();

      await grid(devA1.page).getByText('Redes Sincronizadas', { exact: true }).waitFor();
      await grid(devA2.page).getByText('Redes Sincronizadas', { exact: true }).waitFor({ timeout: 10000 });
      assert.equal(await devB.page.getByText('Redes Sincronizadas').count(), 0);

      // Caché de lectura aislada por userId
      const cacheA = await devA1.page.evaluate(
        (id) => localStorage.getItem(`autopilot_timetable_cache_v2:${id}`),
        accountA.user.id,
      );
      assert.ok(cacheA && cacheA.includes('Redes Sincronizadas'));

      // 3. CRUD: Editar en A1 -> sincroniza a A2 y persiste al recargar.
      await panelA1.getByRole('button', { name: /Editar Redes Sincronizadas de/ }).click();
      await panelA1.locator('#planner-class-title').fill('Redes Editadas');
      await panelA1.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
      await grid(devA1.page).getByText('Redes Editadas', { exact: true }).waitFor();
      await grid(devA2.page).getByText('Redes Editadas', { exact: true }).waitFor({ timeout: 10000 });

      // 4. Concurrencia (409): A1 abre edición; A2 cambia la misma franja; A1 intenta guardar -> aviso + conserva formulario.
      await panelA1.getByRole('button', { name: /Editar Redes Editadas de/ }).click();
      await panelA1.locator('#planner-class-title').fill('Edicion Concurrente A1');

      const serverEntries = await apiJson('/timetable', accountA.token);
      assert.equal(serverEntries.length, 1);
      await apiJson(`/timetable/${serverEntries[0].id}`, accountA.token, 'PATCH', {
        title: 'Cambio Remoto A2',
        expected_updated_at: serverEntries[0].updated_at,
      });
      await grid(devA2.page).getByText('Cambio Remoto A2', { exact: true }).waitFor({ timeout: 10000 });

      await panelA1.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
      await devA1.page.getByText(/cambió en otro dispositivo/i).waitFor({ timeout: 10000 });
      await grid(devA1.page).getByText('Cambio Remoto A2', { exact: true }).waitFor();
      assert.equal(
        await panelA1.locator('#planner-class-title').inputValue(),
        'Edicion Concurrente A1',
      );
      await panelA1.getByRole('button', { name: 'Cancelar', exact: true }).click();

      // 5. CRUD: Eliminar en A1 -> desaparece en A1 y A2.
      devA1.page.once('dialog', (dialog) => dialog.accept());
      await panelA1.getByRole('button', { name: /Eliminar Cambio Remoto A2 de/ }).click();
      await devA1.page.getByText('0 franjas', { exact: true }).waitFor({ timeout: 10000 });
      await devA2.page.getByText('0 franjas', { exact: true }).waitFor({ timeout: 10000 });

      // 6. Importación con replace -> sincroniza a A2.
      await panelA1.locator('input[type=file]').setInputFiles({
        name: 'horario-sync.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Martes 10:00-11:00 Bases de Datos Aula 5\n', 'utf8'),
      });
      await panelA1.getByLabel('Reemplazar el horario actual').check();
      await panelA1.getByRole('button', { name: 'Importar', exact: true }).click();
      await grid(devA1.page).getByText('Bases de Datos', { exact: true }).waitFor({ timeout: 10000 });
      await grid(devA2.page).getByText('Bases de Datos', { exact: true }).waitFor({ timeout: 10000 });

      // 7. Restauración atómica del horario oficial -> 30 franjas en A1 y A2.
      devA1.page.once('dialog', (dialog) => dialog.accept());
      await panelA1.getByRole('button', { name: 'Restaurar horario oficial', exact: true }).click();
      await devA1.page.getByText('30 franjas', { exact: true }).waitFor({ timeout: 15000 });
      await devA2.page.getByText('30 franjas', { exact: true }).waitFor({ timeout: 15000 });

      // 8. Error de escritura (500 del servidor): informa y conserva formulario sin mutar horario.
      await devA1.page.route('**/api/v1/timetable', async (route) => {
        if (route.request().method() === 'POST') {
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ detail: 'Fallo simulado de servidor' }),
          });
          return;
        }
        await route.continue();
      });
      await panelA1.locator('#planner-class-day').selectOption('5');
      await panelA1.locator('#planner-class-start').fill('15:00');
      await panelA1.locator('#planner-class-end').fill('16:00');
      await panelA1.locator('#planner-class-title').fill('Error Servidor Conservado');
      await panelA1.getByRole('button', { name: 'Añadir Asignatura al Horario', exact: true }).click();
      await devA1.page.getByText('Fallo simulado de servidor').waitFor({ timeout: 10000 });
      assert.equal(
        await panelA1.locator('#planner-class-title').inputValue(),
        'Error Servidor Conservado',
      );
      assert.equal(await devA1.page.getByText('Error Servidor Conservado').count(), 0);
      await devA1.page.unroute('**/api/v1/timetable');

      // 9. Desconexión (offline): impide escrituras, conserva formulario y actualiza al reconectar.
      await devA1.context.setOffline(true);
      await panelA1.locator('#planner-class-title').fill('Intento Sin Conexion');
      await panelA1.getByRole('button', { name: 'Añadir Asignatura al Horario', exact: true }).click();
      await devA1.page.getByText(/Sin conexión a internet/i).waitFor({ timeout: 10000 });
      assert.equal(
        await panelA1.locator('#planner-class-title').inputValue(),
        'Intento Sin Conexion',
      );
      assert.equal(await devA1.page.getByText('Intento Sin Conexion').count(), 0);

      // Mientras A1 está offline, A2 añade una franja nueva.
      await apiJson('/timetable', accountA.token, 'POST', {
        day_of_week: 6,
        start_time: '17:00',
        end_time: '18:00',
        title: 'Franja Al Reconectar',
      });

      await devA1.context.setOffline(false);
      await devA1.page.evaluate(() => window.dispatchEvent(new Event('online')));
      await grid(devA1.page).getByText('Franja Al Reconectar', { exact: true }).waitFor({ timeout: 15000 });

      // 10. Cambio de sesión en el mismo navegador (Cuenta A -> Cuenta B): sin fuga + customTimetable intacto.
      await devA1.page.evaluate(
        ({ token, user }) => {
          localStorage.setItem('autopilot_token', token);
          localStorage.setItem('autopilot_user', JSON.stringify(user));
        },
        { token: accountB.token, user: accountB.user },
      );
      await devA1.page.reload({ waitUntil: 'networkidle' });
      await devA1.page.locator('#planner-timetable').waitFor();
      await grid(devA1.page).getByText('Clase Privada Cuenta B', { exact: true }).waitFor({ timeout: 10000 });
      assert.equal(await devA1.page.getByText('Franja Al Reconectar').count(), 0);
      assert.equal(await devA1.page.getByText('HORARIO_ANTIGUO_NO_TOCAR').count(), 0);

      // Confirmar conservación exacta de customTimetable en los 3 contextos.
      for (const dev of [devA1, devA2, devB]) {
        assert.equal(
          await dev.page.evaluate(() => localStorage.getItem('customTimetable')),
          LEGACY_SENTINEL,
        );
        assert.deepEqual(dev.errors, []);
      }

      console.log('PASS timetable-sync-e2e (2 cuentas, 2 dispositivos, CRUD, import, restore, offline, 409, 500, legacy intacto)');
    } finally {
      await devA1.context.close();
      await devA2.context.close();
      await devB.context.close();
    }
  } finally {
    await browser.close();
    if (servers) servers.stop();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
