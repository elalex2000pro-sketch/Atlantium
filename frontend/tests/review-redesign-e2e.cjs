const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => {
    const view = document.querySelector('[data-review-view]');
    return Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      view ? view.scrollWidth - view.clientWidth : 0,
    );
  });
  assert.ok(overflow <= 2, `${label}: horizontal overflow ${overflow}px`);
}

async function setTheme(page, theme) {
  await page.locator('[data-boot-splash]').waitFor({ state: 'detached' });
  await page.evaluate((nextTheme) => {
    localStorage.setItem('academic-autopilot-theme-v18', nextTheme);
    document.documentElement.classList.toggle('dark', nextTheme === 'dark');
    document.documentElement.style.colorScheme = nextTheme;
  }, theme);
  await page.waitForTimeout(120);
}

async function verifyManualQuiz(page, { width, notebookId, token, request, shotDir }) {
  const title = `Capitales manual ${width}`;
  const create = page.getByRole('button', { name: 'Crear examen', exact: true });
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', { name: 'Guardar examen' });
  const question = (index) => dialog.getByRole('group', { name: `Pregunta ${index}`, exact: true });
  const history = page.getByRole('heading', { name: 'Historial de exámenes' }).locator('xpath=..');
  const row = (name) => history.getByText(name, { exact: true }).locator('xpath=../..');

  await create.click();
  await dialog.getByRole('heading', { name: 'Crear examen' }).waitFor();
  await save.click();
  await dialog.getByRole('alert').getByText('Introduce el título del examen.').waitFor();
  await dialog.getByLabel('Título del examen').fill(title);
  if (notebookId) await dialog.getByLabel('Cuaderno (opcional)').selectOption(notebookId);
  await question(1).getByLabel('Enunciado').fill('¿Capital de España?');
  await save.click();
  await dialog.getByRole('alert').getByText('Completa el enunciado y todas las opciones de la pregunta 1.').waitFor();
  await question(1).getByRole('textbox', { name: 'Opción A' }).fill('Madrid');
  await question(1).getByRole('textbox', { name: 'Opción B' }).fill(' MADRID ');
  await save.click();
  await dialog.getByRole('alert').getByText('Selecciona la respuesta correcta de la pregunta 1.').waitFor();
  await question(1).getByRole('radio', { name: 'Marcar opción A como correcta' }).press('Space');
  await save.click();
  await dialog.getByRole('alert').getByText('Las opciones de la pregunta 1 deben tener texto y ser distintas.').waitFor();
  assert.equal(await dialog.getByLabel('Título del examen').inputValue(), title);
  await question(1).getByRole('textbox', { name: 'Opción B' }).fill('Sevilla');
  await question(1).getByRole('button', { name: 'Añadir opción' }).click();
  await question(1).getByRole('textbox', { name: 'Opción C' }).fill('Barcelona');
  await question(1).getByRole('radio', { name: 'Marcar opción C como correcta' }).press('Space');
  await question(1).getByRole('button', { name: 'Eliminar opción A' }).click();
  assert.ok(await question(1).getByRole('radio', { name: 'Marcar opción B como correcta' }).isChecked());
  await question(1).getByRole('textbox', { name: 'Opción B' }).fill('Madrid');
  await question(1).getByLabel('Explicación (opcional)').fill('Madrid es la capital.');

  const addQuestion = dialog.getByRole('button', { name: 'Añadir pregunta' });
  await addQuestion.click();
  await question(2).getByLabel('Enunciado').fill('¿Capital de Portugal?');
  await question(2).getByRole('textbox', { name: 'Opción A' }).fill('Lisboa');
  await question(2).getByRole('textbox', { name: 'Opción B' }).fill('Oporto');
  await question(2).getByRole('radio', { name: 'Marcar opción A como correcta' }).press('Space');
  await addQuestion.click();
  await question(3).getByRole('button', { name: 'Eliminar pregunta' }).click();

  const bounds = await dialog.boundingBox();
  assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width + 1, `${width} editor fits viewport`);
  const fields = dialog.locator('form > div');
  assert.ok(await fields.evaluate((node) => node.scrollWidth <= node.clientWidth + 1));
  const heading = await dialog.getByRole('heading').boundingBox();
  const saveButton = await save.boundingBox();
  assert.ok(heading && heading.y >= bounds.y, `${width} editor heading remains in view`);
  assert.ok(saveButton && saveButton.y + saveButton.height <= bounds.y + bounds.height, `${width} save remains in view`);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, `${width}-manual-exam.png`), animations: 'disabled' });

  // Submit twice in the same frame and verify that the draft is saved once.
  await dialog.locator('form').evaluate((form) => {
    form.requestSubmit();
    form.requestSubmit();
  });
  await dialog.waitFor({ state: 'hidden' });
  const saved = (await request('/quizzes', token)).filter((quiz) => quiz.title === title);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].notebook_id, notebookId ?? null);

  await row(title).getByRole('button', { name: 'Editar' }).click();
  await question(2).getByRole('button', { name: 'Subir pregunta' }).click();
  assert.equal(await question(1).getByLabel('Enunciado').inputValue(), '¿Capital de Portugal?');
  assert.ok(await question(1).getByRole('radio', { name: 'Marcar opción A como correcta' }).isChecked());
  assert.ok(await question(2).getByRole('radio', { name: 'Marcar opción B como correcta' }).isChecked());
  const keepDraft = page.waitForEvent('dialog').then(async (prompt) => {
    const message = prompt.message();
    await prompt.dismiss();
    assert.match(message, /Descartar los cambios/);
  });
  await Promise.all([page.keyboard.press('Escape'), keepDraft]);
  assert.equal(await question(1).getByLabel('Enunciado').inputValue(), '¿Capital de Portugal?');
  const renamed = title + ' editado';
  await dialog.getByLabel('Título del examen').fill(renamed);
  await save.click();
  await dialog.waitFor({ state: 'hidden' });
  await row(renamed).getByRole('button', { name: 'Abrir' }).waitFor();

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Modo examen', exact: true }).click();
  await row(renamed).getByRole('button', { name: 'Abrir' }).click();
  await page.locator('#exam-q-0').getByRole('button', { name: /Lisboa/ }).click();
  await page.locator('#exam-q-1').getByRole('button', { name: /Sevilla/ }).click();
  await page.getByRole('button', { name: 'Corregir examen' }).click();
  await page.getByText('50% de aciertos', { exact: true }).waitFor();
  await page.getByText('Madrid es la capital.', { exact: true }).waitFor();
  await row(renamed).getByText(/Nota: 1\/2/).waitFor();
  assert.equal(await row(renamed).getByRole('button', { name: 'Editar' }).count(), 0);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Modo examen', exact: true }).click();
  await row(renamed).getByRole('button', { name: 'Abrir' }).click();
  await page.getByText('50% de aciertos', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Corregir examen' }).count(), 0);
  await assertNoHorizontalOverflow(page, `${width} completed manual exam`);
}

async function verifyReviewRedesign(browser, { WEB, API, request, output } = {}) {
  const apiBase = API || process.env.SMOKE_API || 'http://127.0.0.1:8000';
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `review-redesign-${Date.now()}@example.com`,
    password: 'ReviewRedesign123',
    full_name: 'Estudiante Repaso',
  });
  const user = await request('/auth/me', token);

  // Seed synthetic notebooks, a text source and flashcards.
  const bioNotebook = await request('/notebooks', token, 'POST', {
    title: 'Biología · La célula',
    content:
      'La mitocondria produce ATP mediante la respiración celular.\nEl ribosoma sintetiza proteínas a partir del ARN mensajero.\nEl cloroplasto realiza la fotosíntesis en células vegetales.\nEl núcleo almacena y protege el ADN celular.',
  });
  const historyNotebook = await request('/notebooks', token, 'POST', {
    title: 'Historia Contemporánea · Revolución Industrial y transformaciones sociales',
    content: 'La Revolución Industrial comenzó en Gran Bretaña en el siglo XVIII.',
  });

  // Upload a real text document and attach it as a notebook source.
  const form = new FormData();
  form.set(
    'file',
    new Blob(
      ['Tema 4: La mitocondria genera ATP y el ribosoma sintetiza proteínas.'],
      { type: 'text/plain' },
    ),
    'Tema-4-La-celula.txt',
  );
  const uploadRes = await fetch(`${apiBase}/api/v1/files`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  assert.ok(uploadRes.ok, `Upload source failed: ${uploadRes.status}`);
  const uploadedFile = await uploadRes.json();
  const attachedSource = await request(`/notebooks/${bioNotebook.id}/sources`, token, 'POST', {
    document_id: uploadedFile.id,
  });

  const seededCards = [];
  for (const [front, back] of [
    ['¿Cuál es la función de la mitocondria?', 'Produce ATP mediante la respiración celular'],
    ['¿Qué orgánulo sintetiza proteínas?', 'El ribosoma a partir del ARN mensajero'],
    ['¿Dónde ocurre la fotosíntesis?', 'En el cloroplasto de las células vegetales'],
    ['¿Qué almacena el núcleo celular?', 'El material genético ADN de la célula'],
  ]) {
    const card = await request('/flashcards', token, 'POST', {
      front,
      back,
      notebook_id: bioNotebook.id,
    });
    seededCards.push(card);
  }

  const shotDir = output ? path.join(output, 'repaso-3-7a') : null;
  if (shotDir) await fs.mkdir(shotDir, { recursive: true });

  // 1. Desktop 1920x1080 full functional flow + light/dark screenshots.
  {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      serviceWorkers: 'block',
      reducedMotion: 'no-preference',
    });
    try {
      await context.addInitScript(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        if (!localStorage.getItem('academic-autopilot-theme-v18')) {
          localStorage.setItem('academic-autopilot-theme-v18', 'light');
        }
        if (!localStorage.getItem('academic-autopilot-preferences')) {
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
        }
      }, { token, user });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      const retiredRequests = [];
      await page.route(/\/api\/v1\/notebooks\/[^/]+\/(chat|messages\/[^/]+\/note)$/, (route) => {
        retiredRequests.push(route.request().url());
        return route.abort();
      });
      const archive = [{
        id: 'legacy-message',
        role: 'assistant',
        content: 'La mitocondria genera ATP mediante respiración celular [1].',
        citations: [{
          number: 1,
          source_id: attachedSource.id,
          title: attachedSource.title,
          fragment: 'Tema 4: La mitocondria genera ATP y el ribosoma sintetiza proteínas.',
          page: 1,
        }],
        actions: [],
        created_at: '2026-11-29T15:12:00Z',
      }];
      let historyRequests = 0;
      await page.route(`**/api/v1/notebooks/${bioNotebook.id}/messages`, (route) => {
        assert.equal(route.request().method(), 'GET');
        historyRequests += 1;
        return route.fulfill({ json: archive });
      });

      // Open /review?notebook=<id> (preserving notebook access).
      await page.goto(`${WEB}/review?notebook=${bioNotebook.id}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.locator('[data-review-workspace]').waitFor({ timeout: 30000 });
      await page.getByText('Tema-4-La-celula.txt').waitFor({ timeout: 15000 });
      await assertNoHorizontalOverflow(page, '1920 workspace');

      const workspace = page.locator('[data-review-workspace]');
      const material = workspace.getByRole('region', { name: 'Material', exact: true });
      assert.equal(await workspace.getByLabel('Pregunta al cuaderno').count(), 0);
      assert.equal(await material.getByRole('button', { name: 'Resumen', exact: true }).count(), 0);
      assert.equal(historyRequests, 0, 'El historial se carga al abrirlo');
      await material.getByRole('button', { name: 'Historial del cuaderno' }).click();
      const archiveDialog = page.getByRole('dialog', { name: 'Historial del cuaderno' });
      await archiveDialog.getByText(archive[0].content, { exact: true }).waitFor();
      await archiveDialog.locator('summary').click();
      await archiveDialog.getByText(archive[0].citations[0].fragment, { exact: true }).waitFor();
      assert.equal(await archiveDialog.locator('textarea, form').count(), 0);
      assert.equal(historyRequests, 1);
      await archiveDialog.getByRole('button', { name: 'Cerrar historial' }).click();

      const sourcePanel = workspace.locator('[data-review-panel="sources"]');
      const materialPanel = workspace.locator('[data-review-panel="material"]');
      const { width: openMaterialWidth } = await materialPanel.boundingBox();
      const { width: openSourceWidth } = await sourcePanel.boundingBox();
      await page.getByRole('button', { name: 'Plegar panel de Fuentes' }).click();
      assert.equal(await sourcePanel.getAttribute('data-collapsed'), 'true');
      assert.ok((await materialPanel.boundingBox()).width > openMaterialWidth, 'Material reclaims the source column');
      await page.getByRole('button', { name: 'Plegar panel de material' }).click();
      assert.equal(await materialPanel.getAttribute('data-collapsed'), 'true');
      assert.ok((await workspace.boundingBox()).height < 72, 'Both collapsed panels fit on a single compact row');
      await page.getByRole('button', { name: 'Mostrar panel de Fuentes' }).click();
      assert.ok((await sourcePanel.boundingBox()).width > openSourceWidth, 'Sources reclaim the material column');
      await page.getByRole('button', { name: 'Mostrar panel de material' }).click();
      await workspace.getByText('Tema-4-La-celula.txt', { exact: true }).waitFor();
      await workspace.getByText('Progreso de estudio', { exact: true }).waitFor();
      await material.getByText(bioNotebook.content.split('\n')[0], { exact: false }).waitFor();

      // Capture workspace screenshots (light & dark).
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '1920-light-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '1920-dark-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      await material.getByRole('button', { name: 'Estudiar 4 tarjetas' }).click();
      await page.locator('[data-review-mode="study"]').waitFor({ timeout: 15000 });
      await page.getByText('Sesión de repaso').waitFor({ timeout: 10000 });
      await assertNoHorizontalOverflow(page, '1920 flashcards');

      // Capture active flashcard session screenshots (light & dark).
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '1920-light-session.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '1920-dark-session.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      // Test keyboard flip (Space) and SM-2 rating (key "3" = Bien) + key "1" (Otra vez re-queues card).
      await page.keyboard.press('Space');
      await page.getByRole('button', { name: /Bien/ }).waitFor({ timeout: 5000 });
      await page.keyboard.press('3');
      await page.getByText('Bien 1').waitFor({ timeout: 10000 });

      // Flip with button and rate "Otra vez" (quality 1 -> re-queues card).
      await page.getByRole('button', { name: 'Mostrar respuesta' }).click();
      await page.getByRole('button', { name: /Otra vez/ }).click();
      await page.getByText('Otra vez 1').waitFor({ timeout: 10000 });

      // Go back to decks overview, verify uniform deck card heights, manual card creation, and generation.
      await page.getByRole('button', { name: 'Volver a los mazos' }).click();
      await page.locator('[data-review-deck-card]').first().waitFor({ timeout: 10000 });

      const deckHeights = await page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-review-deck-card]')).map((el) =>
          Math.round(el.getBoundingClientRect().height),
        ),
      );
      assert.ok(deckHeights.length >= 2, 'Should render multiple decks');
      const maxH = Math.max(...deckHeights);
      const minH = Math.min(...deckHeights);
      assert.ok(maxH - minH <= 2, `Deck cards should have uniform height, got ${deckHeights.join(',')}`);

      // Create a manual flashcard and verify count increases.
      const beforeCardsCount = (await request('/flashcards', token)).length;
      await page.getByLabel('Pregunta de la tarjeta').fill('¿Qué es la ósmosis?');
      await page.getByLabel('Respuesta de la tarjeta').fill('Paso de agua a través de una membrana semipermeable.');
      await page.getByRole('button', { name: 'Añadir al mazo' }).click();
      await page.getByText('Tarjeta añadida.').waitFor({ timeout: 10000 });
      const afterManualCount = (await request('/flashcards', token)).length;
      assert.equal(afterManualCount, beforeCardsCount + 1, 'Manual flashcard must persist');

      // Generate heuristic flashcards from notebook.
      await page.getByRole('button', { name: 'Generar', exact: true }).click();
      await page.getByText(/tarjetas creadas/i).waitFor({ timeout: 15000 });

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '1920-light-decks.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '1920-dark-decks.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      // Switch to Minijuegos, play Quiz relámpago to completion, verify XP awarded ONCE (no duplicate XP).
      await page.getByRole('button', { name: 'Minijuegos', exact: true }).click();
      await page.getByText('Minijuegos de estudio').waitFor({ timeout: 10000 });
      await assertNoHorizontalOverflow(page, '1920 games');
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '1920-light-games.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '1920-dark-games.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      const xpBefore = await page.evaluate((uid) => {
        try {
          const raw = localStorage.getItem(`academic-autopilot-gamification-v1-${uid}`);
          return raw ? JSON.parse(raw).xp || 0 : 0;
        } catch {
          return 0;
        }
      }, user.id);

      await page.getByRole('button', { name: /Quiz relámpago/ }).click();
      for (let step = 0; step < 5; step += 1) {
        const optionButtons = page.locator('section button:not([disabled])').filter({ hasText: /^[A-D]/ });
        if ((await optionButtons.count()) === 0) break;
        await optionButtons.first().click();
        const nextBtn = page.getByRole('button', { name: /Siguiente|Ver resultado/ });
        await nextBtn.waitFor({ timeout: 5000 });
        await nextBtn.click();
      }
      await page.getByText('Ronda completada').waitFor({ timeout: 10000 });
      const xpAfter = await page.evaluate((uid) => {
        try {
          const raw = localStorage.getItem(`academic-autopilot-gamification-v1-${uid}`);
          return raw ? JSON.parse(raw).xp || 0 : 0;
        } catch {
          return 0;
        }
      }, user.id);
      assert.ok(xpAfter >= xpBefore, 'XP must not decrease');
      // Wait briefly to confirm no duplicate XP award triggers.
      await page.waitForTimeout(300);
      const xpLater = await page.evaluate((uid) => {
        try {
          const raw = localStorage.getItem(`academic-autopilot-gamification-v1-${uid}`);
          return raw ? JSON.parse(raw).xp || 0 : 0;
        } catch {
          return 0;
        }
      }, user.id);
      assert.equal(xpLater, xpAfter, 'XP must not be awarded twice for the same round');

      // Switch to Modo examen, generate exam, answer all questions, grade, and verify history.
      await page.getByRole('button', { name: 'Modo examen', exact: true }).click();
      await page.getByRole('button', { name: 'Generar desde apuntes' }).click();
      await page.getByLabel('Navegación del examen').waitFor({ timeout: 15000 });
      await assertNoHorizontalOverflow(page, '1920 exam');

      const questionBlocks = page.locator('[id^="exam-q-"]');
      const qCount = await questionBlocks.count();
      assert.ok(qCount > 0, 'Generated exam must contain questions');
      for (let qi = 0; qi < qCount; qi += 1) {
        await questionBlocks.nth(qi).locator('button').first().click();
      }

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '1920-light-exam.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '1920-dark-exam.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      await page.getByRole('button', { name: 'Corregir examen' }).click();
      await page.getByText('% de aciertos').waitFor({ timeout: 10000 });

      // Reload and verify SM-2 persistence (learned >= 1) and exam history persisted.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-review-workspace]').waitFor({ timeout: 20000 });
      const persistedStats = await request('/flashcards/stats', token);
      assert.ok(persistedStats.total > seededCards.length, 'Created flashcards must persist after reload');
      assert.ok(persistedStats.total - persistedStats.due >= 1, 'SM-2 review progress must persist after reload');
      await page.getByRole('button', { name: 'Modo examen', exact: true }).click();
      await page.getByRole('heading', { name: 'Historial de exámenes' }).waitFor();
      await page.getByText(new RegExp(`Nota: \\d+/${qCount}`)).waitFor();

      await verifyManualQuiz(page, { width: 1920, notebookId: bioNotebook.id, token, request, shotDir });

      assert.deepEqual(retiredRequests, []);
      assert.deepEqual(errors, [], `Page errors on 1920: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  }

  // 2. Wide desktop and laptop with essential density, reduced motion and efficiency.
  for (const [width, height] of [[2560, 1440], [1366, 768]]) {
    const context = await browser.newContext({
      viewport: { width, height },
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
    });
    try {
      await context.addInitScript(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        localStorage.setItem('academic-autopilot-theme-v18', 'light');
        localStorage.setItem(
          'academic-autopilot-preferences',
          JSON.stringify({
            density: 'essential',
            gradients: false,
            interfaceStyle: 'glass',
            performanceProfile: 'efficiency',
            animationLevel: 'reduced',
          }),
        );
      }, { token, user });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      await page.goto(`${WEB}/review?notebook=${bioNotebook.id}`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-review-workspace][data-review-density="essential"]').waitFor({ timeout: 25000 });
      await page.getByText('Tema-4-La-celula.txt', { exact: true }).waitFor();
      assert.equal(await page.locator('html').getAttribute('data-performance'), 'efficiency');

      if (width === 1366) {
        const select = page.getByRole('combobox', { name: 'Cuaderno', exact: true });
        await select.selectOption(historyNotebook.id);
        await page.getByText(historyNotebook.content, { exact: true }).waitFor();
        await page.goto(`${WEB}/review`, { waitUntil: 'domcontentloaded' });
        await page.getByText(historyNotebook.content, { exact: true }).waitFor();
        assert.equal(await select.inputValue(), historyNotebook.id);
        await select.selectOption(bioNotebook.id);
        await page.getByText('Tema-4-La-celula.txt', { exact: true }).waitFor();
      }
      await assertNoHorizontalOverflow(page, `${width} workspace essential`);

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, `${width}-light-workspace.png`), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, `${width}-dark-workspace.png`), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      await page.getByRole('button', { name: 'Mazos', exact: true }).click();
      await page.locator('[data-review-deck-card]').first().waitFor({ timeout: 15000 });
      await assertNoHorizontalOverflow(page, `${width} decks essential`);

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, `${width}-light-decks.png`), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, `${width}-dark-decks.png`), animations: 'disabled' });
      }

      assert.deepEqual(errors, [], `Page errors on ${width}: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  }

  // 3. Mobile 390x844 adaptation + panel tabs and saved notes + light/dark screenshots.
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
      reducedMotion: 'no-preference',
    });
    try {
      await context.addInitScript(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        localStorage.setItem('academic-autopilot-theme-v18', 'light');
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
      }, { token, user });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      await page.goto(`${WEB}/review?notebook=${bioNotebook.id}`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-review-workspace]').waitFor({ timeout: 25000 });
      await assertNoHorizontalOverflow(page, '390 workspace');

      const panels = page.getByLabel('Paneles de repaso');
      assert.equal(await panels.getByRole('button').count(), 2);
      await panels.getByRole('button', { name: 'Fuentes', exact: true }).click();
      await page.getByText('Tema-4-La-celula.txt', { exact: true }).waitFor();
      await panels.getByRole('button', { name: 'Material', exact: true }).click();
      await page.getByText('Notas guardadas', { exact: true }).waitFor();
      const material = page.getByRole('region', { name: 'Material', exact: true });
      for (const [label, resource] of [['Tarjetas', 'flashcards'], ['Cuestionario', 'quizzes']]) {
        const response = page.waitForResponse(r => r.url().endsWith(`/api/v1/${resource}/generate`) && r.request().method() === 'POST');
        await material.getByRole('button', { name: label, exact: true }).click();
        const result = await response;
        assert.equal(result.status(), 201);
        assert.equal((await result.json()).source, 'heuristic');
      }

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '390-light-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '390-dark-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      await page.getByRole('button', { name: 'Mazos', exact: true }).click();
      await page.locator('[data-review-deck-card]').first().waitFor({ timeout: 15000 });
      await assertNoHorizontalOverflow(page, '390 decks');

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '390-light-decks.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '390-dark-decks.png'), animations: 'disabled' });
      }

      await page.getByRole('button', { name: /Biología.*Abrir mazo/ }).click();
      await page.getByRole('button', { name: 'Mostrar respuesta' }).waitFor();
      await assertNoHorizontalOverflow(page, '390 flashcards');
      await page.getByRole('button', { name: 'Mostrar respuesta' }).click();
      await assertNoHorizontalOverflow(page, '390 flashcard ratings');

      await page.getByRole('button', { name: 'Minijuegos', exact: true }).click();
      await page.getByRole('button', { name: /Quiz relámpago/ }).click();
      await assertNoHorizontalOverflow(page, '390 game round');
      const changeGame = page.getByRole('button', { name: 'Cambiar juego' });
      await changeGame.click();
      await page.getByRole('button', { name: /Unir conceptos/ }).click();
      await page.getByText('Definiciones', { exact: true }).waitFor();
      await assertNoHorizontalOverflow(page, '390 matching game');
      await changeGame.click();
      await page.getByRole('button', { name: /Rellenar huecos/ }).click();
      const missingWord = page.getByRole('textbox', { name: 'Palabra que falta' });
      await missingWord.waitFor();
      await assertNoHorizontalOverflow(page, '390 cloze game');
      for (let round = 0; round < 5 && await missingWord.isVisible(); round += 1) {
        await missingWord.fill('palabra de prueba');
        await page.getByRole('button', { name: 'Comprobar', exact: true }).click();
        await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
      }
      await page.getByText('Ronda completada', { exact: true }).waitFor();

      await page.getByRole('button', { name: 'Modo examen', exact: true }).click();
      await page.getByLabel('Cuaderno para el examen').selectOption(bioNotebook.id);
      await page.getByRole('button', { name: 'Generar desde apuntes' }).click();
      await page.getByLabel('Navegación del examen').waitFor();
      await assertNoHorizontalOverflow(page, '390 exam');
      await verifyManualQuiz(page, { width: 390, token, request, shotDir });

      assert.deepEqual(errors, [], `Page errors on 390: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyReviewRedesign };
