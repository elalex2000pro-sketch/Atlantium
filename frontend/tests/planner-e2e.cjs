/* Route safety net. Real browser + isolated REST/WS; no external credentials.
 * npm run test:smoke starts owned servers (never reuses a running API).
 * --no-start uses explicitly started isolated servers; API health must match.
 * SMOKE_WEB_MODE=start needs a prior build with NEXT_PUBLIC_API_URL=the test API.
 */
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');

const API = process.env.SMOKE_API || 'http://127.0.0.1:8000';
const WEB = process.env.SMOKE_WEB || 'http://localhost:3000';
const FRONTEND = path.resolve(__dirname, '..');
const ROOT = path.resolve(FRONTEND, '..');
const servers = [];
let browser;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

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
    probe.once('error', () =>
      reject(
        new Error(
          `Port ${port} occupied; smoke refuses to use or stop another server. Use --no-start only with the isolated API.`,
        ),
      ),
    );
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
  const collect = data => {
    entry.log = (entry.log + data).slice(-12000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.on('error', error => collect(error.message));
  return entry;
}

async function request(route, token, method = 'GET', data) {
  const result = await fetch(API + '/api/v1' + route, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      'Content-Type': 'application/json',
    },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
  assert.ok(result.ok, `${route}: ${result.status} ${result.ok ? '' : await result.text()}`);
  return result.status === 204 ? null : result.json();
}

async function main() {
  const output = process.env.SMOKE_OUTPUT || (await fs.mkdtemp(path.join(os.tmpdir(), 'academic-smoke-')));
  await fs.mkdir(output, { recursive: true });
  console.log('Smoke artifacts: ' + output);

  if (!process.argv.includes('--no-start')) {
    assert.ok(
      ['localhost', '127.0.0.1'].includes(new URL(API).hostname) &&
        ['localhost', '127.0.0.1'].includes(new URL(WEB).hostname),
      'Owned servers must be local',
    );
    await freePort(API);
    await freePort(WEB);
    const localPython = path.join(ROOT, '.venv311', 'Scripts', 'python.exe');
    const python = process.env.SMOKE_PYTHON || (process.platform === 'win32' ? localPython : 'python3');
    const apiServer = start(
      python,
      ['-m', 'uvicorn', 'chat_test_server:app', '--app-dir', 'tests', '--host', '0.0.0.0', '--port', new URL(API).port],
      path.join(ROOT, 'backend'),
      { AUTOPILOT_TEST_DIR: path.join(output, 'database') },
    );
    await until(
      async () => {
        if (apiServer.child.exitCode !== null) throw new Error(apiServer.log);
        try {
          return (await fetch(API + '/health')).ok;
        } catch {
          return false;
        }
      },
      'API startup',
    );
    const mode = process.env.SMOKE_WEB_MODE || 'dev';
    assert.ok(['start', 'dev'].includes(mode));
    start(
      process.execPath,
      [require.resolve('next/dist/bin/next'), mode, '-p', new URL(WEB).port],
      FRONTEND,
      { NEXT_PUBLIC_API_URL: API, NEXT_TELEMETRY_DISABLED: '1' },
    );
    await until(
      async () => {
        try {
          return (await fetch(WEB + '/login')).ok;
        } catch {
          return false;
        }
      },
      'web startup',
      180000,
    );
  }
  assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test', 'Never run against production');

  browser = await chromium.launch({
    headless: true,
    channel: process.env.SMOKE_BROWSER_CHANNEL === 'chromium' ? undefined : 'chrome',
  });

  const reports = [];
  const shotsDir = process.env.SMOKE_OUTPUT ? path.join(output, 'planner-2-2b') : null;
  if (shotsDir) await fs.mkdir(shotsDir, { recursive: true });

  for (const viewport of [
    { width: 1440, height: 960 },
    { width: 390, height: 844 },
  ]) {
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email: `planner-${viewport.width}-${Date.now()}@example.com`,
      password: 'PlannerBrowser123',
      full_name: 'Prueba Planificador',
    });
    const user = await request('/auth/me', token);
    const course = await request('/courses', token, 'POST', {
      name: 'Redes de prueba',
      color: '#0066FF',
    });
    const courseAlt = await request('/courses', token, 'POST', {
      name: 'Sistemas Operativos',
      color: '#34C759',
    });
    const sharedClass = await request('/classes', token, 'POST', {
      name: 'Grupo Redes A',
    });

    const day = new Date();
    const key = d =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const today = key(day);
    const tomorrowDate = new Date(day);
    tomorrowDate.setDate(day.getDate() + 1);
    const tomorrow = key(tomorrowDate);

    // Evento de aula para probar el filtro por origen (Personal / Aulas) y detalle.
    await request(`/classes/${sharedClass.id}/events`, token, 'POST', {
      title: 'Seminario de aula',
      start_at: `${today}T11:00:00`,
      end_at: `${today}T12:00:00`,
      all_day: false,
      is_exam: false,
      location: 'Aula Magna',
    });

    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    await context.addInitScript(
      ({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      },
      { token, user },
    );

    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const text = message.text();
      const expectedSaveError =
        message.location().url.endsWith('/api/v1/important-dates') && text.includes('422');
      const canceledPrefetch =
        text.startsWith('Failed to fetch RSC payload for ' + WEB + '/') &&
        text.includes('Falling back to browser navigation') &&
        (text.includes('TypeError: network error') || text.includes('TypeError: Failed to fetch')) &&
        !['planner', 'calendar', 'schedule'].some(route =>
          text.startsWith('Failed to fetch RSC payload for ' + WEB + '/' + route),
        );
      if (!expectedSaveError && !canceledPrefetch) errors.push(text);
    });

    const addEventButton = page.getByRole('button', {
      name: 'Añadir evento al calendario',
      exact: true,
    });
    const quickDialog = page.locator('#planner-quick-event');
    const quickTitle = quickDialog.locator('#quick-event-title');
    const calendarSection = page.locator('#planner-calendar');
    const agendaDrawer = page.locator('#planner-agenda-drawer');
    const agendaToggle = calendarSection.getByRole('button', { name: 'Agenda', exact: true });
    const filtersToggle = calendarSection.getByRole('button', { name: /Filtros/ });
    const viewGroup = calendarSection.getByRole('group', { name: 'Vista del calendario' });
    const tabCalendar = page.getByRole('tab', { name: 'Calendario', exact: true });
    const tabTimetable = page.getByRole('tab', { name: 'Horario', exact: true });

    async function go(route) {
      await page.goto(WEB + route, { waitUntil: 'domcontentloaded' });
      await addEventButton.waitFor({ timeout: 30000 });
    }

    async function openAddEvent() {
      assert.equal(await addEventButton.getAttribute('aria-expanded'), 'false');
      assert.equal(await quickDialog.count(), 0);
      await addEventButton.click();
      await quickDialog.waitFor();
      await quickTitle.waitFor();
      await page.waitForFunction(() => document.activeElement?.id === 'quick-event-title');
    }

    async function check(name, fn) {
      try {
        await fn();
        reports.push({ viewport: viewport.width, name, status: 'passed' });
        console.log('PASS', viewport.width, name);
      } catch (error) {
        reports.push({ viewport: viewport.width, name, status: 'pending', reason: error.message });
        console.log('PENDING', viewport.width, name, error.message.split('\n')[0]);
        await page
          .screenshot({
            path: path.join(output, `${viewport.width}-${reports.length}.png`),
            fullPage: true,
          })
          .catch(() => {});
      } finally {
        await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(reports, null, 2));
      }
    }

    try {
      await check('P1 rutas, Semana L-D inicial, Agenda cerrada y modal con foco/Escape', async () => {
        await go('/calendar');
        assert.equal(await tabCalendar.getAttribute('aria-selected'), 'true');
        assert.equal(
          await viewGroup.getByRole('button', { name: 'Semana', exact: true }).getAttribute('aria-pressed'),
          'true',
        );
        assert.equal(await calendarSection.locator('[data-week-day]').count(), 7);
        assert.equal(await agendaToggle.getAttribute('aria-expanded'), 'false');
        assert.equal(await agendaDrawer.count(), 0);

        await openAddEvent();
        await page.keyboard.press('Escape');
        await quickDialog.waitFor({ state: 'hidden' });
        await page.waitForFunction(
          () => document.activeElement?.getAttribute('aria-label') === 'Añadir evento al calendario',
        );
        await go('/planner');
      });

      await check('El alta conserva los campos tras un error', async () => {
        await go('/planner');
        await openAddEvent();
        await quickDialog.getByRole('button', { name: 'Fecha importante', exact: true }).click();
        await quickTitle.fill('Fecha sin guardar');
        await quickDialog.locator('#quick-event-date').fill(tomorrow);
        await quickDialog.locator('#quick-event-notes').fill('Borrador de notas');
        const endpoint = '**/api/v1/important-dates';
        const rejectSave = route =>
          route.request().method() === 'POST'
            ? route.fulfill({ status: 422, json: { detail: 'Error de guardado de prueba' } })
            : route.continue();
        await page.route(endpoint, rejectSave);
        try {
          await quickDialog.getByRole('button', { name: 'Guardar fecha', exact: true }).click();
          await quickDialog.getByRole('alert').filter({ hasText: 'Error de guardado de prueba' }).waitFor();
          assert.equal(await quickTitle.isVisible(), true);
          assert.equal(await quickTitle.inputValue(), 'Fecha sin guardar');
          assert.equal(await quickDialog.locator('#quick-event-date').inputValue(), tomorrow);
          assert.equal(await quickDialog.locator('#quick-event-notes').inputValue(), 'Borrador de notas');
          assert.equal(
            await quickDialog.getByRole('button', { name: 'Fecha importante', exact: true }).getAttribute('aria-pressed'),
            'true',
          );
        } finally {
          await page.unroute(endpoint, rejectSave);
        }
        await quickDialog.getByRole('button', { name: 'Cerrar formulario de evento', exact: true }).click();
        await quickDialog.waitFor({ state: 'hidden' });
      });

      for (const [tab, title, submit, endpoint] of [
        ['Tarea', 'Tarea de prueba', 'Añadir tarea', '/tasks'],
        ['Examen', 'Examen de prueba', 'Añadir examen', '/grades'],
        ['Fecha importante', 'Fecha de prueba', 'Guardar fecha', '/important-dates'],
      ]) {
        await check('P3 alta y persistencia ' + tab, async () => {
          await go('/planner');
          await openAddEvent();
          await quickDialog.getByRole('button', { name: tab, exact: true }).click();
          await quickTitle.fill(title);
          await quickDialog.locator('#quick-event-date').fill(today);
          await quickDialog.locator('#quick-event-notes').fill('Anotación de ' + tab);
          if (tab === 'Tarea') {
            await quickDialog.locator('#quick-event-time').fill('23:59');
          }
          if (tab !== 'Fecha importante') {
            await quickDialog.locator('#quick-event-course').selectOption(course.id);
          }
          await quickDialog.getByRole('button', { name: submit, exact: true }).click();
          await until(async () => (await request(endpoint, token)).some(x => x.title === title), 'persist ' + tab);
          const saved = (await request(endpoint, token)).find(x => x.title === title);
          assert.equal(tab === 'Tarea' ? saved.description : saved.notes, 'Anotación de ' + tab);
          if (tab === 'Tarea') assert.equal(saved.estimated_minutes, 60);
          await quickDialog.waitFor({ state: 'hidden' });
          await page.getByLabel('Cerrar aviso', { exact: true }).click();
          await page.reload({ waitUntil: 'domcontentloaded' });
          await calendarSection.waitFor();
          await calendarSection.getByText(title, { exact: true }).waitFor();
        });
      }

      await check('P2 Agenda plegable, cuenta atrás y detalle en ventana flotante', async () => {
        await go('/planner');
        assert.equal(await agendaToggle.getAttribute('aria-expanded'), 'false');
        await agendaToggle.click();
        await agendaDrawer.waitFor();
        assert.equal(await agendaToggle.getAttribute('aria-expanded'), 'true');
        const upcomingExamsCard = agendaDrawer.locator('section').filter({ hasText: 'Próximos exámenes' });
        await upcomingExamsCard.getByText('Examen de prueba', { exact: true }).waitFor();
        await upcomingExamsCard.getByText('Hoy', { exact: true }).waitFor();

        // Abrir detalle flotante de la tarea desde el calendario semanal y cerrarlo con Escape.
        await calendarSection.getByRole('button', { name: /Tarea de prueba/ }).click();
        const detailDialog = page.getByRole('dialog');
        await detailDialog.waitFor();
        await detailDialog.getByRole('heading', { name: 'Tarea de prueba', exact: true }).waitFor();
        await page.keyboard.press('Escape');
        await detailDialog.waitFor({ state: 'hidden' });

        // Pulsar "Ver agenda" en Agenda cambia a vista Día.
        const viewDayBtn = agendaDrawer.getByRole('button', { name: 'Ver agenda', exact: true });
        await viewDayBtn.click();
        await viewDayBtn.waitFor({ state: 'hidden' });
        assert.equal(
          await viewGroup.getByRole('button', { name: 'Día', exact: true }).getAttribute('aria-pressed'),
          'true',
        );
        await agendaDrawer.getByRole('button', { name: 'Cerrar agenda', exact: true }).click();
        await agendaDrawer.waitFor({ state: 'hidden' });
      });

      await check('P4 editar y mover tarea', async () => {
        await go('/planner');
        await viewGroup.getByRole('button', { name: 'Día', exact: true }).click();
        await calendarSection.getByRole('button', { name: 'Editar Tarea de prueba', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByLabel('Nombre de la tarea', { exact: true }).fill('Tarea editada');
        await dialog.getByLabel('Fecha de entrega', { exact: true }).fill(tomorrow);
        await dialog.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
        await until(
          async () =>
            (await request('/tasks', token)).some(
              x => x.title === 'Tarea editada' && x.due_at.startsWith(tomorrow),
            ),
          'edited task',
        );
        await page.reload({ waitUntil: 'domcontentloaded' });
        await viewGroup.waitFor();
        assert.equal(
          await calendarSection.getByRole('button', { name: 'Editar Tarea editada', exact: true }).count(),
          0,
        );
      });

      await check('P5 /schedule abre Horario, crea horario local y persiste', async () => {
        await go('/schedule');
        assert.equal(await tabTimetable.getAttribute('aria-selected'), 'true');
        const timetablePanel = page.locator('#planner-timetable');
        await timetablePanel.waitFor();
        await timetablePanel.locator('#planner-class-course').selectOption('');
        await timetablePanel.locator('#planner-class-title').fill('Franja local de prueba');
        const form = timetablePanel.locator('form').filter({ has: page.locator('#planner-class-title') });
        await form.getByRole('button', { name: 'Añadir Asignatura al Horario', exact: true }).click();
        const timetableRegion = timetablePanel.getByRole('region', { name: 'Horario semanal' });
        await timetableRegion.getByText('Franja local de prueba', { exact: true }).waitFor();
        await page.reload({ waitUntil: 'domcontentloaded' });
        assert.equal(await tabTimetable.getAttribute('aria-selected'), 'true');
        await page
          .locator('#planner-timetable')
          .getByRole('region', { name: 'Horario semanal' })
          .getByText('Franja local de prueba', { exact: true })
          .waitFor();
      });

      await check('P6-P8 persistencia de última vista por usuario, periodo y Hoy', async () => {
        await go('/planner');
        for (const [view, mode] of [['Mes', 'month'], ['Día', 'day'], ['Semana', 'week']]) {
          await viewGroup.getByRole('button', { name: view, exact: true }).click();
          const selected = viewGroup.getByRole('button', { name: view, exact: true, pressed: true });
          await selected.waitFor();
          assert.equal(
            await page.evaluate(id => localStorage.getItem('atlantium:planner-view:' + id), user.id),
            mode,
          );
          await page.reload({ waitUntil: 'domcontentloaded' });
          // La vista inicial es Semana hasta que el efecto restaura la preferencia del usuario.
          await selected.waitFor();
          await page.locator('#planner-calendar').getByLabel('Periodo siguiente', { exact: true }).click();
          await page.locator('#planner-calendar').getByLabel('Periodo anterior', { exact: true }).click();
          await page.locator('#planner-calendar').getByRole('button', { name: 'Hoy', exact: true }).click();
        }
        await calendarSection.getByText('Fecha de prueba', { exact: true }).waitFor();
      });

      await check('Filtros por asignatura, origen, fines de semana y clases coherentes con Agenda', async () => {
        // Añadir tarea en otra asignatura para verificar filtrado y no pérdida de eventos.
        await request('/tasks', token, 'POST', {
          title: 'Tarea de Sistemas',
          course_id: courseAlt.id,
          due_at: new Date(today + 'T23:59:00').toISOString(),
          estimated_minutes: 45,
        });
        await go('/planner');
        await viewGroup.getByRole('button', { name: 'Semana', exact: true }).click();
        await agendaToggle.click();
        await agendaDrawer.waitFor();

        // 1. Ocultar fines de semana: 7 -> 5 días.
        await filtersToggle.click();
        const popover = page.locator('#planner-filters-popover');
        await popover.waitFor();
        const hideWeekends = popover.getByLabel('Ocultar fines de semana');
        await hideWeekends.check();
        assert.equal(await calendarSection.locator('[data-week-day]').count(), 5);
        // Las pruebas de asignatura y origen usan eventos de hoy, incluso si es domingo.
        await hideWeekends.uncheck();
        assert.equal(await calendarSection.locator('[data-week-day]').count(), 7);

        // 2. Filtrar por asignatura: oculta evento de aula y tarea de otra asignatura en calendario y agenda.
        await popover.locator('#planner-filter-course').selectOption(course.id);
        await calendarSection.getByText('Examen de prueba', { exact: true }).waitFor();
        assert.equal(await calendarSection.getByText('Tarea de Sistemas', { exact: true }).count(), 0);
        assert.equal(await agendaDrawer.getByText('Tarea de Sistemas', { exact: true }).count(), 0);
        assert.equal(await calendarSection.getByText('Seminario de aula', { exact: true }).count(), 0);

        // 3. Limpiar filtros y filtrar por origen "Aulas".
        await popover.getByRole('button', { name: 'Limpiar filtros', exact: true }).click();
        assert.equal(await calendarSection.locator('[data-week-day]').count(), 7);
        await calendarSection.getByText('Tarea de Sistemas', { exact: true }).waitFor();
        await popover.getByRole('button', { name: 'Aulas', exact: true }).click();
        await calendarSection.getByText('Seminario de aula', { exact: true }).waitFor();
        assert.equal(await calendarSection.getByText('Examen de prueba', { exact: true }).count(), 0);
        assert.equal(await agendaDrawer.getByText('Examen de prueba', { exact: true }).count(), 0);

        await popover.getByRole('button', { name: 'Personal', exact: true }).click();
        await calendarSection.getByText('Examen de prueba', { exact: true }).waitFor();
        assert.equal(await calendarSection.getByText('Seminario de aula', { exact: true }).count(), 0);

        // 4. Restaurar origen "Todos" y activar clases del horario en el calendario.
        await popover.getByRole('button', { name: 'Todos', exact: true }).click();
        await popover.getByLabel('Mostrar clases del horario').check();
        await calendarSection.getByText('Franja local de prueba', { exact: true }).waitFor();
        await popover.getByRole('button', { name: 'Limpiar filtros', exact: true }).click();
        await page.keyboard.press('Escape');
        await popover.waitFor({ state: 'hidden' });
        await agendaDrawer.getByRole('button', { name: 'Cerrar agenda', exact: true }).click();
      });

      await check('Navegación por teclado en pestañas Calendario / Horario y densidades Esencial / Detallada', async () => {
        await go('/planner');
        await tabCalendar.focus();
        await page.keyboard.press('ArrowRight');
        await page.waitForFunction(() => document.activeElement?.id === 'planner-tab-timetable');
        assert.equal(await tabTimetable.getAttribute('aria-selected'), 'true');
        await page.keyboard.press('ArrowLeft');
        await page.waitForFunction(() => document.activeElement?.id === 'planner-tab-calendar');
        assert.equal(await tabCalendar.getAttribute('aria-selected'), 'true');

        // Cambiar a densidad Esencial sin perder eventos ni acciones.
        await page.evaluate(() => {
          const prefs = JSON.parse(localStorage.getItem('academic-autopilot-preferences') || '{}');
          localStorage.setItem('academic-autopilot-preferences', JSON.stringify({ ...prefs, density: 'essential' }));
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.locator('[data-planner-density="essential"]').waitFor();
        await calendarSection.getByText('Examen de prueba', { exact: true }).waitFor();
        await calendarSection.getByText('Tarea de Sistemas', { exact: true }).waitFor();
        await addEventButton.waitFor();

        // Restaurar densidad Detallada.
        await page.evaluate(() => {
          const prefs = JSON.parse(localStorage.getItem('academic-autopilot-preferences') || '{}');
          localStorage.setItem('academic-autopilot-preferences', JSON.stringify({ ...prefs, density: 'detailed' }));
        });
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.locator('[data-planner-density="detailed"]').waitFor();
      });

      await check('Resumen semanal con métricas reales y sin desbordamiento horizontal', async () => {
        await go('/planner');
        const summary = page.locator('[data-planner-summary]');
        await summary.getByText('Resumen de la semana', { exact: true }).waitFor();
        await summary.getByText('Exámenes', { exact: true }).waitFor();
        await summary.getByText('Entregas', { exact: true }).waitFor();
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
          `No horizontal scroll at ${viewport.width}px`,
        );
      });

      await check('P4 completar y borrar con confirmación', async () => {
        for (const title of ['Completar prueba', 'Borrar prueba']) {
          await request('/tasks', token, 'POST', {
            title,
            due_at: new Date(today + 'T23:59:00').toISOString(),
            estimated_minutes: 30,
          });
        }
        await go('/planner');
        await viewGroup.getByRole('button', { name: 'Día', exact: true }).click();
        await calendarSection.getByRole('button', { name: 'Completar Completar prueba', exact: true }).click();
        await until(
          async () => (await request('/tasks', token)).some(x => x.title === 'Completar prueba' && x.status === 'completed'),
          'completion',
        );
        await calendarSection.getByRole('button', { name: 'Quitar Borrar prueba', exact: true }).click();
        await calendarSection.getByRole('button', { name: 'Cancelar', exact: true }).click();
        assert.ok((await request('/tasks', token)).some(x => x.title === 'Borrar prueba'));
        await calendarSection.getByRole('button', { name: 'Quitar Borrar prueba', exact: true }).click();
        await calendarSection.getByRole('button', { name: 'Quitar', exact: true }).click();
        await until(async () => !(await request('/tasks', token)).some(x => x.title === 'Borrar prueba'), 'deletion');
      });

      await check('P5 editar, cancelar e importar horario', async () => {
        await go('/schedule');
        const timetablePanel = page.locator('#planner-timetable');
        const timetableRegion = timetablePanel.getByRole('region', { name: 'Horario semanal' });
        await timetablePanel.getByRole('button', { name: /Editar Franja local de prueba de/ }).click();
        await timetablePanel.locator('#planner-class-title').fill('Cambio cancelado');
        await timetablePanel.getByRole('button', { name: 'Cancelar', exact: true }).click();
        await timetableRegion.getByText('Franja local de prueba', { exact: true }).waitFor();
        await timetablePanel.getByRole('button', { name: /Editar Franja local de prueba de/ }).click();
        await timetablePanel.locator('#planner-class-title').fill('Franja editada');
        await timetablePanel.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page
          .locator('#planner-timetable')
          .getByRole('region', { name: 'Horario semanal' })
          .getByText('Franja editada', { exact: true })
          .waitFor();
        await page
          .locator('#planner-timetable input[type=file]')
          .setInputFiles({
            name: 'horario.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('lunes 10:00 - 11:00 Franja importada'),
          });
        await page.locator('#planner-timetable').getByRole('button', { name: 'Importar', exact: true }).click();
        await page.getByRole('status').filter({ hasText: '1 clase importada y sincronizada con tu cuenta.' }).waitFor();
        assert.ok((await request('/timetable', token)).length > 0);
      });

      await check('P6 celdas contiguas en Mes y P4 tarea en su fecha nueva', async () => {
        await go('/planner');
        await viewGroup.getByRole('button', { name: 'Mes', exact: true }).click();
        await calendarSection.getByText(/^1 examen · \d+ tareas? · 1 fecha importante$/).waitFor();
        if (tomorrowDate.getMonth() !== day.getMonth()) {
          await calendarSection.getByLabel('Periodo siguiente', { exact: true }).click();
        }
        const label = tomorrowDate.toLocaleDateString('es-ES', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
        });
        const capital = label.charAt(0).toUpperCase() + label.slice(1);
        await calendarSection.getByRole('button', { name: new RegExp('^' + capital + ':') }).click();
        await page.waitForFunction(
          () => document.querySelector('[data-planner-view]')?.getAttribute('data-planner-view') === 'day',
        );
        await calendarSection.getByRole('button', { name: 'Editar Tarea editada', exact: true }).waitFor();
      });

      await check('Ausencia de errores de consola y render', async () => {
        assert.deepEqual(errors, [], 'browser errors');
      });
    } finally {
      await context.close();
    }
  }

  // Capturas comparativas (1920x1080, 2560x1440, 390x844 en claro y oscuro) cuando SMOKE_OUTPUT está activo.
  if (shotsDir) {
    const { access_token: shotToken } = await request('/auth/register', null, 'POST', {
      email: `planner-shots-${Date.now()}@example.com`,
      password: 'PlannerShots123',
      full_name: 'Alejandro Prueba',
    });
    const shotUser = await request('/auth/me', shotToken);
    const histCourse = await request('/courses', shotToken, 'POST', { name: 'Historia', color: '#0066FF' });
    const bioCourse = await request('/courses', shotToken, 'POST', { name: 'Biología', color: '#34C759' });
    const nowDate = new Date();
    const keyOfDate = d =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const todayIso = keyOfDate(nowDate);
    const plus2 = new Date(nowDate);
    plus2.setDate(nowDate.getDate() + 2);
    await request('/grades', shotToken, 'POST', {
      title: 'Examen Historia',
      course_id: histCourse.id,
      graded_at: keyOfDate(plus2),
      is_exam: true,
      max_score: 10,
      weight: 30,
    });
    await request('/tasks', shotToken, 'POST', {
      title: 'Práctica de laboratorio',
      course_id: bioCourse.id,
      due_at: `${todayIso}T18:00:00`,
      estimated_minutes: 60,
    });
    await request('/important-dates', shotToken, 'POST', {
      title: 'Entrega de matrícula',
      date: todayIso,
      notes: 'Secretaría virtual',
    });
    await request('/timetable', shotToken, 'POST', {
      course_id: histCourse.id,
      title: 'Historia',
      day_of_week: (nowDate.getDay() + 6) % 7,
      start_time: '09:00',
      end_time: '10:00',
      location: 'Aula 204',
    });

    for (const cfg of [
      { width: 1920, height: 1080, theme: 'light', file: 'planner-1920-light-week.png', openAgenda: false, tab: 'calendar' },
      { width: 1920, height: 1080, theme: 'dark', file: 'planner-1920-dark-week.png', openAgenda: false, tab: 'calendar' },
      { width: 1920, height: 1080, theme: 'light', file: 'planner-1920-light-agenda.png', openAgenda: true, tab: 'calendar' },
      { width: 1920, height: 1080, theme: 'dark', file: 'planner-1920-dark-timetable.png', openAgenda: false, tab: 'timetable' },
      { width: 2560, height: 1440, theme: 'light', file: 'planner-2560-light.png', openAgenda: true, tab: 'calendar' },
      { width: 2560, height: 1440, theme: 'dark', file: 'planner-2560-dark.png', openAgenda: false, tab: 'calendar' },
      { width: 390, height: 844, theme: 'light', file: 'planner-390-light.png', openAgenda: false, tab: 'calendar' },
      { width: 390, height: 844, theme: 'dark', file: 'planner-390-dark.png', openAgenda: false, tab: 'calendar' },
    ]) {
      const ctx = await browser.newContext({
        viewport: { width: cfg.width, height: cfg.height },
        serviceWorkers: 'block',
      });
      try {
        await ctx.addInitScript(
          ({ token, user, theme }) => {
            localStorage.setItem('autopilot_token', token);
            localStorage.setItem('autopilot_user', JSON.stringify(user));
            localStorage.setItem('hasCompletedOnboarding_v1', 'true');
            localStorage.setItem('academic-autopilot-theme-v18', theme);
            localStorage.setItem(
              'academic-autopilot-preferences',
              JSON.stringify({
                density: 'detailed',
                gradients: false,
                interfaceStyle: 'glass',
                performanceProfile: 'quality',
                animationLevel: 'standard',
              }),
            );
          },
          { token: shotToken, user: shotUser, theme: cfg.theme },
        );
        const p = await ctx.newPage();
        await p.goto(WEB + (cfg.tab === 'timetable' ? '/schedule' : '/planner'), {
          waitUntil: 'domcontentloaded',
        });
        await p.locator(`[data-planner-section="${cfg.tab}"]`).waitFor({ timeout: 30000 });
        await p.waitForTimeout(500);
        if (cfg.openAgenda) {
          await p.locator('#planner-calendar').getByRole('button', { name: 'Agenda', exact: true }).click();
          await p.locator('#planner-agenda-drawer').waitFor();
          await p.waitForTimeout(300);
        }
        assert.ok(
          await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
          `Overflow in screenshot ${cfg.file}`,
        );
        await p.screenshot({ path: path.join(shotsDir, cfg.file), fullPage: false });
      } finally {
        await ctx.close();
      }
    }
  }

  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(reports, null, 2));
  console.log(
    JSON.stringify({
      passed: reports.filter(x => x.status === 'passed').length,
      pending: reports.filter(x => x.status === 'pending').length,
      output,
    }),
  );
  if (reports.some(x => x.status === 'pending')) process.exitCode = 1;
}

main()
  .catch(error => {
    console.error(error);
    for (const server of servers) {
      console.error(server.log.replace(/([?&]token=)[^\s"'<>]+/g, '$1[REDACTED]'));
    }
    process.exitCode = 1;
  })
  .finally(async () => {
    if (browser) await browser.close();
    for (const { child } of servers.reverse()) {
      if (child.exitCode !== null) continue;
      if (process.platform === 'win32') child.kill();
      else {
        try {
          process.kill(-child.pid, 'SIGTERM');
        } catch {
          child.kill();
        }
      }
    }
  });
