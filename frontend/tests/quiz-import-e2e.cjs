const assert = require('node:assert/strict');

async function verifyQuizImport(browser, { WEB, request }) {
  for (const width of [1440, 390]) {
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email: `quiz-import-${width}-${Date.now()}@example.com`,
      password: 'QuizImportSmoke123',
      full_name: 'Estudiante Exámenes',
    });
    const user = await request('/auth/me', token);
    const notebook = await request('/notebooks', token, 'POST', { title: 'Biología · Exámenes' });

    const completedSeed = await request('/quizzes', token, 'POST', {
      title: 'Examen completado previo',
      notebook_id: notebook.id,
      questions: [
        {
          question: '¿Qué molécula almacena energía inmediata?',
          options: ['ATP', 'ADN'],
          answer: 0,
          explanation: 'El ATP actúa como moneda energética.',
        },
      ],
    });
    const { quiz: gradedSeed } = await request(`/quizzes/${completedSeed.id}/submit`, token, 'POST', {
      answers: [0],
      expected_questions: completedSeed.questions,
    });
    const pendingSeed = await request('/quizzes', token, 'POST', {
      title: 'Examen pendiente previo',
      notebook_id: notebook.id,
      questions: [
        {
          question: '¿Cuál es la unidad básica de la vida?',
          options: ['Célula', 'Átomo'],
          answer: 0,
          explanation: null,
        },
      ],
    });

    const context = await browser.newContext({
      viewport: { width, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce',
    });
    try {
      await context.addInitScript(({ token, user, width }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        localStorage.setItem('academic-autopilot-theme-v18', width === 390 ? 'dark' : 'light');
        localStorage.setItem('academic-autopilot-preferences', JSON.stringify({
          density: width === 390 ? 'compact' : 'detailed', interfaceStyle: 'glass',
        }));
      }, { token, user, width });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));

      await page.goto(WEB + '/review');
      await page.getByRole('button', { name: 'Modo examen', exact: true }).click();
      await page.getByRole('button', { name: 'Importar preguntas' }).click();

      const dialog = page.getByRole('dialog', { name: 'Importar preguntas de examen' });
      const file = dialog.getByLabel(/Archivo CSV/);
      const text = dialog.getByLabel('Texto, CSV o JSON de las preguntas');
      const preview = dialog.getByRole('button', { name: 'Ver vista previa' });
      const revise = dialog.getByRole('button', { name: 'Revisar importación' });
      const confirm = dialog.getByRole('button', { name: 'Confirmar importación' });
      const changeSource = dialog.getByRole('button', { name: 'Cambiar origen o formato' });
      const loadFile = async (name, buffer) => {
        await file.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(buffer) });
      };

      // Guardrails: file size & UTF-8 encoding.
      await loadFile('grande.csv', Buffer.alloc(3 * 1024 * 1024 + 1));
      await dialog.getByRole('alert').filter({ hasText: 'hasta 3 MB' }).waitFor();
      await loadFile('invalido.csv', [0xf1]);
      await dialog.getByRole('alert').filter({ hasText: 'UTF-8' }).waitFor();

      // 1. Pasted structured text with errors, duplicate in batch, inline repair, and quick exclude.
      await text.fill([
        '1. ¿Cuál es la capital de Francia?',
        'A) Madrid',
        '*B) París',
        'C) Roma',
        'Explicación: París es la capital francesa.',
        '',
        '2. ¿Cuál es la capital de Francia?',
        'A) Roma',
        '*B) París',
        'C) Madrid',
        '',
        '3. ¿Qué orgánulo hace la fotosíntesis?',
        'A) Cloroplasto',
        'B) Ribosoma',
        '',
        '4. Pregunta con opciones repetidas',
        'A) Igual',
        'B) igual',
        'Respuesta: A',
      ].join('\n'));
      await preview.click();
      await dialog.getByText('Texto estructurado', { exact: true }).waitFor();
      await dialog.getByText('Esta pregunta se repite en el lote.').waitFor();
      await dialog.getByText('Selecciona la respuesta correcta.').waitFor();
      await dialog.getByText('Las opciones de la pregunta deben ser distintas.').waitFor();
      assert.ok(await revise.isDisabled());

      // Repair question 3 (starts at line 12) by marking option A as correct.
      await dialog.getByRole('radio', { name: 'Marcar opción A como correcta en pregunta 12' }).press('Space');
      // Exclude remaining duplicate (question 2) and invalid (question 4) in one click.
      await dialog.getByRole('button', { name: 'Excluir con errores o duplicadas' }).click();
      await dialog.getByLabel('Título del examen').fill('Examen texto pegado');
      await dialog.getByLabel('Cuaderno (opcional)').selectOption(notebook.id);
      assert.ok(await revise.isEnabled());
      await revise.click();

      assert.equal((await request('/quizzes', token)).length, 2, 'Confirmation must precede persistence');
      const dimensions = await dialog.evaluate((element) => ({
        width: element.getBoundingClientRect().width, scrollWidth: element.scrollWidth,
      }));
      assert.ok(dimensions.width <= width && dimensions.scrollWidth <= Math.ceil(dimensions.width));

      await confirm.click();
      await dialog.getByText('Se ha creado el examen «Examen texto pegado» con 2 preguntas.').waitFor();

      // 2. CSV file import with BOM, quotes, 2- and 4-option questions, and duplicate exam guard.
      const csvContent = [
        '\uFEFFPregunta;A;B;C;D;Correcta;Explicación',
        '"¿Agua en estado sólido?";Hielo;Vapor;Nube;Lluvia;A;"Por debajo de 0 °C"',
        '¿La Tierra gira alrededor del Sol?;Verdadero;Falso;;;A;Órbita heliocéntrica',
      ].join('\r\n');
      await loadFile('examen_csv.csv', csvContent);
      await preview.click();
      await dialog.getByText(/Punto y coma · Cabecera en la fila 1/).waitFor();
      assert.equal(await dialog.getByLabel('Título del examen').inputValue(), 'examen csv');
      await dialog.getByLabel('Título del examen').fill('Examen CSV');
      await revise.click();
      await confirm.click();
      await dialog.getByText('Se ha creado el examen «Examen CSV» con 2 preguntas.').waitFor();

      // Re-importing the exact same CSV with same title must be blocked as duplicate exam.
      await loadFile('examen_csv.csv', csvContent);
      await preview.click();
      await dialog.getByLabel('Título del examen').fill('Examen CSV');
      await dialog.getByRole('alert').filter({ hasText: 'Ya existe un examen idéntico' }).waitFor();
      assert.ok(await revise.isDisabled());
      await changeSource.click();

      // 3. JSON import: invalid syntax, valid file with suggested title, definite error & network recovery.
      await loadFile('roto.json', '{ invalido');
      await preview.click();
      await dialog.getByRole('alert').filter({ hasText: 'El JSON no es válido' }).waitFor();

      await loadFile('biologia.json', JSON.stringify({
        titulo: 'Examen JSON Biología',
        preguntas: [
          {
            enunciado: '¿Dónde se almacena el ADN eucariota?',
            opciones: ['Núcleo', 'Vacuola', 'Membrana'],
            correcta: 'A',
            explicacion: 'En eucariotas el ADN principal está en el núcleo.',
          },
          {
            question: '¿Qué gas necesitamos para respirar?',
            a: 'Nitrógeno',
            b: 'Oxígeno',
            answer: 'Oxígeno',
          },
        ],
      }));
      await preview.click();
      await dialog.getByText('JSON', { exact: true }).waitFor();
      assert.equal(await dialog.getByLabel('Título del examen').inputValue(), 'Examen JSON Biología');
      await revise.click();

      let posts = 0;
      const quizzesEndpoint = '**/api/v1/quizzes';
      await page.route(quizzesEndpoint, async (route) => {
        if (route.request().method() !== 'POST') {
          await route.continue();
          return;
        }
        posts++;
        if (posts === 1) {
          await route.fulfill({ status: 422, json: { detail: 'Preguntas rechazadas.' } });
          return;
        }
        const body = route.request().postDataJSON();
        const created = await request('/quizzes', token, 'POST', body);
        assert.equal(created.questions.length, 2);
        await route.abort('failed');
      });

      await confirm.click();
      await dialog.getByText('No se pudo importar el examen. Preguntas rechazadas.').waitFor();
      assert.equal(await dialog.getByLabel('Título del examen').inputValue(), 'Examen JSON Biología');

      await revise.click();
      await confirm.evaluate((button) => { button.click(); button.click(); });
      await dialog.getByText(/Se perdió la confirmación del servidor/).waitFor();
      assert.equal(posts, 2);
      assert.equal(await revise.count(), 0);

      const refreshButton = dialog.getByRole('button', { name: 'Actualizar exámenes' });
      await refreshButton.click();
      await dialog.getByText(/Exámenes actualizados/).waitFor();
      await dialog.getByRole('alert').filter({ hasText: 'Ya existe un examen idéntico' }).waitFor();
      assert.ok(await revise.isDisabled());
      await page.unroute(quizzesEndpoint);

      await dialog.getByRole('button', { name: 'Cerrar' }).click();

      // Verify persisted quizzes and strict preservation of existing completed & pending exams.
      const persisted = await request('/quizzes', token);
      assert.equal(persisted.length, 5);
      assert.deepEqual(
        persisted.find((quiz) => quiz.id === completedSeed.id),
        gradedSeed,
        'Completed exam progress and score must remain intact',
      );
      assert.deepEqual(
        persisted.find((quiz) => quiz.id === pendingSeed.id),
        pendingSeed,
        'Pending exam must remain intact and never be overwritten',
      );

      const fromText = persisted.find((quiz) => quiz.title === 'Examen texto pegado');
      assert.equal(fromText.questions.length, 2);
      assert.equal(fromText.questions[0].answer, 1);
      assert.equal(fromText.questions[0].explanation, 'París es la capital francesa.');
      assert.equal(fromText.questions[1].answer, 0);

      const fromCsv = persisted.find((quiz) => quiz.title === 'Examen CSV');
      assert.equal(fromCsv.questions.length, 2);
      assert.deepEqual(fromCsv.questions[1].options, ['Verdadero', 'Falso']);

      const fromJson = persisted.find((quiz) => quiz.title === 'Examen JSON Biología');
      assert.equal(fromJson.questions.length, 2);
      assert.equal(fromJson.questions[1].answer, 1);

      // Reload and verify imported exams appear in Historial de exámenes.
      await page.reload();
      await page.getByRole('button', { name: 'Modo examen', exact: true }).click();
      await page.getByText('Examen texto pegado', { exact: true }).waitFor();
      await page.getByText('Examen CSV', { exact: true }).waitFor();
      await page.getByText('Examen JSON Biología', { exact: true }).waitFor();
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyQuizImport };
