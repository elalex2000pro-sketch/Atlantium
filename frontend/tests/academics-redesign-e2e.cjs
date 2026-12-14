const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function makeContext(browser, { viewport, token, user, theme, density = 'detailed' }) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  await context.addInitScript(
    ({ token, user, theme, density }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('academic-autopilot-theme-v18', theme);
      localStorage.setItem(
        'academic-autopilot-preferences',
        JSON.stringify({
          density,
          gradients: false,
          animationLevel: 'standard',
          performanceProfile: 'quality',
          interfaceStyle: 'glass',
        }),
      );
    },
    { token, user, theme, density },
  );
  return context;
}

async function assertFocusStaysInDialog(page, dialog, steps = 10) {
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Tab');
    const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
    assert.equal(inside, true, `Tab ${i + 1} must stay inside dialog`);
  }
  for (let i = 0; i < steps; i++) {
    await page.keyboard.press('Shift+Tab');
    const inside = await dialog.evaluate((el) => el.contains(document.activeElement));
    assert.equal(inside, true, `Shift+Tab ${i + 1} must stay inside dialog`);
  }
}

async function verifyAcademicsRedesign(browser, { WEB, request, output }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `academics-redesign-${Date.now()}@example.com`,
    password: 'AcademicsTest123',
    full_name: 'Estudiante Prueba',
  });
  const user = await request('/auth/me', token);

  const firstExam = await makeContext(browser, {
    viewport: { width: 390, height: 844 }, token, user, theme: 'light',
  });
  try {
    await require('./grade-forms-e2e.cjs').verifyUnassignedExam(await firstExam.newPage(), { WEB, request, token });
  } finally {
    await firstExam.close();
  }

  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const pad = (n) => String(n).padStart(2, '0');
  const examDate = `${yesterday.getFullYear()}-${pad(yesterday.getMonth() + 1)}-${pad(yesterday.getDate())}`;

  const seedCourses = [
    {
      name: 'Matemáticas',
      teacher: 'Laura Gómez',
      code: 'MAT-201',
      color: '#0066FF',
      grades: [
        { title: 'Parcial Álgebra', score: 7.8, max_score: 10, weight: 25, graded_at: '2026-10-05', trimester: 1, unit: '1' },
        { title: 'Práctica Funciones', score: 8.4, max_score: 10, weight: 25, graded_at: '2026-10-22', trimester: 1, unit: '2' },
        { title: 'Examen Geometría', score: 9.1, max_score: 10, weight: 30, graded_at: '2026-11-12', trimester: 1, unit: '3', is_exam: true },
        { title: 'Control Estadística', score: 8.8, max_score: 10, weight: 20, graded_at: '2026-11-26', trimester: 1, unit: '4' },
      ],
    },
    {
      name: 'Biología',
      teacher: 'Elena Martín',
      code: 'BIO-110',
      color: '#10B981',
      grades: [
        { title: 'Práctica microscopio', score: 8.9, max_score: 10, weight: 30, graded_at: '2026-10-10', trimester: 1, unit: '1' },
        { title: 'Examen Genética', score: 9.4, max_score: 10, weight: 40, graded_at: '2026-11-05', trimester: 1, unit: '2', is_exam: true },
      ],
    },
    {
      name: 'Filosofía',
      teacher: null,
      code: 'FIL-101',
      color: '#64748B',
      grades: [],
    },
  ];

  for (const c of seedCourses) {
    const created = await request('/courses', token, 'POST', {
      name: c.name,
      teacher: c.teacher,
      code: c.code,
      color: c.color,
    });
    for (const g of c.grades) {
      await request('/grades', token, 'POST', { course_id: created.id, ...g });
    }
  }

  // 1. Detailed density: neutral empty state, evolution chart, modal focus trap, ExamDialog layering, CRUD, persistent sort, Dashboard & Planner sync
  {
    const ctx = await makeContext(browser, {
      viewport: { width: 1440, height: 960 },
      token,
      user,
      theme: 'light',
      density: 'detailed',
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    try {
      await page.goto(WEB + '/academics');
      await page.getByRole('heading', { name: 'Académico', exact: true }).waitFor();

      // Neutral empty state for Filosofía (no grades): "—" and no fake 0.0
      const filoCard = page.getByRole('button').filter({ hasText: 'Filosofía' }).first();
      const filoText = await filoCard.innerText();
      assert.ok(filoText.includes('—'), 'Ungraded course must show neutral —');
      assert.ok(!filoText.includes('0.0') && !filoText.includes('0,0'), 'Ungraded course must not show fake 0');

      // Detailed density shows SVG evolution chart on Matemáticas and discrete neutral state on Filosofía,
      // and all subject cards share identical dimensions.
      const mathCard = page.getByRole('button').filter({ hasText: 'Matemáticas' }).first();
      assert.equal(await mathCard.locator('svg[role="img"]').count(), 1, 'Detailed mode must show real evolution chart');
      assert.equal(await filoCard.locator('[data-evolution-empty]').count(), 1, 'Course with <2 grades must show discrete neutral evolution placeholder');

      const detailedBoxes = await Promise.all(
        ['Matemáticas', 'Biología', 'Filosofía'].map((name) =>
          page.getByRole('button').filter({ hasText: name }).first().boundingBox(),
        ),
      );
      for (const box of detailedBoxes) {
        assert.ok(box, 'Course card boundingBox must exist');
        assert.ok(Math.abs(box.height - detailedBoxes[0].height) <= 1, `Detailed cards must have equal height (${box.height} vs ${detailedBoxes[0].height})`);
        assert.ok(Math.abs(box.width - detailedBoxes[0].width) <= 1, `Detailed cards must have equal width (${box.width} vs ${detailedBoxes[0].width})`);
      }

      // "Nueva asignatura" modal: initial focus, Tab/Shift+Tab trap, Escape & focus restore
      const newCourseBtn = page.getByRole('button', { name: 'Nueva asignatura' });
      await newCourseBtn.click();
      const newDialog = page.getByRole('dialog', { name: 'Nueva asignatura' });
      await newDialog.waitFor();
      await page.waitForFunction(
        () => document.querySelector('[role="dialog"]')?.contains(document.activeElement) === true,
      );
      await assertFocusStaysInDialog(page, newDialog, 8);
      await page.keyboard.press('Escape');
      await newDialog.waitFor({ state: 'hidden' });
      const restoredToNewBtn = await newCourseBtn.evaluate((el) => document.activeElement === el);
      assert.equal(restoredToNewBtn, true, 'Closing Nueva asignatura must restore focus to trigger');

      // Create course, edit teacher, delete course
      await newCourseBtn.click();
      await newDialog.waitFor();
      await newDialog.getByPlaceholder('Matemáticas').fill('Química Temporal');
      await newDialog.getByPlaceholder('Nombre del profesor').fill('Dr. Inicial');
      await newDialog.getByRole('button', { name: 'Crear asignatura' }).click();
      await newDialog.waitFor({ state: 'hidden' });

      const chemCard = page.getByRole('button').filter({ hasText: 'Química Temporal' }).first();
      await chemCard.waitFor();
      await chemCard.click();

      const detailDialog = page.getByRole('dialog', { name: 'Química Temporal' });
      await detailDialog.waitFor();
      await detailDialog.getByLabel('Profesor de la asignatura').fill('Dra. Editada');
      await detailDialog.getByRole('button', { name: 'Guardar', exact: true }).click();
      await page.getByText('Profesor actualizado.').waitFor();

      await page.keyboard.press('Escape');
      await detailDialog.waitFor({ state: 'hidden' });

      await chemCard.click();
      await detailDialog.waitFor();
      page.once('dialog', (d) => d.accept());
      await detailDialog.getByRole('button', { name: 'Eliminar asignatura' }).click();
      await detailDialog.waitFor({ state: 'hidden' });
      assert.equal(await page.getByRole('button').filter({ hasText: 'Química Temporal' }).count(), 0);

      // Persistent manual order across reload
      await page.getByRole('button', { name: 'Orden manual' }).click();
      await page.getByRole('button', { name: /Mover Biología hacia abajo/ }).click();
      await page.reload();
      await page.getByRole('heading', { name: 'Académico', exact: true }).waitFor();
      assert.equal(
        await page.getByRole('button', { name: 'Orden manual' }).getAttribute('aria-pressed'),
        'true',
        'Manual sort must persist across reload',
      );

      // Subject modal: initial focus, Tab/Shift+Tab trap, ExamDialog layering, Escape & focus restore
      const mathTrigger = page.getByRole('button').filter({ hasText: 'Matemáticas' }).first();
      await mathTrigger.click();
      const mathModal = page.getByRole('dialog', { name: 'Matemáticas' });
      await mathModal.waitFor();
      assert.equal(
        await mathModal.getByRole('region', { name: 'Evolución de la nota' }).count(),
        1,
        'Modal in detailed mode must show Evolución de la nota',
      );
      await page.waitForFunction(
        () => document.querySelector('[role="dialog"]')?.contains(document.activeElement) === true,
      );
      await assertFocusStaysInDialog(page, mathModal, 10);

      // Open ExamDialog over subject modal, verify Escape closes only ExamDialog and keeps subject modal open & focused
      await mathModal.getByRole('button', { name: 'Editar Examen Geometría', exact: true }).click();
      const examDialog = page.getByRole('dialog', { name: 'Editar examen', exact: true });
      await examDialog.waitFor();
      await assertFocusStaysInDialog(page, examDialog, 18);
      await page.keyboard.press('Escape');
      await examDialog.waitFor({ state: 'hidden' });
      assert.equal(await mathModal.isVisible(), true, 'Subject modal must stay open after ExamDialog closes');
      assert.equal(await mathModal.getByRole('button', { name: 'Editar Examen Geometría', exact: true })
        .evaluate(el => el === document.activeElement), true, 'Return focus to the exam that was edited');
      await page.waitForFunction(
        () => document.querySelector('[role="dialog"]')?.contains(document.activeElement) === true,
      );

      // Add an exam grade for yesterday and check Dashboard + Planner sync
      await mathModal.getByRole('button', { name: 'Añadir nota', exact: true }).click();
      await mathModal.getByPlaceholder('Parcial 1').fill('Examen Sync Prueba');
      await mathModal.getByLabel('Fecha').fill(examDate);
      await mathModal.getByRole('switch', { name: 'Es un examen' }).click();
      await mathModal.getByRole('button', { name: 'Registrar examen', exact: true }).click();
      await mathModal.getByRole('article', { name: 'Examen Sync Prueba' }).waitFor();

      await page.keyboard.press('Escape');
      await mathModal.waitFor({ state: 'hidden' });
      const restoredToMathCard = await mathTrigger.evaluate((el) => document.activeElement === el);
      assert.equal(restoredToMathCard, true, 'Closing subject modal must restore focus to subject card');

      await page.goto(WEB + '/');
      await page.getByText('Examen Sync Prueba').first().waitFor({ timeout: 15000 });

      await page.goto(WEB + '/planner');
      await page.locator('[data-planner-week-grid]').waitFor({ timeout: 15000 });
      for (let step = 0; step < 8; step++) {
        if ((await page.locator(`[data-week-day="${examDate}"]`).count()) > 0) break;
        const visibleDays = await page
          .locator('[data-planner-week-grid] [data-week-day]')
          .evaluateAll((els) => els.map((el) => el.getAttribute('data-week-day')).filter(Boolean));
        if (visibleDays.length === 0) break;
        const firstVisible = visibleDays[0];
        const lastVisible = visibleDays[visibleDays.length - 1];
        const navButtonName =
          examDate < firstVisible
            ? 'Periodo anterior'
            : examDate > lastVisible
              ? 'Periodo siguiente'
              : null;
        if (!navButtonName) break;
        await page.getByRole('button', { name: navButtonName, exact: true }).click();
        await page.waitForFunction(
          (prevFirst) => {
            const first = document
              .querySelector('[data-planner-week-grid] [data-week-day]')
              ?.getAttribute('data-week-day');
            return Boolean(first && first !== prevFirst);
          },
          firstVisible,
        );
      }
      await page.locator(`[data-week-day="${examDate}"]`).waitFor({ timeout: 15000 });
      await page.locator(`[data-week-day="${examDate}"]`).getByText('Examen Sync Prueba').first().waitFor({ timeout: 15000 });

      assert.deepEqual(errors, []);
    } finally {
      await ctx.close();
    }
  }

  // 2. Essential density: clean cards without evolution charts
  {
    const ctx = await makeContext(browser, {
      viewport: { width: 1440, height: 960 },
      token,
      user,
      theme: 'light',
      density: 'essential',
    });
    const page = await ctx.newPage();
    try {
      await page.goto(WEB + '/academics');
      await page.getByRole('heading', { name: 'Académico', exact: true }).waitFor();
      const mathCard = page.getByRole('button').filter({ hasText: 'Matemáticas' }).first();
      assert.equal(await mathCard.locator('svg[role="img"]').count(), 0, 'Essential mode must NOT show evolution chart on cards');
      const essentialBoxes = await Promise.all(
        ['Matemáticas', 'Biología', 'Filosofía'].map((name) =>
          page.getByRole('button').filter({ hasText: name }).first().boundingBox(),
        ),
      );
      for (const box of essentialBoxes) {
        assert.ok(box, 'Essential course card boundingBox must exist');
        assert.ok(Math.abs(box.height - essentialBoxes[0].height) <= 1, `Essential cards must have equal height (${box.height} vs ${essentialBoxes[0].height})`);
      }
    } finally {
      await ctx.close();
    }
  }

  // Edición, notas decimales y borrado en móvil con la misma cuenta aislada.
  const mobile = await makeContext(browser, {
    viewport: { width: 320, height: 640 }, token, user, theme: 'dark',
  });
  try {
    await require('./grade-forms-e2e.cjs').verifyGradeForms(await mobile.newPage(), { WEB, request, token });
  } finally {
    await mobile.close();
  }

  // 3. Optional screenshots only when SMOKE_OUTPUT is explicitly provided (never inside repo)
  if (output) {
    const shotDir = path.join(output, 'academics-2-4');
    await fs.mkdir(shotDir, { recursive: true });
    for (const theme of ['light', 'dark']) {
      for (const viewport of [{ width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
        const ctx = await makeContext(browser, { viewport, token, user, theme, density: 'detailed' });
        const page = await ctx.newPage();
        try {
          await page.goto(WEB + '/academics');
          await page.getByRole('button').filter({ hasText: 'Matemáticas' }).first().waitFor();
          await page.screenshot({ path: path.join(shotDir, `academics-${viewport.width}-${theme}.png`) });
        } finally {
          await ctx.close();
        }
      }
    }
  }
}

module.exports = { verifyAcademicsRedesign };
