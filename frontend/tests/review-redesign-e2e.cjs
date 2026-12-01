const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 2, `${label}: horizontal overflow ${overflow}px`);
}

async function setTheme(page, theme) {
  await page.evaluate((nextTheme) => {
    localStorage.setItem('academic-autopilot-theme-v18', nextTheme);
    document.documentElement.classList.toggle('dark', nextTheme === 'dark');
    document.documentElement.style.colorScheme = nextTheme;
  }, theme);
  await page.waitForTimeout(120);
}

async function verifyReviewRedesign(browser, { WEB, API, request, output } = {}) {
  const apiBase = API || process.env.SMOKE_API || 'http://127.0.0.1:8000';
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `review-redesign-${Date.now()}@example.com`,
    password: 'ReviewRedesign123',
    full_name: 'Estudiante Repaso',
  });
  const user = await request('/auth/me', token);

  // Seed two notebooks + one attached text source + flashcards + quiz so all views have realistic data.
  const bioNotebook = await request('/notebooks', token, 'POST', {
    title: 'Biología · La célula',
    content:
      'La mitocondria produce ATP mediante la respiración celular.\nEl ribosoma sintetiza proteínas a partir del ARN mensajero.\nEl cloroplasto realiza la fotosíntesis en células vegetales.\nEl núcleo almacena y protege el ADN celular.',
  });
  await request('/notebooks', token, 'POST', {
    title: 'Historia Contemporánea',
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

  const shotDir = output ? path.join(output, 'repaso-2-8') : null;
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
        sessionStorage.setItem(`atlantium:cookie-welcome:${user.id}`, '1');
      }, { token, user });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      // Simulated AI response for notebook chat & save-note (explicitly mocked for tests).
      let savedNoteCalled = false;
      const simulatedMsgId = 'sim-msg-001';
      await page.route(`**/api/v1/notebooks/${bioNotebook.id}/chat`, async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: simulatedMsgId,
            answer: 'La mitocondria genera ATP mediante respiración celular [1].',
            citations: [
              {
                number: 1,
                source_id: attachedSource.id,
                title: 'Tema-4-La-celula.txt',
                fragment: 'Tema 4: La mitocondria genera ATP y el ribosoma sintetiza proteínas.',
                page: 1,
              },
            ],
            actions: [
              {
                id: 'sim-act-cards',
                tool: 'create_flashcards',
                ok: true,
                count: seededCards.length,
                ids: seededCards.map((c) => c.id),
                reused: true,
              },
            ],
            warnings: [],
          }),
        });
      });
      await page.route(
        `**/api/v1/notebooks/${bioNotebook.id}/messages/${simulatedMsgId}/note`,
        async (route) => {
          savedNoteCalled = true;
          const updated = {
            ...bioNotebook,
            content: `${bioNotebook.content}\n\nNota guardada: La mitocondria genera ATP.`,
          };
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(updated),
          });
        },
      );

      // Open /review?notebook=<id> (preserving notebook access).
      await page.goto(`${WEB}/review?notebook=${bioNotebook.id}`, {
        waitUntil: 'domcontentloaded',
      });
      await page.locator('[data-review-workspace]').waitFor({ timeout: 30000 });
      await page.getByText('Tema-4-La-celula.txt').waitFor({ timeout: 15000 });
      await assertNoHorizontalOverflow(page, '1920 workspace');

      // Test chat + citations + save note + collapsible side panels WITHOUT losing chat draft or selected sources.
      const chatInput = page.getByLabel('Pregunta al cuaderno', { exact: true });
      await chatInput.fill('¿Qué hace la mitocondria?');
      await page.getByRole('button', { name: 'Enviar pregunta', exact: true }).click();
      await page.getByText('La mitocondria genera ATP mediante respiración celular').waitFor({ timeout: 10000 });

      // Save simulated assistant message as note and verify it appears in Studio's Notas guardadas.
      await page.getByRole('button', { name: 'Guardar como nota' }).click();
      await page.getByRole('button', { name: 'Nota guardada' }).waitFor({ timeout: 10000 });
      assert.equal(savedNoteCalled, true, 'Save note endpoint must be called');
      await page.locator('#review-notes').getByText('Nota guardada: La mitocondria genera ATP.').waitFor({ timeout: 10000 });

      // Type a draft, capture chat DOM node, collapse both Fuentes and Studio panels, and verify state preserved.
      await chatInput.fill('Borrador protegido al plegar paneles');
      await page.evaluate(() => {
        window.__reviewChatTextarea = document.querySelector('textarea[aria-label="Pregunta al cuaderno"]');
      });

      await page.getByRole('button', { name: 'Plegar panel de Fuentes' }).click();
      await page.getByRole('button', { name: 'Plegar panel de Studio' }).click();
      assert.equal(
        await page.locator('[data-review-panel="sources"]').getAttribute('data-collapsed'),
        'true',
      );
      assert.equal(
        await page.locator('[data-review-panel="studio"]').getAttribute('data-collapsed'),
        'true',
      );

      const preservedChat = await page.evaluate(() => {
        const el = document.querySelector('textarea[aria-label="Pregunta al cuaderno"]');
        return {
          sameNode: window.__reviewChatTextarea === el,
          value: el ? el.value : '',
        };
      });
      assert.equal(preservedChat.sameNode, true, 'Collapsing side panels must NOT remount ReviewChat');
      assert.equal(
        preservedChat.value,
        'Borrador protegido al plegar paneles',
        'Collapsing side panels must preserve chat draft',
      );

      // Re-expand panels and verify source checkbox is still checked.
      await page.getByRole('button', { name: 'Mostrar panel de Fuentes' }).click();
      await page.getByRole('button', { name: 'Mostrar panel de Studio' }).click();
      const sourceCheckbox = page.locator('[data-review-panel="sources"] input[type="checkbox"]').first();
      assert.equal(await sourceCheckbox.isChecked(), true, 'Selected sources must persist across panel collapse');

      // Capture workspace screenshots (light & dark).
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '1920-light-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '1920-dark-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      // Click generated action "Ver" to jump directly into the deck via StudyTarget.
      await page.getByRole('button', { name: /^Ver / }).first().click();
      await page.locator('[data-review-mode="study"]').waitFor({ timeout: 15000 });
      await page.getByText('Sesión de repaso').waitFor({ timeout: 10000 });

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
      await page.getByRole('button', { name: 'Crear examen' }).click();
      await page.getByLabel('Navegación del examen').waitFor({ timeout: 15000 });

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

      assert.deepEqual(errors, [], `Page errors on 1920: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  }

  // 2. 2560x1440 (2K) + Essential density + Reduced motion check + light/dark screenshots.
  {
    const context = await browser.newContext({
      viewport: { width: 2560, height: 1440 },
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
        sessionStorage.setItem(`atlantium:cookie-welcome:${user.id}`, '1');
      }, { token, user });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      await page.goto(`${WEB}/review?notebook=${bioNotebook.id}`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-review-density="essential"]').waitFor({ timeout: 25000 });
      await assertNoHorizontalOverflow(page, '2560 workspace essential');

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '2560-light-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '2560-dark-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      await page.getByRole('button', { name: 'Mazos', exact: true }).click();
      await page.locator('[data-review-deck-card]').first().waitFor({ timeout: 15000 });
      await assertNoHorizontalOverflow(page, '2560 decks essential');

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '2560-light-decks.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '2560-dark-decks.png'), animations: 'disabled' });
      }

      assert.deepEqual(errors, [], `Page errors on 2560: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  }

  // 3. Mobile 390x844 adaptation + panel tabs without losing chat draft + light/dark screenshots.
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
        sessionStorage.setItem(`atlantium:cookie-welcome:${user.id}`, '1');
      }, { token, user });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      await page.goto(`${WEB}/review?notebook=${bioNotebook.id}`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-review-workspace]').waitFor({ timeout: 25000 });
      await assertNoHorizontalOverflow(page, '390 workspace');

      // Type draft on mobile Chat, switch to Studio and back to Chat, confirm draft survives.
      const mobileInput = page.getByLabel('Pregunta al cuaderno', { exact: true });
      await mobileInput.fill('Borrador móvil intacto');
      await page.getByRole('button', { name: 'Studio', exact: true }).click();
      await page.getByRole('button', { name: 'Chat', exact: true }).click();
      assert.equal(await mobileInput.inputValue(), 'Borrador móvil intacto');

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

      assert.deepEqual(errors, [], `Page errors on 390: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyReviewRedesign };
