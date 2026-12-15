const assert = require('node:assert/strict');

async function verifyPlannerQuick(browser, { WEB, request }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `planner-quick-${Date.now()}@example.com`,
    password: 'PlannerQuickTest123',
    full_name: 'Alumna de prueba',
  });
  const user = await request('/auth/me', token);
  const course = await request('/courses', token, 'POST', { name: 'Física', color: '#0066ff' });
  for (const [day, score] of [['03', 0], ['10', null], ['14', null], ['23', null]]) {
    await request('/grades', token, 'POST', {
      course_id: course.id, title: 'Control ' + day, is_exam: true,
      graded_at: '2027-03-' + day, score,
    });
  }

  const context = await browser.newContext({
    viewport: { width: 320, height: 640 }, serviceWorkers: 'block',
    timezoneId: 'Europe/Madrid', locale: 'es-ES', reducedMotion: 'reduce',
  });
  try {
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('academic-autopilot-preferences', JSON.stringify({ density: 'detailed' }));
    }, { token, user });
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date('2027-03-14T20:00:00+01:00'));
    await page.goto(WEB + '/planner', { waitUntil: 'domcontentloaded' });
    await page.getByText('1 examen sin nota', { exact: true }).waitFor();
    const open = page.getByRole('button', { name: 'Añadir evento al calendario', exact: true });
    await open.click();
    const form = page.locator('#planner-quick-event');
    await form.getByRole('button', { name: 'Tarea', exact: true }).click();
    const field = name => form.getByLabel(name, { exact: true });
    const submit = form.getByRole('button', { name: 'Añadir tarea', exact: true });
    await field('Título').fill('Informe de laboratorio');
    await field('Asignatura').selectOption(course.id);
    // Las pulsaciones individuales descubren saltos de foco que fill() no detecta.
    await field('Notas').pressSequentially('Traer regla', { delay: 45 });
    assert.equal(await field('Notas').inputValue(), 'Traer regla');
    assert.equal(await field('Título').inputValue(), 'Informe de laboratorio');
    await field('Duración en minutos').fill('45');
    await field('Prioridad').selectOption('urgent');
    assert.ok(await form.evaluate(el => el.scrollWidth <= el.clientWidth + 1));

    await field('Fecha').fill('2027-03-13');
    await form.getByText(/Historial \/ Vencidas/).waitFor({ timeout: 5000 });
    await field('Fecha').fill('2027-03-28');
    assert.equal(await form.getByText(/Historial \/ Vencidas/).count(), 0);
    await field('Hora').fill('02:30');
    await submit.click();
    await form.getByRole('alert').filter({ hasText: /hora no existe/i }).waitFor();
    assert.equal((await request('/tasks', token)).length, 0);
    assert.equal(await field('Notas').inputValue(), 'Traer regla');
    await field('Fecha').fill('2027-03-17');
    await field('Hora').fill('18:35');

    // Un POST confirmado no se debe repetir porque falle el refresco posterior.
    let posts = 0;
    await page.route('**/api/v1/tasks', route => {
      if (route.request().method() === 'GET') {
        return route.fulfill({ status: 500, json: { detail: 'Lista temporalmente inaccesible' } });
      }
      if (route.request().method() === 'POST') posts++;
      return route.continue();
    });
    await submit.click();
    await form.waitFor({ state: 'hidden' });
    await page.locator('#planner-calendar').getByText('Informe de laboratorio', { exact: true }).first().waitFor();
    assert.equal(posts, 1);
    const tasks = await request('/tasks', token);
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].course_id, course.id);
    assert.equal(tasks[0].description, 'Traer regla');
    assert.equal(tasks[0].priority, 'urgent');
    assert.equal(tasks[0].estimated_minutes, 45);
    assert.ok(tasks[0].due_at.startsWith('2027-03-17T17:35:00'));

    await page.unroute('**/api/v1/tasks');
    const calendar = page.locator('#planner-calendar');
    await calendar.getByRole('button', { name: 'Día', exact: true }).click();
    await calendar.getByRole('button', { name: 'Nueva', exact: true }).click();
    await calendar.getByLabel('Título de la tarea', { exact: true }).fill('Cuaderno de prácticas');
    await calendar.getByLabel('Minutos estimados').fill('35');
    await calendar.getByRole('button', { name: 'Añadir', exact: true }).click();
    await calendar.getByRole('button', { name: 'Editar Cuaderno de prácticas', exact: true }).waitFor();
    const dayTask = (await request('/tasks', token)).find(task => task.title === 'Cuaderno de prácticas');
    assert.equal(dayTask.estimated_minutes, 35);
    assert.ok(dayTask.due_at.startsWith('2027-03-17T22:59:00'));
  } finally {
    await context.close();
  }
}

module.exports = { verifyPlannerQuick };
