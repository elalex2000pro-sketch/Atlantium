const assert = require('node:assert/strict');

async function verifyFlashcardImport(browser, { WEB, request }) {
  for (const width of [1440, 390]) {
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email: `flashcards-${width}-${Date.now()}@example.com`,
      password: 'FlashcardsSmoke123',
      full_name: 'Estudiante Importación',
    });
    const user = await request('/auth/me', token);
    const notebook = await request('/notebooks', token, 'POST', { title: 'Importación de biología' });
    const existing = await request('/flashcards', token, 'POST', {
      front: 'Tarjeta anterior', back: 'Respuesta anterior', notebook_id: notebook.id,
    });
    const { card: reviewed } = await request(`/flashcards/${existing.id}/review`, token, 'POST', { quality: 5 });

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
      await page.getByRole('button', { name: 'Mazos', exact: true }).click();
      await page.getByRole('button', { name: 'Importar tarjetas' }).click();
      const dialog = page.getByRole('dialog', { name: 'Importar tarjetas' });
      const file = dialog.getByLabel(/Archivo CSV/);
      const text = dialog.getByLabel('Texto de las tarjetas');
      const separator = dialog.getByLabel('Separador');
      const header = dialog.getByLabel('Cabecera');
      const preview = dialog.getByRole('button', { name: 'Ver vista previa' });
      const revise = dialog.getByRole('button', { name: 'Revisar importación' });
      const confirm = dialog.getByRole('button', { name: 'Confirmar importación' });
      const changeSource = dialog.getByRole('button', { name: 'Cambiar origen o formato' });
      const answer = (line) => dialog.getByLabel(`Respuesta de la fila ${line}`);
      const question = (line) => dialog.getByLabel(`Pregunta de la fila ${line}`);
      const include = (line) => dialog.getByRole('checkbox', { name: `Incluir fila ${line}`, exact: true });
      const loadFile = async (name, buffer) => {
        await file.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(buffer) });
      };

      await loadFile('demasiado.csv', Buffer.alloc(3 * 1024 * 1024 + 1));
      await dialog.getByRole('alert').filter({ hasText: 'hasta 3 MB' }).waitFor();
      await loadFile('codificacion.tsv', [0xf1]);
      await dialog.getByRole('alert').filter({ hasText: 'UTF-8' }).waitFor();
      await loadFile('tarjetas.csv', '\uFEFFPregunta,Respuesta\r\n"¿Qué es el ñandú?","Ave, también llamada ""avestruz""."\r\n"Línea doble","Primera línea\r\nSegunda línea"\r\n');
      await preview.click();
      assert.equal(await question(2).inputValue(), '¿Qué es el ñandú?');
      assert.equal(await answer(2).inputValue(), 'Ave, también llamada "avestruz".');
      assert.equal(await answer(3).inputValue(), 'Primera línea\nSegunda línea');
      await dialog.getByLabel('Mazo de destino').selectOption(notebook.id);
      await revise.click();
      assert.equal((await request('/flashcards', token)).length, 1, 'Confirmation must precede persistence');
      await confirm.click();
      await dialog.getByText('Se han importado 2 tarjetas.').waitFor();
      await dialog.getByRole('button', { name: 'Cerrar' }).click();
      await page.getByText('3 tarjetas en total', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Importar tarjetas' }).click();

      await loadFile('tabuladas.tsv', 'Término\tDefinición\n"Célula\tvegetal"\t"Contiene cloroplastos"');
      await header.selectOption('yes');
      await preview.click();
      await dialog.getByText(/Tabulación · Cabecera en la fila 1/).waitFor();
      assert.equal(await question(2).inputValue(), 'Célula\tvegetal');
      await dialog.getByLabel('Mazo de destino').selectOption('');
      await revise.click();
      await confirm.click();
      await dialog.getByText('Se ha importado 1 tarjeta.').waitFor();

      await loadFile('apuntes.txt', 'Símbolo;A, B\nEspaña;Madrid');
      await header.selectOption('no');
      await preview.click();
      await dialog.getByRole('alert').filter({ hasText: 'varios separadores' }).waitFor();
      await separator.selectOption(';');
      await preview.click();
      assert.equal(await answer(1).inputValue(), 'A, B');
      await revise.click();
      await confirm.click();
      await dialog.getByText('Se han importado 2 tarjetas.').waitFor();

      await text.fill('Pregunta;Respuesta\n\nTarjeta anterior;Respuesta anterior\nRepetida;Respuesta\nRepetida;Respuesta\nMalformada\n"Comillas";"cierre" extra\n¿Y León?;Castilla y León');
      await header.selectOption('auto');
      await preview.click();
      await dialog.getByLabel('Mazo de destino').selectOption(notebook.id);
      assert.equal(await dialog.getByText('La fila debe tener exactamente dos columnas.').count(), 2);
      await dialog.getByText('Revisa las comillas de esta fila.', { exact: true }).waitFor();
      await dialog.getByText('Ya está en el mazo de destino.').waitFor();
      await dialog.getByText('Esta tarjeta se repite en el lote.').waitFor();
      assert.ok(await revise.isDisabled());
      for (const line of [2, 3, 5, 7]) await include(line).uncheck();
      await answer(6).fill('Reparada');
      await dialog.getByLabel('Mazo de destino').selectOption('');
      await revise.click();
      await dialog.getByText('¿Guardar 3 tarjetas en «Sin cuaderno»?').waitFor();
      const dimensions = await dialog.evaluate((element) => ({
        width: element.getBoundingClientRect().width, scrollWidth: element.scrollWidth,
      }));
      assert.ok(dimensions.width <= width && dimensions.scrollWidth <= Math.ceil(dimensions.width));

      // The first request returns a definite failure. The second commits even though Chromium loses its response.
      let posts = 0;
      const bulk = '**/api/v1/flashcards/bulk';
      await page.route(bulk, async (route) => {
        posts++;
        if (posts === 1) {
          await route.fulfill({ status: 422, json: { detail: 'Contenido rechazado.' } });
          return;
        }
        const body = route.request().postDataJSON();
        const result = await request('/flashcards/bulk', token, 'POST', body);
        assert.equal(result.created, 3);
        await route.abort('failed');
      });
      await confirm.click();
      await dialog.getByText('No se pudo importar el lote. Contenido rechazado.').waitFor();
      assert.equal(await answer(6).inputValue(), 'Reparada');
      await revise.click();
      await confirm.evaluate((button) => { button.click(); button.click(); });
      await dialog.getByText(/Se perdió la confirmación del servidor/).waitFor();
      assert.equal(posts, 2);
      assert.equal(await answer(6).inputValue(), 'Reparada');
      assert.equal(await revise.count(), 0);
      const refresh = dialog.getByRole('button', { name: 'Actualizar mazos' });
      await page.route('**/api/v1/flashcards', (route) => route.abort('failed'));
      await refresh.click();
      await dialog.getByText(/No se pudieron actualizar los mazos/).waitFor();
      assert.equal(await revise.count(), 0, 'A failed refresh must keep import blocked');
      await page.unroute('**/api/v1/flashcards');
      await refresh.click();
      await dialog.getByText(/Mazos actualizados/).waitFor();
      assert.ok(await revise.isDisabled());
      assert.equal(posts, 2);
      await page.unroute(bulk);

      const persisted = await request('/flashcards', token);
      assert.equal(persisted.length, 9);
      assert.equal(persisted.find((card) => card.front === 'Célula\tvegetal').back, 'Contiene cloroplastos');
      assert.equal(persisted.find((card) => card.front === 'Símbolo').back, 'A, B');
      assert.deepEqual(persisted.find((card) => card.id === existing.id), reviewed);
      assert.equal(persisted.find((card) => card.front === 'Malformada').back, 'Reparada');
      assert.equal(persisted.find((card) => card.front === '¿Y León?').notebook_id, null);
      await dialog.getByRole('button', { name: 'Cerrar' }).click();
      await page.getByText('9 tarjetas en total', { exact: true }).waitFor();

      // Use a fresh view to check persisted imports and the size/quantity guards.
      await page.reload();
      await page.getByRole('button', { name: 'Mazos', exact: true }).click();
      await page.getByText('9 tarjetas en total', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Importar tarjetas' }).click();
      await separator.selectOption(';');
      await text.fill(Array.from({ length: 101 }, (_, index) => `Pregunta ${index};Respuesta`).join('\n'));
      await preview.click();
      await dialog.getByText(/El máximo es de 100 tarjetas/).waitFor();
      assert.ok(await revise.isDisabled());
      await include(1).uncheck();
      assert.ok(await revise.isEnabled());
      await dialog.getByRole('button', { name: 'Siguiente' }).click();
      await dialog.getByText('Página 2 de 6').waitFor();
      await changeSource.click();
      await text.fill(`${'ñ'.repeat(2001)};Respuesta`);
      await preview.click();
      await dialog.getByText(/La pregunta admite 2.000 caracteres/).waitFor();
      assert.ok(await revise.isDisabled());

      // JSON import: invalid syntax, file upload with duplicates/errors, quick exclude, and pasted JSON.
      await changeSource.click();
      await separator.selectOption('auto');
      await loadFile('roto.json', '{ invalido');
      await preview.click();
      await dialog.getByRole('alert').filter({ hasText: 'El JSON no es válido' }).waitFor();

      await loadFile('tarjetas.json', JSON.stringify({
        tarjetas: [
          { pregunta: 'Mitocondria', respuesta: 'Central energética celular' },
          { front: 'Tarjeta anterior', back: 'Respuesta anterior' },
          { front: 'Mitocondria', back: 'Central energética celular' },
          { front: 42, back: 'No texto' },
        ],
      }));
      await preview.click();
      await dialog.getByText('JSON', { exact: true }).waitFor();
      await dialog.getByLabel('Mazo de destino').selectOption(notebook.id);
      await dialog.getByText('Ya está en el mazo de destino.').waitFor();
      await dialog.getByText('Esta tarjeta se repite en el lote.').waitFor();
      await dialog.getByText('La pregunta y la respuesta deben ser texto.').waitFor();
      assert.ok(await revise.isDisabled());
      await dialog.getByRole('button', { name: 'Excluir con errores o duplicadas' }).click();
      assert.ok(await revise.isEnabled());
      await revise.click();
      await confirm.click();
      await dialog.getByText('Se ha importado 1 tarjeta.').waitFor();

      await text.fill(JSON.stringify([['Ribosoma', 'Sintetiza proteínas']]));
      await preview.click();
      await dialog.getByLabel('Mazo de destino').selectOption(notebook.id);
      await revise.click();
      await confirm.click();
      await dialog.getByText('Se ha importado 1 tarjeta.').waitFor();

      const afterJson = await request('/flashcards', token);
      assert.equal(afterJson.length, 11);
      assert.equal(afterJson.find((card) => card.front === 'Mitocondria').back, 'Central energética celular');
      assert.equal(afterJson.find((card) => card.front === 'Ribosoma').back, 'Sintetiza proteínas');
      assert.deepEqual(afterJson.find((card) => card.id === existing.id), reviewed, 'Existing SM-2 progress must remain intact after JSON import');
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyFlashcardImport };
