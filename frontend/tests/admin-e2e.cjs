/* E2E real del panel de administración (/admin), mantenimiento, encuestas emergentes y campana.
 * Usa servidores locales aislados (SQLite temporal) con ADMIN_EMAILS=admin-e2e@example.com.
 */
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { launchBrowser, webDirectory } = require('./browser-options.cjs');

const API = process.env.SMOKE_API || 'http://127.0.0.1:8000';
const WEB = process.env.SMOKE_WEB || 'http://localhost:3000';
const FRONTEND = path.resolve(__dirname, '..');
const ROOT = path.resolve(FRONTEND, '..');
const ADMIN_EMAIL = 'admin-e2e@example.com';
const STUDENT_EMAIL = 'student-e2e@example.com';
const PASSWORD = 'AdminE2ePassword123';
const SCREENSHOTS_DIR = process.env.ADMIN_SCREENSHOTS || '';

const servers = [];
let browser;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(check, label, timeout = 90000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(250);
  }
  throw new Error('Timeout esperando: ' + label);
}

async function freePort(url) {
  const port = Number(new URL(url).port || 80);
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', () => reject(new Error(`Puerto ${port} ocupado.`)));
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
  const collect = (chunk) => {
    entry.log = (entry.log + chunk).slice(-12000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.on('error', (err) => collect(err.message));
  return entry;
}

function stopServers() {
  for (const { child } of servers.reverse()) {
    try {
      if (process.platform === 'win32') child.kill();
      else process.kill(-child.pid, 'SIGTERM');
    } catch {
      // Ya cerrado.
    }
  }
}

async function apiJson(route, token, method = 'GET', body) {
  const res = await fetch(`${API}/api/v1${route}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, ok: res.ok, json, text };
}

async function seedSession(context, token, user, theme = 'light') {
  await context.addInitScript(
    ({ tok, usr, thm }) => {
      window.localStorage.setItem('autopilot_token', tok);
      window.localStorage.setItem('autopilot_user', JSON.stringify(usr));
      window.localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      window.localStorage.setItem('academic-autopilot-theme-v18', thm);
    },
    { tok: token, usr: user, thm: theme },
  );
}

async function maybeShot(page, name) {
  if (!SCREENSHOTS_DIR) return;
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name), fullPage: false });
}

async function assertNoOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 2, `Desbordamiento horizontal (${overflow}px) en ${label}`);
}

async function main() {
  const output = await fs.mkdtemp(path.join(os.tmpdir(), 'atlantium-admin-e2e-'));
  const python = process.env.SMOKE_PYTHON || 'python3';
  try {
    await freePort(API);
    await freePort(WEB);

    const apiServer = start(
      python,
      ['-m', 'uvicorn', 'chat_test_server:app', '--app-dir', 'tests', '--host', '127.0.0.1', '--port', new URL(API).port],
      path.join(ROOT, 'backend'),
      {
        AUTOPILOT_TEST_DIR: path.join(output, 'database'),
        ADMIN_EMAILS: ADMIN_EMAIL,
      },
    );
    await until(
      async () => {
        if (apiServer.child.exitCode !== null) throw new Error('API falló:\n' + apiServer.log);
        try {
          return (await fetch(API + '/health')).ok;
        } catch {
          return false;
        }
      },
      'API startup',
    );

    const mode = process.env.SMOKE_WEB_MODE || 'start';
    const webServer = start(
      process.execPath,
      [require.resolve('next/dist/bin/next'), mode, '-H', '127.0.0.1', '-p', new URL(WEB).port],
      webDirectory,
      { NEXT_PUBLIC_API_URL: API, NEXT_TELEMETRY_DISABLED: '1' },
    );
    await until(
      async () => {
        if (webServer.child.exitCode !== null) throw new Error('WEB falló:\n' + webServer.log);
        try {
          return (await fetch(WEB + '/login')).ok;
        } catch {
          return false;
        }
      },
      'Web startup',
      120000,
    );

    assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test');
    const adminReg = await apiJson('/auth/register', null, 'POST', {
      email: ADMIN_EMAIL,
      password: PASSWORD,
      full_name: 'Alejandro Admin',
    });
    assert.equal(adminReg.status, 201, adminReg.text);
    const adminToken = adminReg.json.access_token;
    const adminUser = (await apiJson('/auth/me', adminToken)).json;
    assert.equal(adminUser.is_admin, true);
    assert.equal(adminUser.is_superadmin, true);

    const stuReg = await apiJson('/auth/register', null, 'POST', {
      email: STUDENT_EMAIL,
      password: PASSWORD,
      full_name: 'Lucía Alumna',
    });
    assert.equal(stuReg.status, 201, stuReg.text);
    const stuToken = stuReg.json.access_token;
    const stuUser = (await apiJson('/auth/me', stuToken)).json;
    assert.equal(stuUser.is_admin, false);

    browser = await launchBrowser();

    // 1. Alumno no ve Admin y recibe pantalla restringida en /admin.
    {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
      await seedSession(ctx, stuToken, stuUser, 'dark');
      const page = await ctx.newPage();
      await page.goto(WEB + '/');
      await page.getByRole('link', { name: 'Inicio' }).first().waitFor({ state: 'visible' });
      assert.equal(await page.getByRole('link', { name: 'Admin', exact: true }).count(), 0);
      await page.goto(WEB + '/admin');
      await page.getByText('Acceso restringido').waitFor({ state: 'visible' });
      await ctx.close();
      console.log('PASS 1: Alumno sin enlace Admin y /admin restringido');
    }

    // 2. Admin recorre las 8 pestañas en escritorio (oscuro) y móvil (claro) sin errores ni overflow.
    {
      const errors = [];
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
      await seedSession(ctx, adminToken, adminUser, 'dark');
      const page = await ctx.newPage();
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

      await page.goto(WEB + '/');
      await page.getByRole('link', { name: 'Admin', exact: true }).waitFor({ state: 'visible' });
      await page.getByRole('link', { name: 'Admin', exact: true }).click();
      await page.getByRole('heading', { name: 'Administración de Atlantium' }).waitFor({ state: 'visible' });
      await page.getByText('Estado de servicios').waitFor({ state: 'visible' });
      await page.getByText('Funcionamiento normal.').waitFor();
      await page.getByText(/Verificación en dos pasos (opcional|obligatoria)/).waitFor();
      await assertNoOverflow(page, 'admin overview 1440');
      await maybeShot(page, 'admin-overview-desktop.png');

      for (const tabName of [
        'Usuarios',
        'Mantenimiento',
        'Reportes',
        'Encuestas',
        'Comunicados',
        'Analíticas',
        'Auditoría y 2FA',
      ]) {
        await page.getByRole('tab', { name: tabName, exact: true }).click();
        await sleep(250);
        await assertNoOverflow(page, `admin tab ${tabName} 1440`);
        if (tabName === 'Usuarios') {
          const studentRow = page.getByRole('button', { name: /Lucía Alumna.*student-e2e/ });
          const adminRow = page.getByRole('button', { name: /Alejandro Admin.*admin-e2e/ });
          const filters = page.getByRole('searchbox', { name: 'Buscar cuentas' });
          await filters.fill('sin-coincidencias-qa');
          await page.getByText('No hay cuentas que coincidan.').waitFor();
          await filters.clear();
          await page.getByRole('button', { name: 'Administradores', exact: true }).click();
          await adminRow.waitFor();
          await studentRow.waitFor({ state: 'detached' });
          assert.equal(await studentRow.count(), 0);
          await page.getByRole('button', { name: 'Todos', exact: true }).click();
          await studentRow.press('Enter');
          const notes = page.getByRole('textbox', { name: 'Notas internas (solo administradores)' });
          await notes.waitFor();
          await maybeShot(page, 'admin-users-desktop.png');
          const confirmDeletion = page.getByPlaceholder('Escribe ELIMINAR');
          const reason = page.getByPlaceholder('Motivo obligatorio…');
          const suspension = page.getByPlaceholder('Motivo de suspensión…');
          await reason.fill('Solo se prueba el cambio de selección');
          await confirmDeletion.fill('ELIMINAR');
          await suspension.fill('Motivo de la primera cuenta');
          await adminRow.click();
          await page.getByRole('heading', { name: 'Alejandro Admin', exact: true }).waitFor();
          assert.equal(await confirmDeletion.inputValue(), '', 'La confirmación pertenece solo a la cuenta anterior');
          assert.equal(await reason.inputValue(), '');
          assert.equal(await suspension.inputValue(), '');
          // La respuesta más lenta nunca debe reemplazar la ficha elegida en último lugar.
          // En :3000 el cliente usa el host del navegador (localhost o 127.0.0.1).
          const detailUrl = '**/api/v1/admin/users/' + stuUser.id;
          let finish;
          const hold = new Promise(resolve => { finish = resolve; });
          await page.route(detailUrl, async route => {
            const response = await route.fetch();
            await hold;
            await route.fulfill({ response });
          }, { times: 1 });
          const pending = page.waitForRequest(detailUrl);
          await studentRow.click();
          await pending;
          assert.equal(await notes.count(), 0, 'No se permiten acciones sobre la cuenta anterior mientras carga');
          await adminRow.press('Enter');
          const heading = page.getByRole('heading', { name: 'Alejandro Admin', exact: true });
          await heading.waitFor();
          const late = page.waitForResponse(detailUrl);
          finish();
          await (await late).finished();
          await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
          assert.ok(await heading.isVisible());
          await studentRow.click();
          await notes.fill('Prueba de persistencia');
          await page.getByRole('button', { name: 'Guardar notas' }).click();
          await page.getByText('Notas guardadas.').waitFor();
          await page.waitForFunction(() => document.getElementById('admin-account-notes')?.value === 'Prueba de persistencia');
          assert.equal((await apiJson('/admin/users/' + stuUser.id, adminToken)).json.admin_notes, 'Prueba de persistencia');
          await page.getByRole('button', { name: 'Verificar cuenta' }).click();
          await page.getByRole('button', { name: 'Quitar verificación' }).click();
          await page.getByRole('button', { name: 'Verificar cuenta' }).waitFor();
        }
      }
      assert.equal(errors.length, 0, 'Errores en consola admin desktop: ' + errors.join(' | '));
      await ctx.close();

      // Móvil claro 390px
      const mCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', reducedMotion: 'reduce' });
      await seedSession(mCtx, adminToken, adminUser, 'light');
      const mPage = await mCtx.newPage();
      await mPage.goto(WEB + '/admin');
      await mPage.getByRole('heading', { name: 'Administración de Atlantium' }).waitFor({ state: 'visible' });
      await assertNoOverflow(mPage, 'admin 390');
      await maybeShot(mPage, 'admin-mobile.png');
      await mCtx.close();
      console.log('PASS 2: Admin ve enlace, recorre 8 pestañas en 1440/390 claro/oscuro sin errores ni overflow');
    }

    // 3. Mantenimiento en Académico: entrada visible y aviso centrado con motivo y duración.
    {
      const upd = await apiJson('/admin/features/academics', adminToken, 'PATCH', {
        mode: 'maintenance',
        reason: 'Académico está temporalmente desactivado mientras corregimos un error.',
        eta_text: '25 min',
        enabled_for_groups: [],
        enabled_for_user_ids: [],
        blocked_user_ids: [],
      });
      assert.equal(upd.status, 200, upd.text);

      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
      await seedSession(ctx, stuToken, stuUser, 'dark');
      const page = await ctx.newPage();
      await page.goto(WEB + '/academics');
      await page.getByText('Académico en mantenimiento').waitFor({ state: 'visible' });
      await page.getByText('Académico está temporalmente desactivado mientras corregimos un error.').waitFor({ state: 'visible' });
      await page.getByText('Duración estimada: 25 min').waitFor({ state: 'visible' });
      assert.equal(await page.getByRole('link', { name: 'Académico' }).count() > 0, true);
      await maybeShot(page, 'maintenance-centered.png');

      // Reactivar
      const restore = await apiJson('/admin/features/academics', adminToken, 'PATCH', {
        mode: 'active',
        reason: null,
        eta_text: null,
        enabled_for_groups: [],
        enabled_for_user_ids: [],
        blocked_user_ids: [],
      });
      assert.equal(restore.status, 200);
      await page.reload();
      await page.waitForTimeout(400);
      assert.equal(await page.getByText('Académico en mantenimiento').count(), 0);
      await ctx.close();
      console.log('PASS 3: Mantenimiento mantiene entrada visible, muestra aviso centrado y se reactiva');
    }

    // 4. Encuesta emergente automática al entrar + comunicado en campana + no repetición.
    {
      const survey = await apiJson('/admin/surveys', adminToken, 'POST', {
        title: '¿Qué mejora añadimos primero?',
        description: 'Tu voto decide el próximo sprint de Atlantium.',
        status: 'active',
        options: [
          { id: 'opt_1', label: 'Estadísticas avanzadas de estudio' },
          { id: 'opt_2', label: 'Modo examen cronometrado' },
        ],
        allow_other: true,
        allow_user_proposals: true,
      });
      assert.equal(survey.status, 201, survey.text);
      assert.equal(survey.json.show_on_entry, true);

      const ann = await apiJson('/admin/announcements', adminToken, 'POST', {
        title: 'Novedades de diciembre',
        body: 'Ya tienes disponible el nuevo centro de avisos y encuestas.',
        kind: 'release',
        severity: 'info',
        status: 'published',
        target_groups: [],
      });
      assert.equal(ann.status, 201, ann.text);

      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', reducedMotion: 'reduce' });
      await seedSession(ctx, stuToken, stuUser, 'dark');
      const page = await ctx.newPage();
      await page.goto(WEB + '/');
      const dialog = page.getByRole('dialog', { name: '¿Qué mejora añadimos primero?' });
      await dialog.waitFor({ state: 'visible', timeout: 15000 });
      await maybeShot(page, 'survey-entry-modal.png');

      // Responder encuesta y comprobar que al recargar NO vuelve a aparecer.
      await dialog.getByLabel('Modo examen cronometrado').check();
      await dialog.getByRole('button', { name: 'Enviar respuesta' }).click();
      await dialog.waitFor({ state: 'hidden', timeout: 10000 });
      await page.reload();
      await sleep(1200);
      assert.equal(await page.getByRole('dialog', { name: '¿Qué mejora añadimos primero?' }).count(), 0);

      // Comprobar comunicado en la campana de notificaciones.
      await page.getByRole('button', { name: /Notificaciones/ }).first().click();
      await page.getByText('Novedades de diciembre').waitFor({ state: 'visible', timeout: 15000 });
      await page.goto(WEB + '/surveys');
      await page.getByText(/Tu voto ha quedado registrado/).waitFor();
      const suggestion = 'Repasar palabras pendientes';
      await page.getByLabel('Nueva propuesta').fill(suggestion);
      const [created] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/proposals') && r.request().method() === 'POST'),
        page.getByRole('button', { name: 'Proponer', exact: true }).click(),
      ]);
      assert.equal(created.status(), 201);
      const proposal = await created.json();
      assert.equal(proposal.status, 'pending');
      await page.getByText(/Propuesta enviada/).waitFor();
      const vote = page.getByRole('button', { name: 'Votar por ' + suggestion });
      assert.equal(await vote.count(), 0);
      const approval = await apiJson('/admin/surveys/proposals/' + proposal.id, adminToken, 'PATCH', { status: 'approved' });
      assert.ok(approval.ok);
      await page.reload();
      await vote.click();
      await page.locator('button[aria-pressed="true"]').filter({ hasText: /^1$/ }).waitFor();
      await page.reload();
      assert.equal(await vote.getAttribute('aria-pressed'), 'true');
      await vote.click();
      await page.locator('button[aria-pressed="false"]').filter({ hasText: /^0$/ }).waitFor();
      await assertNoOverflow(page, 'encuestas y votaciones');
      console.log('PASS Encuestas: propuesta, moderación, voto persistente y retirada');
      await ctx.close();

      const results = await apiJson(`/admin/surveys/${survey.json.id}/results`, adminToken);
      assert.equal(results.json.total_answered, 1);
      console.log('PASS 4: Encuesta emergente aparece sola, se responde sin repetirse y comunicado sale en campana');
    }

    // 5. Reporte ATL-095 -> respuesta admin -> aviso en campana.
    {
      const rep = await apiJson('/feedback', stuToken, 'POST', {
        category: 'bug',
        message: 'En E2E reportamos un fallo de prueba para comprobar el triaje.',
        route: '/planner',
        app_version: '1.8.0',
        platform: 'web',
      });
      assert.equal(rep.status, 201, rep.text);
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
      await seedSession(ctx, adminToken, adminUser, 'light');
      const page = await ctx.newPage();
      await page.goto(WEB + '/admin');
      await page.getByRole('tab', { name: 'Reportes', exact: true }).click();
      await page.getByRole('searchbox', { name: 'Buscar reportes' }).fill('triaje');
      await page.getByLabel('Filtrar por estado').selectOption('open');
      await page.getByLabel('Filtrar por categoría').selectOption('bug');
      await page.getByLabel('Filtrar por prioridad').selectOption('normal');
      await page.getByRole('button', { name: /En E2E reportamos/ }).press('Enter');
      await page.getByRole('combobox', { name: 'Estado', exact: true }).selectOption('resolved');
      await page.getByRole('combobox', { name: 'Prioridad', exact: true }).selectOption('high');
      await page.getByRole('textbox', { name: /Respuesta visible al alumno/ }).fill('Solucionado en la revisión de prueba.');
      const [upd] = await Promise.all([
        page.waitForResponse(r => r.url().endsWith('/admin/reports/' + rep.json.id) && r.request().method() === 'PATCH'),
        page.getByRole('button', { name: 'Guardar triaje' }).click(),
      ]);
      assert.equal(upd.status(), 200);
      await page.getByText('Reporte actualizado y aviso enviado a la campana del alumno.').waitFor();
      await ctx.close();
      const notif = await apiJson('/platform/notifications', stuToken);
      assert.ok(notif.json.announcements.some((a) => a.body.includes('Solucionado en la revisión de prueba.')));
      console.log('PASS 5: Triaje ATL-095 notifica resolución al alumno');
    }

    // 6. Suspensión bloquea API y reactivación devuelve acceso; auditoría refleja acciones.
    {
      const susp = await apiJson(`/admin/users/${stuUser.id}/suspend`, adminToken, 'POST', {
        reason: 'Prueba de suspensión E2E',
      });
      assert.equal(susp.status, 200);
      assert.equal((await apiJson('/auth/me', stuToken)).status, 401);
      const badLogin = await apiJson('/auth/login', null, 'POST', { email: STUDENT_EMAIL, password: PASSWORD });
      assert.equal(badLogin.status, 403);
      const react = await apiJson(`/admin/users/${stuUser.id}/reactivate`, adminToken, 'POST', {
        reason: 'Fin de prueba',
      });
      assert.equal(react.status, 200);
      const okLogin = await apiJson('/auth/login', null, 'POST', { email: STUDENT_EMAIL, password: PASSWORD });
      assert.equal(okLogin.status, 200);

      const audit = await apiJson('/admin/audit', adminToken);
      const actions = audit.json.map((x) => x.action);
      for (const expected of ['feature.update', 'survey.create', 'announcement.create', 'report.update', 'user.suspend', 'user.reactivate']) {
        assert.ok(actions.includes(expected), `Falta acción de auditoría: ${expected}`);
      }
      console.log('PASS 6: Suspensión, reactivación y auditoría verificadas');
    }

    console.log('ALL ADMIN E2E PASSED');
  } finally {
    await browser?.close().catch(() => undefined);
    stopServers();
    await fs.rm(output, { recursive: true, force: true }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
