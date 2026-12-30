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

// Medir antes de pulsar: Playwright desplazaría la página al hacer click.
async function assertRatingsReachable(page) {
  await page.waitForFunction(() => {
    const buttons = document.querySelectorAll('[aria-label="Valorar respuesta"] button');
    const nav = document.querySelector('[data-mobile-nav]')?.getBoundingClientRect();
    const bottom = nav?.height ? nav.top : innerHeight;
    return buttons.length === 4 && [...buttons].every(button => {
      const rect = button.getBoundingClientRect();
      return !button.disabled && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= bottom
        && button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    });
  }, null, { timeout: 5000 });
}

async function verifyLongCardRatings(page, { WEB, request, token }) {
  const notebook = await request('/notebooks', token, 'POST', { title: 'Respuestas largas', content: 'Biología' });
  const cases = [
    [390, 844, 'Otra vez'], [568, 320, 'Difícil'], [320, 640, 'Bien'], [740, 360, 'Fácil'],
  ];
  for (const [width] of cases) {
    await request('/flashcards', token, 'POST', {
      notebook_id: notebook.id,
      front: 'Pregunta ' + width,
      back: 'La mitocondria produce ATP mediante la respiración celular. '.repeat(20),
    });
  }
  await page.goto(WEB + '/review?notebook=' + notebook.id);
  await page.getByRole('button', { name: 'Estudiar 4 pendientes' }).click();
  const show = page.getByRole('button', { name: 'Mostrar respuesta' });
  const ratings = page.getByRole('group', { name: 'Valorar respuesta' });
  for (const [width, height, label] of cases) {
    await page.setViewportSize({ width, height });
    await show.click();
    await assertRatingsReachable(page);
    if (width === 390) {
      // Reabrir desde una posición donde el grupo cabe en la ventana, pero se
      // solaparía con la barra. Calcularla sin depender de la fuente del sistema.
      const start = await ratings.evaluate(group => {
        const nav = document.querySelector('[data-mobile-nav]').getBoundingClientRect();
        return scrollY + group.getBoundingClientRect().bottom - (nav.top + nav.height / 2);
      });
      await page.getByRole('button', { name: 'Ver pregunta', exact: true }).last().click();
      await page.evaluate(y => window.scrollTo(0, y), start);
      await show.click();
      await assertRatingsReachable(page);
    }

    // Pulsar por coordenadas para evitar el desplazamiento automático de locator.click().
    const box = await ratings.getByRole('button', { name: new RegExp('^' + label) }).boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByText(label + ' 1', { exact: true }).waitFor();
    await show.waitFor();
  }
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
  const destination = dialog.getByLabel('Cuaderno (opcional)');
  if (notebookId) assert.equal(await destination.inputValue(), notebookId);
  else await destination.selectOption('');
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
  await page.getByRole('tab', { name: 'Modo examen', exact: true }).click();
  await row(renamed).getByRole('button', { name: 'Abrir' }).click();
  await page.locator('#exam-q-0').getByRole('button', { name: /Lisboa/ }).click();
  await page.locator('#exam-q-1').getByRole('button', { name: /Sevilla/ }).click();
  await page.getByRole('button', { name: 'Corregir examen' }).click();
  await page.getByText('50% de aciertos', { exact: true }).waitFor();
  await page.getByText('Madrid es la capital.', { exact: true }).waitFor();
  await row(renamed).getByText(/Nota: 1\/2/).waitFor();
  assert.equal(await row(renamed).getByRole('button', { name: 'Editar' }).count(), 0);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('tab', { name: 'Modo examen', exact: true }).click();
  await row(renamed).getByRole('button', { name: 'Abrir' }).click();
  await page.getByText('50% de aciertos', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Corregir examen' }).count(), 0);
  await assertNoHorizontalOverflow(page, `${width} completed manual exam`);
}

async function verifyStudyGames(browser, { WEB, request }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `review-games-${Date.now()}@example.com`,
    password: 'ReviewGames123',
    full_name: 'Estudiante Minijuegos',
  });
  const user = await request('/auth/me', token);
  const notebook = (title) => request('/notebooks', token, 'POST', { title, content: '' });
  const add = (deck, front, back) => request('/flashcards', token, 'POST', {
    front, back, notebook_id: deck.id,
  });
  const [large, small, spelling, empty] = await Promise.all([
    notebook('Mazo completo'), notebook('Mazo pequeño'),
    notebook('Ortografía'), notebook('Sin tarjetas'),
  ]);
  const terms = ['Almendra', 'Brújula', 'Cascada', 'Delfín', 'Esfera',
    'Faro', 'Glaciar', 'Huella', 'Invierno', 'Jazmín'];
  const answers = new Map(terms.map((term, index) => [`Pista ${index + 1}`, `${term} en contexto.`]));
  const seeded = await Promise.all([...answers].map(([front, back]) => add(large, front, back)));
  await request(`/flashcards/${seeded[0].id}/review`, token, 'POST', { quality: 4 });
  await Promise.all([
    add(small, 'Lenguaje', 'Para C++ se usa otro nombre.'),
    add(small, '  LENGUAJE ', 'para c++  se usa otro nombre.'),
    add(small, '¿Destino?', 'Respuesta norte.'),
    add(small, 'destino', 'Respuesta sur.'),
    add(spelling, 'Acento', 'Café en taza.'),
    add(spelling, 'Letra', 'Cañón de acero.'),
    add(spelling, 'Otra pista', 'CAFÉ en taza.'),
  ]);
  const cardProgress = async () => (await request('/flashcards', token))
    .map(({ id, ease, interval_days, repetitions, due_at }) =>
      ({ id, ease, interval_days, repetitions, due_at }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const progressBefore = await cardProgress();

  for (const [width, difficulties] of [[1440, [['easy', 'Fácil', 3], ['hard', 'Difícil', 10]]],
    [390, [['normal', 'Normal', 5]]]]) {
    const context = await browser.newContext({
      viewport: { width, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
    });
    try {
      await context.addInitScript(({ token, user, mobile }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        localStorage.setItem('academic-autopilot-theme-v18', mobile ? 'dark' : 'light');
        localStorage.setItem('academic-autopilot-preferences', JSON.stringify({ density: mobile ? 'essential' : 'detailed' }));
        window.gameAwards = [];
        window.addEventListener('autopilot:xp', ({ detail }) => window.gameAwards.push(detail));
      }, { token, user, mobile: width === 390 });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${WEB}/review?notebook=${large.id}`);
      await page.getByRole('tab', { name: 'Minijuegos', exact: true }).click();
      const deck = page.getByLabel('Mazo', { exact: true });
      const difficulty = page.getByLabel('Dificultad', { exact: true });
      const quiz = page.getByRole('button', { name: /Quiz relámpago/ });
      const matching = page.getByRole('button', { name: /Unir conceptos/ });
      const cloze = page.getByRole('button', { name: /Rellenar huecos/ });
      const change = page.getByRole('button', { name: 'Cambiar juego' });
      const toMenu = page.getByRole('button', { name: 'Elegir otro juego' });
      const question = page.getByRole('heading', { level: 3, name: /^Pista \d+$/ });
      const missing = page.getByRole('textbox', { name: 'Palabra que falta' });
      const check = page.getByRole('button', { name: 'Comprobar', exact: true });
      const next = page.getByRole('button', { name: /^(Siguiente|Ver resultado)$/ });
      const concepts = page.getByText('Conceptos', { exact: true }).locator('..');
      const definitions = page.getByText('Definiciones', { exact: true }).locator('..');
      const awards = () => page.evaluate(() => window.gameAwards);
      const xp = () => page.evaluate((id) =>
        JSON.parse(localStorage.getItem(`autopilot:gamification:${id}`))?.xp ?? 0, user.id);
      const doubleClick = (button) => button.evaluate((element) => { element.click(); element.click(); });
      let completed = 0;
      async function verifyResult(score, count, label) {
        await page.getByRole('heading', { name: `${score} de ${count} aciertos`, exact: true }).waitFor();
        await page.getByText(label, { exact: true }).waitFor();
        await page.getByText(/% precisión$/).waitFor();
        const events = await awards();
        assert.equal(events.length, ++completed);
        assert.equal(events.at(-1).userId, user.id);
        assert.equal(events.at(-1).amount, 70);
        assert.equal(await xp(), completed * 70);
      }

      assert.equal(await deck.inputValue(), 'all');
      await deck.selectOption(empty.id);
      for (const game of [quiz, matching, cloze]) {
        assert.ok(await game.isDisabled());
        await game.getByText(/Hace[n]? falta/).waitFor();
      }
      await deck.selectOption(small.id);
      await difficulty.selectOption('hard');
      assert.ok(await quiz.isDisabled());
      assert.ok(await matching.isDisabled());
      await cloze.getByText('1 pregunta', { exact: true }).waitFor();
      await cloze.click();
      await page.getByRole('heading', { level: 3, name: /^lenguaje$/i }).waitFor();
      await missing.fill(' C ');
      await check.click();
      await page.getByText(/La respuesta era «c\+\+»/i).waitFor();
      await change.click();
      await cloze.click();
      await missing.fill('  C++  ');
      await doubleClick(check);
      await next.click();
      await verifyResult(1, 1, 'Difícil');
      await toMenu.click();

      await deck.selectOption(spelling.id);
      await quiz.getByText('3 preguntas', { exact: true }).waitFor();
      assert.ok(await matching.isDisabled(), 'Shared definitions make the small board ambiguous');
      await quiz.click();
      const spellingOptions = page.getByRole('heading', { level: 3 })
        .filter({ hasText: /^(Acento|Letra|Otra pista)$/ })
        .locator('xpath=..').getByRole('button', { name: /^[A-D] / });
      await spellingOptions.first().waitFor();
      assert.equal(await spellingOptions.count(), 2, 'Equivalent answers appear only once');
      await change.click();
      await cloze.click();
      const seen = new Set();
      for (let step = 0; step < 3; step += 1) {
        const heading = page.getByRole('heading', { level: 3, name: /^(Acento|Letra|Otra pista)$/ });
        const front = await heading.textContent();
        seen.add(front);
        await missing.fill(front === 'Letra' ? 'canón' : 'cafe');
        await check.click();
        await page.getByText(front === 'Letra' ? /La respuesta era «cañón»/i : /La respuesta era «café»/i).waitFor();
        await next.click();
      }
      assert.equal(seen.size, 3);
      await page.getByRole('heading', { name: '0 de 3 aciertos', exact: true }).waitFor();
      assert.equal((await awards()).length, completed);
      await toMenu.click();

      await deck.selectOption(large.id);
      for (const [value, label, count] of difficulties) {
        await difficulty.selectOption(value);
        await quiz.getByText(`${count} preguntas`, { exact: true }).waitFor();
        await matching.getByText(`${count} parejas`, { exact: true }).waitFor();
        await cloze.getByText(`${count} preguntas`, { exact: true }).waitFor();
        await quiz.click();
        await page.getByText(`Dificultad ${label}`, { exact: true }).waitFor();
        await assertNoHorizontalOverflow(page, `${width} quiz`);
        const questions = new Set();
        for (let step = 0; step < count; step += 1) {
          const front = await question.textContent();
          questions.add(front);
          const options = question.locator('..').getByRole('button', { name: /^[A-D] / });
          assert.equal(await options.count(), 4);
          const correct = options.filter({ hasText: answers.get(front) });
          await doubleClick(correct);
          await page.getByText('¡Correcto!', { exact: true }).waitFor();
          await doubleClick(next);
        }
        assert.equal(questions.size, count, 'Quiz prompts are unique');
        await verifyResult(count, count, label);
        await page.getByRole('button', { name: 'Jugar otra ronda' }).click();
        await page.getByText(`1 / ${count} · 0 aciertos`, { exact: true }).waitFor();
        await change.click();

        await matching.click();
        await assertNoHorizontalOverflow(page, `${width} matching`);
        const first = await concepts.getByRole('button').first().textContent();
        const another = await concepts.getByRole('button').nth(1).textContent();
        await concepts.getByRole('button', { name: first, exact: true }).click();
        await definitions.getByRole('button', { name: answers.get(another), exact: true }).click();
        await page.getByRole('status').getByText(/Esa definición no corresponde/).waitFor();
        await change.click();
        await matching.click();
        assert.equal(await concepts.locator('[aria-pressed="true"]').count(), 0);
        const fronts = await concepts.getByRole('button').allTextContents();
        assert.equal(new Set(fronts).size, count);
        for (const [index, front] of fronts.entries()) {
          const concept = concepts.getByRole('button', { name: front, exact: true });
          const definition = definitions.getByRole('button', { name: answers.get(front), exact: true });
          await doubleClick(concept);
          assert.equal(await concept.getAttribute('aria-pressed'), 'true');
          if (index === 0) {
            await page.waitForTimeout(550); // A mismatch timer from the abandoned game cleared selections here.
            assert.equal(await concept.getAttribute('aria-pressed'), 'true');
          }
          await doubleClick(definition);
          if (index + 1 < count) {
            await page.getByText(`${index + 1} / ${count} parejas`, { exact: true }).waitFor();
            assert.ok(await definition.isDisabled());
          }
        }
        await verifyResult(count, count, label);
        await toMenu.click();

        await cloze.click();
        await assertNoHorizontalOverflow(page, `${width} cloze`);
        for (let step = 0; step < count; step += 1) {
          const answer = answers.get(await question.textContent()).split(' ')[0];
          await missing.fill(`  ${answer.toUpperCase().normalize('NFD')}  `);
          await doubleClick(check);
          await page.getByText('¡Correcto! La palabra encaja.', { exact: true }).waitFor();
          await doubleClick(next);
        }
        await verifyResult(count, count, label);
        await toMenu.click();
      }

      // Fase 8 Bloque 1: Verdadero o Falso, Respuesta escrita, ayudas por dificultad y repaso de fallos.
      const trueFalse = page.getByRole('button', { name: /Verdadero o Falso/ });
      const recall = page.getByRole('button', { name: /Respuesta escrita/ });
      const reverseAnswers = new Map([...answers.entries()].map(([front, back]) => [back, front]));

      await difficulty.selectOption('easy');
      await cloze.click();
      const wordBank = page.getByRole('group', { name: 'Banco de palabras' });
      await wordBank.waitFor();
      await wordBank.getByRole('button').first().click();
      assert.ok((await missing.inputValue()).length > 0);
      await change.click();

      await quiz.click();
      await page.getByRole('button', { name: /Descartar 2 opciones/ }).click();
      assert.equal(await question.locator('..').getByRole('button', { name: /^[A-D] /, disabled: true }).count(), 2);
      await change.click();

      await trueFalse.getByText('3 preguntas', { exact: true }).waitFor();
      await trueFalse.click();
      await assertNoHorizontalOverflow(page, `${width} trueFalse`);
      for (let step = 0; step < 3; step += 1) {
        const front = await question.textContent();
        const statement = (await question.locator('..').locator('p').first().textContent()).trim();
        const isMatch = statement === answers.get(front);
        await page.getByRole('button', { name: isMatch ? /Verdadero/ : /Falso/ }).click();
        await doubleClick(next);
      }
      await verifyResult(3, 3, 'Fácil');
      await page.getByText('Mejor racha: 3', { exact: true }).waitFor();
      await toMenu.click();

      await recall.getByText('3 preguntas', { exact: true }).waitFor();
      await recall.click();
      await assertNoHorizontalOverflow(page, `${width} recall easy`);
      await page.getByText(/^Pista:/).waitFor();
      const recallInput = page.getByRole('textbox', { name: 'Tu respuesta' });
      for (let step = 0; step < 3; step += 1) {
        const front = await question.textContent();
        await recallInput.fill(step === 0 ? 'respuesta incorrecta' : answers.get(front));
        await check.click();
        await next.click();
      }
      await page.getByRole('heading', { name: '2 de 3 aciertos', exact: true }).waitFor();
      await page.getByText('Para repasar (1)', { exact: true }).waitFor();
      const expectedAfterPartial = (await awards()).at(-1).amount;
      assert.equal(expectedAfterPartial, 53);
      completed += 1;
      await page.getByRole('button', { name: 'Practicar fallos (1)' }).click();
      const retryFront = await question.textContent();
      await recallInput.fill(answers.get(retryFront));
      await check.click();
      await next.click();
      await page.getByRole('heading', { name: '1 de 1 aciertos', exact: true }).waitFor();
      completed += 1;
      assert.equal((await awards()).length, completed);
      await toMenu.click();

      await difficulty.selectOption('normal');
      await recall.click();
      await page.getByRole('button', { name: 'Ver pista' }).click();
      await page.getByText(/^Pista:/).waitFor();
      await change.click();

      await difficulty.selectOption('hard');
      await recall.click();
      await page.getByText('Definición · escribe el concepto', { exact: true }).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Ver pista' }).count(), 0);
      const reversedPrompt = (await page.getByRole('heading', { level: 3 }).textContent()).trim();
      assert.ok(reverseAnswers.has(reversedPrompt), 'Hard recall prompts with unique definition');
      await change.click();

      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(await cardProgress(), progressBefore, 'Minigames preserve persisted SM-2 progress');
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

      // Reproduce el orden por edición más reciente aunque SQLite empate en el segundo.
      // La selección explícita de Biología debe prevalecer sobre Historia en primer lugar.
      await page.route('**/api/v1/notebooks', async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        const response = await route.fetch({ maxRetries: 2 });
        const notebooks = await response.json();
        notebooks.sort((a, b) => Number(b.id === historyNotebook.id) - Number(a.id === historyNotebook.id));
        await route.fulfill({ response, json: notebooks });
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
      assert.ok(await sourcePanel.isVisible());
      assert.ok(await materialPanel.isVisible());
      await workspace.getByText('Tema-4-La-celula.txt', { exact: true }).waitFor();
      await workspace.getByText('Progreso de estudio', { exact: true }).waitFor();
      await workspace.getByText(bioNotebook.content.split('\n')[0], { exact: false }).first().waitFor();

      // Capture workspace screenshots (light & dark).
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '1920-light-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '1920-dark-workspace.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      // El acceso general a Minijuegos usa el SegmentedControl superior.
      await page.getByRole('tab', { name: 'Minijuegos', exact: true }).click();
      await page.getByRole('button', { name: 'Volver al cuaderno' }).click();
      await material.getByRole('button', { name: 'Estudiar 4 pendientes' }).click();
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
      await assertRatingsReachable(page);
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

      const pickReviewOption = async (combobox, label) => {
        await combobox.click();
        await page.getByRole('listbox').getByRole('option').filter({ hasText: label }).first().click();
      };
      const expectReviewLabel = async (combobox, label, message) => {
        assert.ok((await combobox.innerText()).includes(label), message || `Esperaba "${label}" en "${await combobox.innerText()}"`);
      };

      // Create a manual flashcard and verify count increases.
      const source = page.getByRole('combobox', { name: 'Cuaderno de origen', exact: true });
      await expectReviewLabel(source, bioNotebook.title);
      const manual = page.getByRole('combobox', { name: 'Destino de la tarjeta', exact: true });
      await expectReviewLabel(manual, bioNotebook.title);
      await pickReviewOption(manual, 'Sin cuaderno');
      await expectReviewLabel(manual, 'Sin cuaderno', 'Se puede crear sin cuaderno');
      await expectReviewLabel(source, bioNotebook.title, 'El generador sigue necesitando apuntes');
      await pickReviewOption(manual, bioNotebook.title);
      const beforeCardsCount = (await request('/flashcards', token)).length;
      await page.getByLabel('Pregunta de la tarjeta').fill('¿Qué es la ósmosis?');
      await page.getByLabel('Respuesta de la tarjeta').fill('Paso de agua a través de una membrana semipermeable.');
      // Consultar otra materia no borra el borrador ni lo reasigna silenciosamente.
      await page.getByRole('tab', { name: 'Modo examen', exact: true }).click();
      await pickReviewOption(page.getByRole('combobox', { name: 'Cuaderno para el examen', exact: true }), historyNotebook.title);
      await page.getByRole('tab', { name: 'Mazos', exact: true }).click();
      await expectReviewLabel(source, historyNotebook.title);
      await expectReviewLabel(manual, bioNotebook.title);
      assert.equal(await page.getByLabel('Pregunta de la tarjeta').inputValue(), '¿Qué es la ósmosis?');
      assert.equal(await page.getByLabel('Respuesta de la tarjeta').inputValue(), 'Paso de agua a través de una membrana semipermeable.');
      await page.getByRole('button', { name: 'Añadir al mazo' }).click();
      await page.getByText('Tarjeta añadida.').waitFor({ timeout: 10000 });
      const afterManual = await request('/flashcards', token);
      assert.equal(afterManual.length, beforeCardsCount + 1, 'Manual flashcard must persist');
      assert.equal(afterManual.find(card => card.front === '¿Qué es la ósmosis?')?.notebook_id, bioNotebook.id);

      // Generate heuristic flashcards from notebook.
      await expectReviewLabel(manual, historyNotebook.title);
      await pickReviewOption(source, bioNotebook.title);
      const generateButton = page.getByRole('button', { name: 'Generar', exact: true });
      await generateButton.waitFor({ state: 'visible', timeout: 10000 });
      await generateButton.click();
      await page.getByText(/tarjetas creadas/i).waitFor({ timeout: 30000 });
      const generated = (await request('/flashcards', token)).filter(card => !afterManual.some(old => old.id === card.id));
      assert.ok(generated.length > 1 && generated.every(card => card.notebook_id === bioNotebook.id));
      await page.getByRole('button', { name: 'Importar tarjetas' }).click();
      const importer = page.getByRole('dialog', { name: 'Importar tarjetas' });
      await importer.getByLabel('Texto de las tarjetas').fill('Célula;Unidad de vida');
      await importer.getByRole('button', { name: 'Ver vista previa' }).click();
      assert.equal(await importer.getByLabel('Mazo de destino').inputValue(), bioNotebook.id);
      await importer.getByRole('button', { name: 'Cerrar' }).click();

      // Fase 8 final: Extraer tarjetas por reglas desde texto en prosa sin IA.
      await page.getByRole('button', { name: 'Extraer desde notas', exact: true }).click();
      const cardRuleDialog = page.getByRole('dialog', { name: 'Generador por reglas sin IA' });
      await cardRuleDialog.waitFor();
      await cardRuleDialog.getByLabel('Origen del material').selectOption('text');
      await cardRuleDialog.getByLabel('Apuntes o texto estructurado').fill(
        'La meiosis genera células haploides.\nEn 1953 se describió la doble hélice del ADN.',
      );
      await cardRuleDialog.getByRole('button', { name: 'Generar vista previa' }).click();
      await cardRuleDialog.getByText('2 tarjetas preparadas', { exact: true }).waitFor();
      await cardRuleDialog.getByRole('button', { name: /Guardar tarjetas \(2\)/ }).click();
      await cardRuleDialog.getByText(/Se han guardado 2 tarjetas generadas por reglas/).waitFor();
      await cardRuleDialog.getByRole('button', { name: 'Cerrar' }).click();

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '1920-light-decks.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '1920-dark-decks.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      // Switch to Minijuegos, play Quiz relámpago to completion, verify XP awarded ONCE (no duplicate XP).
      await page.getByRole('tab', { name: 'Minijuegos', exact: true }).click();
      await page.getByText('Minijuegos de estudio').waitFor({ timeout: 10000 });
      assert.equal(await page.getByLabel('Mazo', { exact: true }).inputValue(), 'all');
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
          const raw = localStorage.getItem(`autopilot:gamification:${uid}`);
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
          const raw = localStorage.getItem(`autopilot:gamification:${uid}`);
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
          const raw = localStorage.getItem(`autopilot:gamification:${uid}`);
          return raw ? JSON.parse(raw).xp || 0 : 0;
        } catch {
          return 0;
        }
      }, user.id);
      assert.equal(xpLater, xpAfter, 'XP must not be awarded twice for the same round');

      // Switch to Modo examen, generate exam, answer all questions, grade, and verify history.
      await page.getByRole('tab', { name: 'Modo examen', exact: true }).click();
      const examSource = page.getByRole('combobox', { name: 'Cuaderno para el examen', exact: true });
      await expectReviewLabel(examSource, bioNotebook.title);
      await pickReviewOption(examSource, historyNotebook.title);
      await page.getByRole('tab', { name: 'Mazos', exact: true }).click();
      await expectReviewLabel(source, historyNotebook.title);
      await pickReviewOption(source, bioNotebook.title);
      await expectReviewLabel(manual, bioNotebook.title);
      await page.getByRole('tab', { name: 'Modo examen', exact: true }).click();
      await expectReviewLabel(examSource, bioNotebook.title);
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
      await page.getByRole('tab', { name: 'Modo examen', exact: true }).click();
      await page.getByRole('heading', { name: 'Historial de exámenes' }).waitFor();
      await page.getByText(new RegExp(`Nota: \\d+/${qCount}`)).waitFor();

      await verifyManualQuiz(page, { width: 1920, notebookId: bioNotebook.id, token, request, shotDir });

      assert.deepEqual(retiredRequests, []);
      assert.deepEqual(errors, [], `Page errors on 1920: ${errors.join('; ')}`);
    } finally {
      await Promise.all(context.pages().map(p => p.unrouteAll({ behavior: 'wait' })));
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
        await select.click();
        await page.getByRole('listbox').getByRole('option').filter({ hasText: historyNotebook.title }).first().click();
        await page.getByText(historyNotebook.content, { exact: true }).waitFor();
        assert.equal(await page.evaluate(id => localStorage.getItem('atlantium:review-last-notebook:' + id), user.id), historyNotebook.id);
        await page.goto(`${WEB}/review`, { waitUntil: 'domcontentloaded' });
        await page.getByText(historyNotebook.content, { exact: true }).waitFor();
        assert.ok((await select.innerText()).includes(historyNotebook.title));
        await select.click();
        await page.getByRole('listbox').getByRole('option').filter({ hasText: bioNotebook.title }).first().click();
        await page.getByText('Tema-4-La-celula.txt', { exact: true }).waitFor();
      }
      await assertNoHorizontalOverflow(page, `${width} workspace essential`);
      if (width < 640) {
        const modes = page.getByRole('tablist', { name: 'Modos de estudio' });
        assert.ok(await modes.evaluate(el => el.scrollWidth <= el.parentElement.clientWidth + 1),
          `${width}: los cuatro modos de repaso deben caber sin desplazar la barra`);
      }

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, `${width}-light-workspace.png`), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, `${width}-dark-workspace.png`), animations: 'disabled' });
        await setTheme(page, 'light');
      }

      await page.getByRole('tab', { name: 'Mazos', exact: true }).click();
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
      await page.getByText('Apuntes del cuaderno', { exact: true }).waitFor();
      await panels.getByRole('button', { name: 'Material', exact: true }).click();
      await page.getByText('Estudio y material', { exact: true }).waitFor();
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

      await page.getByRole('tab', { name: 'Mazos', exact: true }).click();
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
      await assertRatingsReachable(page);
      await page.setViewportSize({ width: 568, height: 320 });
      await assertRatingsReachable(page);
      const answer = page.getByRole('button', { name: 'Ver pregunta', exact: true }).first();
      await page.waitForFunction(card => {
        const rect = card.getBoundingClientRect();
        return card.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
      }, await answer.elementHandle(), { timeout: 5000 });
      await page.setViewportSize({ width: 320, height: 640 });
      await assertRatingsReachable(page);
      await page.getByRole('group', { name: 'Valorar respuesta' }).getByRole('button', { name: /Bien/ }).press('Enter');
      await page.getByText('Bien 1', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Mostrar respuesta' }).click();
      await assertRatingsReachable(page);
      await page.setViewportSize({ width: 390, height: 844 });

      await page.getByRole('tab', { name: 'Minijuegos', exact: true }).click();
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

      await page.getByRole('tab', { name: 'Modo examen', exact: true }).click();
      await page.getByRole('combobox', { name: 'Cuaderno para el examen', exact: true }).click();
      await page.getByRole('listbox').getByRole('option').filter({ hasText: bioNotebook.title }).first().click();
      await page.getByRole('button', { name: 'Generar desde apuntes' }).click();
      await page.getByLabel('Navegación del examen').waitFor();
      await assertNoHorizontalOverflow(page, '390 exam');
      await verifyManualQuiz(page, { width: 390, token, request, shotDir });

      // Fase 8 final: Generador por reglas sin IA (390px claro/oscuro, sin desbordamiento).
      await page.getByRole('button', { name: 'Rápido desde notas', exact: true }).click();
      const ruleDialog = page.getByRole('dialog', { name: 'Generador por reglas sin IA' });
      await ruleDialog.waitFor();
      await ruleDialog.getByRole('button', { name: 'Generar vista previa' }).click();
      await ruleDialog.getByText(/Reglas aplicadas:/).waitFor();
      const genOverflow = await ruleDialog.evaluate((el) => el.scrollWidth - el.clientWidth);
      assert.ok(genOverflow <= 2, `390 rule generator overflow ${genOverflow}px`);
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, '390-light-rule-generator.png'), animations: 'disabled' });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, '390-dark-rule-generator.png'), animations: 'disabled' });
        await setTheme(page, 'light');
      }
      await ruleDialog.getByLabel('Título del examen').fill('Examen reglas 390');
      await ruleDialog.getByRole('button', { name: /Guardar examen/ }).click();
      await ruleDialog.waitFor({ state: 'hidden' });
      await page.getByRole('heading', { name: 'Examen reglas 390', exact: true }).waitFor();
      await page.getByLabel('Navegación del examen').waitFor();
      await assertNoHorizontalOverflow(page, '390 rule exam');

      await verifyLongCardRatings(page, { WEB, request, token });
      assert.deepEqual(errors, [], `Page errors on 390: ${errors.join('; ')}`);
    } finally {
      await context.close();
    }
  }
  await verifyStudyGames(browser, { WEB, request });
}

module.exports = { verifyReviewRedesign };
