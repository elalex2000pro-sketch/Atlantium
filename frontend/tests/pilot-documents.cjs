const assert = require('node:assert/strict');

async function calculator({ page, WEB, request, account, check, shot, options }) {
  const size = options.width || 1280;
  const note = await request('/notebooks', account.token, 'POST', {
    title: 'Cálculos ' + size, content: 'Ejercicio = x',
  });
  const title = 'Calculadora · ' + size + ' · ';
  const dialog = page.getByRole('dialog', { name: 'Calculadora', exact: true });
  const key = name => dialog.getByRole('button', { name, exact: true });
  const press = async (...keys) => {
    for (const name of keys) await key(name).click();
  };
  const result = () => dialog.getByLabel('Resultado', { exact: true }).textContent();
  const bounds = async item => {
    const box = await item.boundingBox();
    const { width, height } = page.viewportSize();
    assert.ok(box && box.x >= -1 && box.x + box.width <= width + 1 &&
      box.y >= -1 && box.y + box.height <= height + 1, JSON.stringify(box));
    assert.ok(await item.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  };
  await check(title + 'menú visible, signos, porcentajes y paréntesis', async () => {
    await page.goto(WEB + '/documents?notebook=' + note.id);
    await page.waitForFunction(title => document.querySelector('input[aria-label="Título del cuaderno"]')?.value === title, note.title);
    await page.getByRole('button', { name: 'Herramientas', exact: true }).click();
    const menu = page.getByRole('menu', { name: 'Herramientas de documentos' });
    await menu.waitFor();
    await bounds(menu);
    await menu.getByRole('menuitem', { name: 'Calculadora', exact: true }).click();
    await dialog.waitFor();
    await press('fx', 'Abrir paréntesis', '8', '−', '3', 'Cerrar paréntesis', '×', '5', '0', '%', 'Calcular resultado');
    assert.equal(await result(), '2.5');
    await press('Cambiar de signo');
    assert.equal(await result(), '-2.5');
    await bounds(dialog);
    await shot('calculadora-' + size);
    await press('C', '1', '−', '3', 'Calcular resultado', 'x²', 'Calcular resultado');
    assert.equal(await result(), '4');
    const digits = [...'1234567890123'];
    await press('C', ...digits, 'Calcular resultado', '−', ...digits, 'Calcular resultado');
    assert.equal(await result(), '0');
  });
  await check(title + 'división por cero, recuperación y teclado', async () => {
    await press('C', '9', '÷', '0', 'Calcular resultado');
    assert.match(await dialog.getByRole('alert').innerText(), /dividir entre cero/);
    assert.ok(await key('Copiar').isDisabled());
    await press('Borrar último carácter', '2', 'Calcular resultado');
    assert.equal(await result(), '4.5');
    await key('C').press('Enter');
    assert.equal(await result(), '0');
    await key('7').press('Space');
    await page.keyboard.press(',');
    await page.keyboard.press('5');
    await page.keyboard.press('=');
    assert.equal(await result(), '7.5');
    await press('+', '1', 'Calcular resultado');
    assert.equal(await result(), '8.5');
  });
  await check(title + 'funciones científicas, ángulos e historial', async () => {
    const close = 'Cerrar paréntesis';
    for (const [keys, expected] of [
      [['sin', '3', '0', close], '0.5'],
      [['cos', '9', '0', close], '0'],
      [['tan', '4', '5', close], '1'],
      [['√', '1', '6', close, 'x²'], '16'],
      [['Ans', '1/x'], '0.0625'],
      [['ln', 'e', close, '+', 'log', '1', '0', close], '2'],
      [['2', 'xʸ', '6'], '64'],
      [['Cambiar entre grados y radianes', 'sin', 'π', '÷', '2', close], '1'],
      [['4', '.', '2', '5', '×', '4'], '17'],
    ]) {
      await press('C', ...keys, 'Calcular resultado');
      assert.equal(await result(), expected, keys.join(' '));
    }
    const hist = dialog.getByRole('button', { name: /^Historial/ });
    await hist.click();
    assert.equal(await hist.getAttribute('aria-expanded'), 'false');
    await hist.click();
    await dialog.getByTitle('Usar este resultado').filter({ hasText: '2^6' }).click();
    assert.equal(await result(), '64');
    await press('Borrar historial');
    await dialog.getByText('Aún no hay cálculos.', { exact: false }).waitFor();
    await bounds(dialog);
  });
  await check(title + 'fallo de copia, recuperación y cierre', async () => {
    // Impedir que el test escriba en el portapapeles del ordenador.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { writeText: async () => { throw new Error('Permiso denegado'); } },
      });
      const exec = document.execCommand.bind(document);
      document.execCommand = (...args) => args[0] === 'copy' ? false : exec(...args);
    });
    await press('Copiar');
    await dialog.getByText('No se pudo copiar').waitFor();
    await page.evaluate(() => { navigator.clipboard.writeText = async value => { window.copiedResult = value; }; });
    await press('Copiar');
    await key('Copiado').waitFor();
    assert.equal(await page.evaluate(() => window.copiedResult), '64');
    assert.equal((await dialog.getByRole('alert').innerText()).trim(), '');
    if (size >= 1024) {
      const field = page.getByRole('textbox', { name: 'Contenido del cuaderno' });
      await field.focus();
      await field.evaluate(el => el.setSelectionRange(el.value.length - 1, el.value.length));
      await press('Insertar');
      assert.equal(await field.inputValue(), 'Ejercicio = 64');
      await page.keyboard.type('7');
      assert.equal(await field.inputValue(), 'Ejercicio = 647');
      assert.equal(await result(), '64', 'Escribir en el apunte no debe modificar el cálculo');
    }
    await press('Cerrar calculadora');
    await dialog.waitFor({ state: 'hidden' });
  });
}

async function deletion({ page, WEB, request, account, check }) {
  const create = title => request('/notebooks', account.token, 'POST', { title, content: 'Mis apuntes' });
  const first = await create('Apunte de prueba para borrar');
  const second = await create('Apunte que quiero conservar');
  const open = page.getByRole('button', { name: 'Opciones del cuaderno' });
  const menu = page.getByRole('menu').filter({ hasText: 'Eliminar' });
  const ask = () => menu.getByRole('menuitem', { name: 'Eliminar cuaderno' }).click();
  await check('Cuadernos · cancelar una eliminación conserva la copia sincronizada', async () => {
    await page.goto(WEB + '/documents?notebook=' + first.id);
    await page.waitForFunction(title => document.querySelector('input[aria-label="Título del cuaderno"]')?.value === title, first.title);
    await open.click();
    await ask();
    await menu.getByText(first.title).waitFor();
    await menu.getByRole('button', { name: 'Cancelar' }).click();
    assert.equal((await request('/notebooks/' + first.id, account.token)).content, first.content);
  });
  await check('Cuadernos · una eliminación lenta respeta el nuevo editor, el borrador y la ruta', async () => {
    let finish;
    const hold = new Promise(resolve => { finish = resolve; });
    const target = '**/api/v1/notebooks/' + first.id;
    await page.route(target, async route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      await hold;
      await route.continue();
    });
    await ask();
    const pending = page.waitForRequest(r => r.url().endsWith('/notebooks/' + first.id) && r.method() === 'DELETE');
    await menu.getByRole('button', { name: 'Eliminar', exact: true }).click();
    const editor = page.getByLabel('Contenido del cuaderno');
    const saved = page.waitForResponse(r => r.url().endsWith('/notebooks/' + second.id) && r.request().method() === 'PATCH');
    try {
      await pending;
      await page.getByText(second.title, { exact: true }).first().click();
      await page.waitForFunction(title => document.querySelector('input[aria-label="Título del cuaderno"]')?.value === title, second.title);
      await editor.fill('Edición durante el borrado');
    } finally {
      finish();
    }
    await page.getByText(first.title, { exact: true }).waitFor({ state: 'hidden' });
    assert.equal(await editor.inputValue(), 'Edición durante el borrado');
    assert.equal(new URL(page.url()).searchParams.get('notebook'), second.id);
    assert.ok(!(await request('/notebooks', account.token)).some(item => item.id === first.id));
    // No forzar la salida mientras el editor aún avisa de cambios sin guardar.
    assert.ok((await saved).ok());
    assert.equal((await request('/notebooks/' + second.id, account.token)).content, 'Edición durante el borrado');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido del cuaderno"]')?.value === 'Edición durante el borrado');
  });
}

module.exports = { calculator, deletion };
