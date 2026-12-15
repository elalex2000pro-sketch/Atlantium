const assert = require('node:assert/strict');

const VIEWPORT = { width: 390, height: 844 };

async function waitPageReady(page) {
  await page.waitForFunction(() => {
    const main = document.querySelector('main');
    if (!main) return false;
    const text = (main.textContent || '').trim();
    return text.length > 20 && !/^Cargando[^.]*[.¡…]*$/.test(text);
  }, undefined, { timeout: 30000 });
  await page.waitForTimeout(350);
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    metrics.scrollWidth <= metrics.innerWidth + 1,
    `${label}: horizontal overflow (${metrics.scrollWidth} > ${metrics.innerWidth})`,
  );
}

async function assertMobileNavUsable(page, label) {
  const nav = page.locator('[data-mobile-nav]').first();
  await nav.waitFor({ state: 'visible', timeout: 15000 });
  const box = await nav.boundingBox();
  assert.ok(box && box.width > 200 && box.height > 40, `${label}: mobile nav not rendered`);
  assert.ok(box.x >= -1 && box.x + box.width <= VIEWPORT.width + 1, `${label}: mobile nav exceeds viewport width`);
}

async function checkMoreMenu(page, theme) {
  const bar = page.locator('[data-mobile-nav]');
  const button = bar.getByRole('button', { name: 'Más secciones' });
  const sheet = page.getByRole('dialog', { name: 'Más secciones' });
  const originalOverflow = await page.evaluate(() => document.body.style.overflow);
  const labels = async (container) => container.locator('a span:last-child').evaluateAll((spans) =>
    spans.filter((span) => span.scrollWidth > span.clientWidth + 1).map((span) => span.textContent));

  await page.setViewportSize({ width: 320, height: 568 });
  await page.evaluate(() => document.fonts.ready);
  await button.press('Enter');
  await sheet.waitFor();
  assert.deepEqual(await labels(bar), [], theme + ' etiquetas de la barra a 320 px');
  assert.deepEqual(await labels(sheet), [], theme + ' etiquetas del menú a 320 px');
  assert.equal(await sheet.evaluate((el) => el.matches(':modal')), true);
  assert.notEqual(await sheet.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.equal(await page.evaluate(() => document.body.style.overflow), 'hidden');
  for (const key of ['Shift+Tab', 'Tab', ...Array(12).fill('Tab')]) {
    await page.keyboard.press(key);
    assert.ok(await sheet.evaluate((el) => el.contains(document.activeElement)), 'El teclado se mantiene en Más');
  }
  await page.keyboard.press('Escape');
  await sheet.waitFor({ state: 'hidden' });
  await page.waitForFunction((overflow) => document.body.style.overflow === overflow, originalOverflow);
  assert.ok(await button.evaluate((el) => el === document.activeElement));

  await button.click();
  await sheet.waitFor();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator('#mobile-more-sheet').waitFor({ state: 'detached' });
  await page.setViewportSize(VIEWPORT);
  assert.equal(await button.getAttribute('aria-expanded'), 'false');
  await button.click();
  await sheet.waitFor();
  await page.mouse.click(4, 4);
  await sheet.waitFor({ state: 'hidden' });
}

async function assertDialogFitsViewport(page, label) {
  const dialog = page.getByRole('dialog').last();
  await dialog.waitFor({ state: 'visible', timeout: 15000 });
  await dialog.evaluate(async (el) => {
    const animations = el.getAnimations ? el.getAnimations() : [];
    await Promise.allSettled(animations.map((a) => a.finished));
  });
  const box = await dialog.boundingBox();
  assert.ok(box && box.width > 100 && box.height > 80, `${label}: dialog box missing`);
  assert.ok(
    box.x >= -1 && box.x + box.width <= VIEWPORT.width + 1.5,
    `${label}: dialog exceeds horizontal viewport (x=${box.x}, w=${box.width})`,
  );
  assert.ok(
    box.y >= -1 && box.y + box.height <= VIEWPORT.height + 1.5,
    `${label}: dialog exceeds vertical viewport (y=${box.y}, h=${box.height})`,
  );
  return { dialog, box };
}

async function seedMobileData(request, token) {
  const suffix = Date.now().toString(36);
  const course1 = await request('/courses', token, 'POST', {
    name: `Matemáticas Móvil ${suffix}`,
    teacher: 'Laura Gómez',
    code: 'MAT-201',
    color: '#0066FF',
  });
  const course2 = await request('/courses', token, 'POST', {
    name: `Física Aplicada ${suffix}`,
    teacher: 'Carlos Ruiz',
    code: 'FYQ-104',
    color: '#10B981',
  });

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const inTwoDays = new Date(Date.now() + 48 * 60 * 60 * 1000);
  const inThreeDays = new Date(Date.now() + 72 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

  await request('/tasks', token, 'POST', {
    title: 'Ejercicios de cálculo diferencial tema 4',
    course_id: course1.id,
    priority: 'urgent',
    estimated_minutes: 45,
    due_at: tomorrow.toISOString(),
  });
  await request('/tasks', token, 'POST', {
    title: 'Informe de laboratorio de cinemática',
    course_id: course2.id,
    priority: 'short_task',
    estimated_minutes: 60,
    due_at: inTwoDays.toISOString(),
  });

  const examTitle = `Examen parcial móvil ${suffix}`;
  await request('/grades', token, 'POST', {
    title: examTitle,
    course_id: course1.id,
    score: 8.5,
    max_score: 10,
    weight: 30,
    is_exam: true,
    graded_at: fmtDate(inTwoDays),
  });

  await request('/important-dates', token, 'POST', {
    title: 'Entrega de memoria del proyecto',
    date: fmtDate(inThreeDays),
    notes: 'Revisar bibliografía',
  });

  const timetableTitle = `Matemáticas Móvil ${suffix}`;
  await request('/timetable', token, 'POST', {
    day_of_week: 0,
    start_time: '09:00',
    end_time: '10:30',
    title: timetableTitle,
    course_id: course1.id,
  });

  const notebook = await request('/notebooks', token, 'POST', {
    title: `Apuntes Móvil ${suffix}`,
    content: '# Derivadas\n\nRegla de la cadena y aplicaciones.',
  });
  await request('/flashcards', token, 'POST', {
    front: '¿Cuál es la derivada de sen(x)?',
    back: 'cos(x)',
    notebook_id: notebook.id,
  });

  return { examTitle, timetableTitle };
}

async function verifyMobileLayout(browser, { WEB, request, token: existingToken, user: existingUser }) {
  let token = existingToken;
  let user = existingUser;
  if (!token || !user) {
    const auth = await request('/auth/register', null, 'POST', {
      email: `mobile-layout-${Date.now()}@example.com`,
      password: 'MobileLayoutTest123',
      full_name: 'Estudiante Móvil',
    });
    token = auth.access_token;
    user = await request('/auth/me', token);
  }

  const { examTitle, timetableTitle } = await seedMobileData(request, token);

  for (const theme of ['light', 'dark']) {
    const context = await browser.newContext({
      viewport: VIEWPORT,
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    });
    await context.addInitScript(({ token, user, theme }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('academic-autopilot-theme-v18', theme);
    }, { token, user, theme });

    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(`${theme}: ${error.message}`));

    try {
      // 1. Dashboard (/) + mobile nav + NotificationPanel
      await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await assertNoHorizontalOverflow(page, `${theme} /`);
      await assertMobileNavUsable(page, `${theme} /`);
      await checkMoreMenu(page, theme);

      const bell = page.getByRole('button', { name: /Notificaciones/i }).first();
      await bell.click();
      await assertDialogFitsViewport(page, `${theme} / NotificationPanel`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);

      // Navigate via MobileNavigationBar to Planificador
      await page.locator('[data-mobile-nav]').getByRole('link', { name: 'Planificador', exact: true }).click();
      await page.waitForURL((url) => url.pathname === '/planner', { timeout: 20000 });
      await waitPageReady(page);
      await assertNoHorizontalOverflow(page, `${theme} /planner`);
      await assertMobileNavUsable(page, `${theme} /planner`);

      // 2. Planner views (Mes, Semana, Día) + Quick Event dialog + Exam dialog + Horario
      for (const viewName of ['Mes', 'Semana', 'Día']) {
        const viewBtn = page.getByRole('button', { name: viewName, exact: true }).first();
        await viewBtn.click();
        await page.waitForTimeout(200);
        await assertNoHorizontalOverflow(page, `${theme} /planner (${viewName})`);
      }

      // Open Nuevo evento dialog and verify it fits cleanly above mobile nav
      await page.locator('button').filter({ hasText: 'Nuevo evento' }).first().click();
      const { box: quickBox } = await assertDialogFitsViewport(page, `${theme} /planner Nuevo evento`);
      const navBox = await page.locator('[data-mobile-nav]').first().boundingBox();
      assert.ok(
        navBox && quickBox.y + quickBox.height <= navBox.y + 4,
        `${theme} /planner Nuevo evento overlaps mobile nav (dlgBottom=${quickBox.y + quickBox.height}, navTop=${navBox?.y})`,
      );
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);

      // Open Exam dialog from Semana view and verify footer fits inside viewport
      await page.getByRole('button', { name: 'Semana', exact: true }).first().click();
      await page.waitForTimeout(200);
      const examBtn = page.getByText(examTitle).first();
      if (await examBtn.isVisible().catch(() => false)) {
        await examBtn.click();
        const { dialog: examDialog } = await assertDialogFitsViewport(page, `${theme} /planner ExamDialog`);
        const saveBtn = examDialog.getByRole('button', { name: /Guardar cambios/i });
        const saveBox = await saveBtn.boundingBox();
        assert.ok(
          saveBox && saveBox.y + saveBox.height <= VIEWPORT.height + 1,
          `${theme} /planner ExamDialog submit button off-screen`,
        );
        await page.keyboard.press('Escape');
        await page.waitForTimeout(150);
      }

      // Horario tab: verify no page overflow and compact edit button (not inflated to 44x44 over text)
      await page.locator('button, [role="tab"]').filter({ hasText: /^Horario$/ }).first().click();
      await page.waitForTimeout(350);
      await assertNoHorizontalOverflow(page, `${theme} /planner Horario`);
      const editTimetableBtn = page.getByRole('button', { name: new RegExp(`^Editar ${timetableTitle}`) }).first();
      await editTimetableBtn.waitFor({ state: 'visible', timeout: 15000 });
      const editBtnBox = await editTimetableBtn.boundingBox();
      assert.ok(
        editBtnBox && editBtnBox.width <= 32 && editBtnBox.height <= 32,
        `${theme} /planner Horario edit button inflated (${editBtnBox?.width}x${editBtnBox?.height})`,
      );

      // 3. Académico (/academics) + Nueva asignatura dialog
      await page.goto(WEB + '/academics', { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await assertNoHorizontalOverflow(page, `${theme} /academics`);
      await assertMobileNavUsable(page, `${theme} /academics`);
      await page.locator('button').filter({ hasText: 'Nueva asignatura' }).first().click();
      await assertDialogFitsViewport(page, `${theme} /academics Nueva asignatura`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);

      // 4. Repaso (/review) + Mazos / Minijuegos / Modo examen
      await page.goto(WEB + '/review', { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await assertNoHorizontalOverflow(page, `${theme} /review`);
      await assertMobileNavUsable(page, `${theme} /review`);
      for (const tabName of ['Mazos', 'Minijuegos', 'Modo examen']) {
        const btn = page.getByRole('button', { name: tabName, exact: true }).first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.click();
          await page.waitForTimeout(200);
          await assertNoHorizontalOverflow(page, `${theme} /review (${tabName})`);
        }
      }

      // 5. Ajustes (/settings) + categories
      await page.goto(WEB + '/settings', { waitUntil: 'domcontentloaded' });
      await waitPageReady(page);
      await assertNoHorizontalOverflow(page, `${theme} /settings`);
      await assertMobileNavUsable(page, `${theme} /settings`);
      const settingsTabs = await page.locator('.settings-layout [role="tab"]').all();
      for (const tab of settingsTabs) {
        const label = (await tab.innerText()).trim().replace(/\s+/g, ' ');
        await tab.click();
        await page.waitForTimeout(150);
        await assertNoHorizontalOverflow(page, `${theme} /settings (${label})`);
      }

      assert.deepEqual(errors, [], `Mobile layout pageerrors (${theme})`);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyMobileLayout };
