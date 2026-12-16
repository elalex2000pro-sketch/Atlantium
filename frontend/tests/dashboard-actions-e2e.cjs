const assert = require('node:assert/strict');

async function verifyDashboardActions(browser, { WEB, request, token, user, course }) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 980 }, serviceWorkers: 'block',
    reducedMotion: 'reduce', locale: 'es-ES', timezoneId: 'Europe/Madrid',
  });
  const errors = [];
  try {
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('academic-autopilot-preferences', JSON.stringify({
        density: 'detailed', gradients: false, interfaceStyle: 'glass',
      }));
    }, { token, user });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    const [yesterday, today, tomorrow, later] = await page.evaluate(() =>
      [-1, 0, 1, 4].map(delta => {
        const date = new Date();
        date.setDate(date.getDate() + delta);
        return new Intl.DateTimeFormat('sv-SE').format(date);
      }),
    );
    for (const [title, date] of [['Fin de trimestre', later], ['Visita anterior', yesterday], ['Entregar matrícula', today]]) {
      await request('/important-dates', token, 'POST', { title, date });
    }
    await request('/grades', token, 'POST', {
      title: 'Control de funciones', course_id: course.id, is_exam: true, graded_at: tomorrow, max_score: 10,
    });
    const past = await request('/grades', token, 'POST', {
      title: 'Control de álgebra', course_id: course.id, is_exam: true, graded_at: yesterday, max_score: 20,
    });
    let planReady = false;
    let prematureAgenda = false;
    await page.route('**/api/v1/tasks/optimized', async route => {
      await new Promise(resolve => setTimeout(resolve, 180));
      const response = await route.fetch();
      planReady = true;
      await route.fulfill({ response });
    });
    page.on('request', req => {
      if (new URL(req.url()).pathname === '/api/v1/schedule/today' && !planReady) prematureAgenda = true;
    });
    await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('region', { name: 'Estadísticas de estudio' }).waitFor();
    assert.equal(prematureAgenda, false, 'La agenda debe esperar al recálculo del plan.');
    const dates = page.getByRole('region', { name: 'Próximas fechas' });
    await dates.getByText('Entregar matrícula', { exact: true }).waitFor();
    assert.equal(await dates.getByText('Visita anterior').count(), 0);
    await dates.getByRole('button', { name: 'Ver las 3 fechas' }).click();
    const text = await dates.innerText();
    assert.ok(text.includes('Control de funciones') && text.includes('Fin de trimestre'));
    assert.ok(text.indexOf('Entregar matrícula') < text.indexOf('Control de funciones'));
    assert.ok(text.indexOf('Control de funciones') < text.indexOf('Fin de trimestre'));
    await dates.getByRole('button', { name: 'Editar examen Control de funciones' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar', exact: true }).click();
    const score = page.getByLabel('Nota de Control de álgebra', { exact: true });
    await score.fill('8,5');
    await page.getByRole('button', { name: 'Anotar más tarde' }).click();
    await score.waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Mostrar notas pendientes' }).click();
    assert.equal(await score.inputValue(), '8,5');
    await score.press('Enter');
    await score.waitFor({ state: 'hidden' });
    assert.equal((await request('/grades', token)).find(g => g.id === past.id).score, 17);
    const trigger = page.getByRole('button', { name: 'Nueva tarea', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Nueva tarea', exact: true });
    const title = dialog.getByLabel('Nombre de la tarea', { exact: true });
    await title.waitFor();
    assert.ok(await title.evaluate(node => document.activeElement === node));
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await trigger.evaluate(node => document.activeElement === node));
    await page.setViewportSize({ width: 320, height: 650 });
    await trigger.click();
    await title.fill('Ensayo sobre texturas');
    await dialog.getByLabel('Asignatura', { exact: true }).selectOption(course.id);
    await dialog.getByRole('button', { name: 'Mañana', exact: true }).click();
    assert.equal(await dialog.getByLabel('Fecha de entrega', { exact: true }).inputValue(), tomorrow);
    await dialog.getByLabel('Hora', { exact: true }).fill('00:35');
    await dialog.getByLabel('Duración estimada', { exact: true }).fill('35');
    await dialog.getByLabel('Notas', { exact: true }).fill('Revisar el esquema primero.');
    assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
    let writes = 0;
    let payload;
    await page.route('**/api/v1/tasks', async route => {
      if (route.request().method() === 'POST') payload = route.request().postDataJSON();
      if (route.request().method() === 'POST' && ++writes === 1) {
        return route.fulfill({ status: 503, json: { detail: 'Prueba de red. Vuelve a intentarlo.' } });
      }
      await route.continue();
    });
    const create = dialog.getByRole('button', { name: 'Crear tarea', exact: true });
    await create.click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await title.inputValue(), 'Ensayo sobre texturas');
    await create.click();
    await dialog.waitFor({ state: 'hidden' });
    const list = page.locator('[data-panel-id="tasks"]');
    await list.getByText('Ensayo sobre texturas', { exact: true }).waitFor();
    assert.equal(writes, 2);
    const created = (await request('/tasks', token)).filter(t => t.title === 'Ensayo sobre texturas');
    assert.equal(created.length, 1);
    assert.equal(created[0].course_id, course.id);
    assert.equal(created[0].estimated_minutes, 35);
    const due = await page.evaluate(day => new Date(day + 'T00:35:00').toISOString(), tomorrow);
    assert.equal(payload.due_at, due);
    // SQLite anterior a la normalización de #180 devuelve la hora UTC sin sufijo.
    const stored = created[0].due_at;
    assert.equal(Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(stored) ? stored : stored + 'Z'), Date.parse(due));
    assert.equal(created[0].description, 'Revisar el esquema primero.');
    await page.setViewportSize({ width: 1440, height: 980 });
    await list.getByRole('button', { name: 'Editar Ensayo sobre texturas', exact: true }).click();
    const edit = page.getByRole('dialog', { name: 'Editar tarea', exact: true });
    const notes = edit.getByLabel('Notas', { exact: true });
    assert.equal(await notes.inputValue(), 'Revisar el esquema primero.');
    await notes.fill('Corregir la conclusión.');
    await edit.getByRole('button', { name: 'Guardar cambios' }).click();
    await edit.waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await list.getByText('Ensayo sobre texturas', { exact: true }).waitFor();
    const saved = await request('/tasks/' + created[0].id, token);
    assert.equal(saved.description, 'Corregir la conclusión.');
    assert.equal(saved.due_at, created[0].due_at);
    assert.ok((await request('/important-dates', token)).some(item => item.date === yesterday));
    assert.equal(await page.getByRole('button', { name: 'Nuevo examen', exact: true }).count(), 0);
    await trigger.click();
    const createDialog = page.getByRole('dialog', { name: 'Nueva tarea', exact: true });
    await createDialog.getByRole('tab', { name: 'Tarea', exact: true }).waitFor();
    await createDialog.getByRole('tab', { name: 'Examen', exact: true }).click();
    const examDialog = page.getByRole('dialog', { name: 'Nuevo examen', exact: true });
    const examTitle = examDialog.locator('#exam-title');
    await examTitle.waitFor();
    await page.keyboard.press('Escape');
    await examDialog.waitFor({ state: 'hidden' });
    assert.ok(await trigger.evaluate(node => document.activeElement === node));
    await trigger.click();
    await createDialog.getByRole('tab', { name: 'Examen', exact: true }).click();
    await examTitle.fill('Parcial de geometría');
    await examDialog.locator('#exam-course').selectOption(course.id);
    await examDialog.locator('#exam-date').fill(later);
    await examDialog.getByRole('button', { name: 'Añadir examen', exact: true }).click();
    await examDialog.waitFor({ state: 'hidden' });
    await page.getByText('Examen guardado, pendiente de nota.', { exact: true }).waitFor();
    await dates.getByRole('button', { name: 'Ver las 4 fechas' }).click();
    await dates.getByText('Parcial de geometría', { exact: true }).waitFor();
    const createdExam = (await request('/grades', token)).find(g => g.title === 'Parcial de geometría');
    assert.ok(createdExam && createdExam.is_exam && createdExam.course_id === course.id);
    const unavailable = '**/api/v1/{tasks,important-dates}';
    await page.route(unavailable, route => route.fulfill({
      status: 500, json: { detail: 'Servicio temporalmente no disponible' },
    }));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await list.getByRole('alert').waitFor();
    assert.equal(await list.getByText('Todo al día').count(), 0);
    await page.getByText('Faltan datos de las próximas fechas.').waitFor();
    await page.unroute(unavailable);
    await page.getByRole('button', { name: 'Replanificar' }).click();
    await list.getByText('Ensayo sobre texturas', { exact: true }).waitFor();
    await dates.getByText('Entregar matrícula', { exact: true }).waitFor();
    await page.getByRole('link', { name: 'Abrir planificador' }).click();
    await page.waitForURL(url => url.pathname === '/planner');
    await page.getByRole('button', { name: 'Agenda', exact: true }).click();
    const plannerAgenda = page.getByRole('complementary', { name: 'Agenda lateral' });
    await plannerAgenda.getByText('Parcial de geometría', { exact: true }).waitFor();
    await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
    await page.getByRole('link', { name: 'Configurar disponibilidad' }).click();
    const target = page.locator('#setting-availability');
    await target.waitFor();
    await page.waitForFunction(() => document.activeElement?.id === 'setting-availability');
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

module.exports = { verifyDashboardActions };
