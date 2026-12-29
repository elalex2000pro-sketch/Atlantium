/* Regresiones del piloto. Solo se ejecuta después de comprobar el entorno aislado en smoke.cjs. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function student(request, name) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: 'pilot-' + randomUUID() + '@example.com', password: 'Pilot-' + randomUUID(), full_name: name,
  });
  return { token, user: await request('/auth/me', token) };
}

async function newSession(browser, WEB, account, {
  width = 1280, height = 800, theme = 'light', density = 'detailed', ...options
} = {}) {
  const context = await browser.newContext({
    viewport: { width, height }, hasTouch: width < 768, reducedMotion: 'reduce',
    serviceWorkers: 'block', colorScheme: theme, ...options,
    storageState: { cookies: [], origins: [{ origin: new URL(WEB).origin, localStorage: [
      { name: 'autopilot_token', value: account.token },
      { name: 'autopilot_user', value: JSON.stringify(account.user) },
      { name: 'hasCompletedOnboarding_v1', value: 'true' },
      { name: 'academic-autopilot-theme-v18', value: theme },
      { name: 'academic-autopilot-preferences', value: JSON.stringify({ density, interfaceStyle: 'glass' }) },
    ] }] },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  return page;
}

async function search(page, title) {
  await page.keyboard.press('Control+k');
  const dialog = page.getByRole('dialog', { name: 'Buscador rápido' });
  await dialog.getByRole('textbox').fill(title);
  await dialog.getByRole('button', { name: title, exact: true }).waitFor();
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
}

async function checkNotebook(page, title, content) {
  await page.waitForFunction(({ title, content }) => {
    const field = document.querySelector('input[aria-label="Título del cuaderno"]');
    const editor = document.querySelector('textarea[aria-label="Contenido del cuaderno"]');
    return field && !field.readOnly && field.value === title && !editor.readOnly && editor.value === content;
  }, { title, content });
}

async function notebooks({ page, WEB, request, account, shot, check }) {
  const { token } = account;
  await page.goto(WEB + '/');
  const create = page.getByRole('link', { name: 'Crear cuaderno' });
  const templates = page.getByRole('dialog', { name: 'Elige una plantilla' });
  await check('Cuadernos · abrir desde Inicio, cancelar y recargar sin crear', async () => {
    await create.click();
    await templates.waitFor();
    await page.waitForURL(WEB + '/documents');
    await page.keyboard.press('Escape');
    await templates.waitFor({ state: 'hidden' });
    await page.reload();
    await page.getByText('Todavía no tienes cuadernos').waitFor();
    assert.equal(await templates.count(), 0);
    assert.deepEqual(await request('/notebooks', token), []);
  });
  const createNote = (title, content) => request('/notebooks', token, 'POST', { title, content });
  await createNote('Astronomía inicial', 'Apunte de astronomía');
  for (let n = 0; n < 11; n++) await createNote('Tema ' + n, 'Contenido ' + n);
  await createNote('Física aplicada', 'Ejercicio de ondas');
  await createNote('Historia medieval', 'Lectura del viernes');
  // SQLite puede asignar el mismo segundo a varios apuntes. Elegir por el orden real de la API.
  const all = await request('/notebooks', token);
  const [first, target] = all;
  const old = all.at(-1);
  assert.ok(all.length > 12);
  await check('Cuadernos · Recientes abre el ID correcto y sobrevive a recarga', async () => {
    await page.goto(WEB + '/');
    await page.locator('a[href="/documents?notebook=' + target.id + '"]').click();
    await checkNotebook(page, target.title, target.content);
    await page.reload();
    await checkNotebook(page, target.title, target.content);
    await shot('cuaderno-recientes');
  });
  await check('Buscador · cambio con borrador, historial y resultados fuera de los 12 primeros', async () => {
    const edited = 'Cambio pendiente de Física';
    await page.getByLabel('Contenido del cuaderno').fill(edited);
    await search(page, old.title);
    await checkNotebook(page, old.title, old.content);
    await page.goBack();
    await checkNotebook(page, target.title, edited);
    await page.goForward();
    await checkNotebook(page, old.title, old.content);
    await page.getByRole('tab', { name: 'Documentos y hojas' }).click();
    await search(page, target.title);
    await checkNotebook(page, target.title, edited);
    assert.equal((await request('/notebooks/' + first.id, token)).content, first.content);
    await page.locator('aside.ws-surface').getByText(first.title, { exact: true }).click();
    await checkNotebook(page, first.title, first.content);
    await page.reload();
    await checkNotebook(page, first.title, first.content);
  });
  await check('Cuadernos · enlace obsoleto sin editor equivocado y compatibilidad con Repaso', async () => {
    await page.goto(WEB + '/documents?notebook=' + randomUUID());
    await page.getByText(/Este cuaderno no está disponible/).waitFor();
    assert.equal(await page.getByLabel('Contenido del cuaderno').count(), 0);
    await page.goto(WEB + '/notebooks?addSource=' + first.id);
    await page.getByRole('heading', { name: 'Añadir una fuente' }).waitFor();
    await checkNotebook(page, first.title, first.content);
  });
  await check('Cuadernos · una plantilla crea un apunte incluso con doble pulsación', async () => {
    const before = await request('/notebooks', token);
    await page.goto(WEB + '/documents?new=notebook');
    const template = templates.getByRole('button', { name: /Cuaderno en blanco/ });
    await template.waitFor();
    await page.route('**/api/v1/notebooks', async route => {
      if (route.request().method() === 'POST') await new Promise(resolve => setTimeout(resolve, 300));
      await route.continue();
    });
    await template.dblclick();
    await templates.waitFor({ state: 'hidden' });
    await checkNotebook(page, 'Cuaderno sin título', '');
    assert.equal((await request('/notebooks', token)).length, before.length + 1);
  });
}

async function feedback({ page, WEB, check, shot }) {
  const width = page.viewportSize().width;
  await page.goto(WEB + '/academics');
  await page.locator('main').waitFor();
  const trigger = page.getByRole('button', { name: width < 768 ? 'Reportar un fallo' : /^Cuenta de / });
  const dialog = page.getByRole('dialog', { name: 'Reportar un fallo' });
  const open = async () => {
    await trigger.click();
    if (width >= 768) await page.getByText('Reportar problema', { exact: true }).click();
    await dialog.waitFor();
  };
  await check('Reportes · foco, teclado y cierre a ' + width + ' px', async () => {
    await open();
    assert.ok(await dialog.getByRole('textbox').evaluate(el => el === document.activeElement));
    for (const key of ['Tab', 'Shift+Tab']) {
      const count = await dialog.locator('button,textarea').count();
      for (let n = 0; n <= count; n++) {
        await page.keyboard.press(key);
        assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)), key);
      }
    }
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.ok(await trigger.evaluate(el => document.activeElement === el));
  });
  await check('Reportes · validación, reintento, confirmación y reapertura a ' + width + ' px', async () => {
    await open();
    const send = dialog.getByRole('button', { name: 'Enviar reporte' });
    const text = dialog.getByRole('textbox');
    await text.fill('Corto');
    await send.click();
    await dialog.getByRole('alert').waitFor();
    const message = 'No se muestran mis tareas de prueba';
    await text.fill(message);
    await page.route('**/api/v1/feedback', route => route.fulfill({
      status: 503, json: { detail: 'Servicio temporalmente no disponible' },
    }), { times: 1 });
    await send.click();
    await dialog.getByRole('alert').waitFor();
    assert.equal(await text.inputValue(), message);
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/v1/feedback') && r.request().method() === 'POST'),
      send.click(),
    ]);
    assert.ok(response.ok(), 'El servidor aislado debe confirmar el reporte');
    assert.equal(response.request().postDataJSON().route, '/academics');
    await dialog.getByRole('status').waitFor();
    await dialog.waitFor({ state: 'hidden' });
    await open();
    assert.equal(await text.inputValue(), '');
    assert.equal(await dialog.getByRole('status').count(), 0);
    await shot('reporte-' + width);
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
  });
}

async function notebookMobile({ page, WEB, check, account, request, shot }) {
  const books = await request('/notebooks', account.token);
  const target = books.at(-1);
  const editor = page.getByLabel('Contenido del cuaderno');
  const inViewport = () => page.waitForFunction(() => {
    const box = document.querySelector('textarea[aria-label="Contenido del cuaderno"]')?.getBoundingClientRect();
    return box && box.top >= 0 && box.top < innerHeight - 130;
  });
  const list = page.locator('aside.ws-surface');
  await check('Móvil · enlace directo y selección en una lista larga muestran el editor', async () => {
    await page.goto(WEB + '/documents?notebook=' + target.id);
    await checkNotebook(page, target.title, target.content);
    await inViewport();
    assert.equal(await editor.evaluate(el => el === document.activeElement), false);
    await shot('cuaderno-movil');
    await list.getByRole('searchbox').fill(books[0].title);
    await list.getByText(books[0].title, { exact: true }).first().tap();
    await checkNotebook(page, books[0].title, books[0].content);
    await inViewport();
    await page.getByRole('button', { name: 'Cambiar color del cuaderno' }).tap();
    const menu = page.getByRole('menu', { name: 'Colores del cuaderno' });
    const bounds = await menu.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= page.viewportSize().width);
    await menu.getByRole('button').last().tap();
    await menu.waitFor({ state: 'hidden' });
  });
  await check('Móvil · fuentes, archivos, teclado y cierre sin modificar el cuaderno', async () => {
    await page.getByRole('button', { name: 'Fuentes y aula' }).tap();
    await page.getByRole('button', { name: 'Añadir fuente', exact: true }).tap();
    const dialog = page.getByRole('dialog', { name: 'Añadir una fuente' });
    await dialog.getByText(/Los PDF de la Biblioteca/).waitFor();
    await dialog.getByRole('button', { name: /^Archivos/ }).tap();
    await dialog.getByRole('textbox', { name: 'Buscar un archivo' }).fill('Sin resultados');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    assert.equal(await editor.inputValue(), books[0].content);
  });
  await check('Móvil · error de creación visible y reintento único desde otra pestaña', async () => {
    await page.getByRole('tab', { name: 'Documentos y hojas' }).tap();
    await page.getByRole('button', { name: 'Nuevo', exact: true }).tap();
    await page.getByRole('button', { name: /Cuaderno \(apunte rápido\)/ }).tap();
    const templates = page.getByRole('dialog', { name: 'Elige una plantilla' });
    const option = templates.getByRole('button', { name: /Método Cornell/ });
    await option.waitFor();
    let failed = false;
    await page.route('**/api/v1/notebooks', route => {
      if (failed || route.request().method() !== 'POST') return route.continue();
      failed = true;
      return route.fulfill({ status: 503, json: { detail: 'No se pudo crear el cuaderno.' } });
    });
    await option.tap();
    await templates.getByRole('alert').waitFor();
    assert.equal((await request('/notebooks', account.token)).length, books.length);
    await option.tap();
    await templates.waitFor({ state: 'hidden' });
    await inViewport();
    assert.equal(await page.getByLabel('Título del cuaderno').inputValue(), 'Apuntes Cornell');
    assert.equal((await request('/notebooks', account.token)).length, books.length + 1);
  });
}

async function courseSearch({ page, WEB, request, check, account }) {
  await check('Buscador · reintentar tras un fallo y abrir la asignatura exacta', async () => {
    const course = await request('/courses', account.token, 'POST', { name: 'Geometría descriptiva' });
    await page.goto(WEB + '/documents');
    await page.getByLabel('Título del cuaderno').waitFor();
    await page.route('**/api/v1/courses', route => route.fulfill({ status: 503, json: {} }), { times: 1 });
    const failure = page.waitForResponse(r => r.url().endsWith('/api/v1/courses') && r.status() === 503);
    await page.keyboard.press('Control+k');
    await failure;
    await page.getByRole('dialog', { name: 'Buscador rápido' }).getByRole('textbox').fill('Historia medieval');
    await page.getByRole('button', { name: 'Historia medieval', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await search(page, course.name);
    const detail = page.getByRole('dialog', { name: course.name });
    await detail.waitFor();
    await page.keyboard.press('Escape');
    await detail.waitFor({ state: 'hidden' });
    await page.reload();
    await page.getByText(course.name, { exact: true }).first().waitFor();
    assert.equal(await detail.count(), 0);
    await search(page, course.name);
    await detail.waitFor();
  });
}

async function installer({ page, WEB, check, shot }) {
  const repo = 'https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases';
  const releases = '**/repos/elalex2000pro-sketch/Atlantium-Releases/releases**';
  await page.goto(WEB + '/localsend');
  const button = page.getByRole('button', { name: 'Descargar app de escritorio' });
  const dialog = page.getByRole('dialog');
  await check('Envío local · versión de Windows simulada, tamaño y enlace compatible', async () => {
    const name = 'Academic-Autopilot-Setup.exe';
    const url = repo + '/download/v1.8.0/' + name;
    await page.route(releases, route => route.fulfill({ json: [{
      tag_name: 'v1.8.0', assets: [{ name, size: 12 * 1024 * 1024, browser_download_url: url }],
    }] }));
    await button.click();
    const download = dialog.getByRole('link', { name: 'Descargar instalador para Windows' });
    await download.waitFor();
    assert.equal(await download.getAttribute('href'), url);
    await dialog.getByText('Versión 1.8.0').waitFor();
    await dialog.getByText(/12\.0 MB/).waitFor();
    await shot('instalador');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  });
  await check('Envío local · GitHub no responde, se conserva una alternativa oficial', async () => {
    await page.route(releases, route => route.abort());
    await button.click();
    const link = dialog.getByRole('link', { name: 'Ver descargas en GitHub' });
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), repo + '/latest');
    assert.equal(await dialog.getByText('Versión 1.8.0').count(), 0);
    await page.keyboard.press('Escape');
  });
  await check('Encuestas · estado vacío sin respuestas pendientes', async () => {
    await page.goto(WEB + '/surveys');
    await page.getByText('No hay encuestas activas ahora mismo').waitFor();
  });
}

async function quickTask({ page, WEB, check, request, account }) {
  await check('Buscador · crear, editar desde la misma página y comprobar persistencia', async () => {
    await page.goto(WEB + '/planner');
    await page.getByRole('link', { name: 'Inicio', exact: true }).first().waitFor();
    await search(page, 'Nueva tarea');
    const dialog = page.getByRole('dialog', { name: 'Nueva tarea' });
    await dialog.waitFor();
    const title = 'Preparar exposición';
    await dialog.getByLabel('Nombre de la tarea').fill(title);
    await dialog.getByRole('button', { name: 'Crear tarea' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const tasks = await request('/tasks', account.token);
    assert.equal(tasks.filter(t => t.title === title).length, 1);
    await search(page, title);
    const edit = page.getByRole('dialog', { name: 'Editar tarea' });
    await edit.waitFor();
    assert.equal(await edit.getByLabel('Nombre de la tarea').inputValue(), title);
    await edit.getByLabel('Nombre de la tarea').fill(title + ' de arte');
    await edit.getByRole('button', { name: 'Guardar cambios' }).click();
    await edit.waitFor({ state: 'hidden' });
    assert.ok((await request('/tasks', account.token)).some(t => t.title === title + ' de arte'));
  });
}

async function verifyPilot(browser, { WEB, request, output, matrix = false }) {
  const dir = path.join(output, 'pilot');
  await fs.mkdir(dir, { recursive: true });
  const report = [];
  const failures = [];
  async function run(account, options, scenario) {
    const page = await newSession(browser, WEB, account, options);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    const shot = name => page.screenshot({ path: path.join(dir, name + '.png'), animations: 'disabled' });
    const check = async (label, action) => {
      const entry = { label, status: 'pendiente', start: new URL(page.url()).pathname };
      report.push(entry);
      try {
        await action();
        assert.deepEqual(errors, [], label);
        entry.status = 'superada';
        entry.end = new URL(page.url()).pathname;
        console.log('PASS ' + label);
      } catch (error) {
        entry.status = 'fallida';
        entry.end = new URL(page.url()).pathname;
        entry.evidence = 'failure-' + report.length + '.png';
        await shot('failure-' + report.length).catch(() => {});
        throw error;
      }
    };
    try {
      await scenario({ page, WEB, request, account, check, shot, dir, options });
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error(scenario.name, error);
      failures.push(error);
    } finally {
      await page.context().close();
      await fs.writeFile(path.join(dir, 'checks.json'), JSON.stringify(report, null, 2));
    }
  }

  const account = await student(request, 'Claudia Prueba');
  await run(account, {}, notebooks);
  await run(account, { width: 320, height: 640 }, notebookMobile);
  await run(account, {}, courseSearch);
  await run(account, {}, quickTask);
  await run(account, {}, feedback);
  await run(account, { width: 390, height: 844 }, feedback);
  await run(account, { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/133.0.0.0 Safari/537.36' }, installer);
  const { calculator, deletion } = require('./pilot-documents.cjs');
  await run(account, {}, calculator);
  await run(account, { width: 320, height: 640, theme: 'dark' }, calculator);
  await run(account, {}, deletion);
  if (matrix) {
    const { verifyLayout } = require('./pilot-layout.cjs');
    await request('/courses', account.token, 'POST', { name: 'Física' });
    for (const theme of ['light', 'dark']) {
      for (const density of ['essential', 'detailed']) {
        await run(account, { theme, density }, verifyLayout);
      }
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Fallos durante la auditoría del piloto');
}

module.exports = { verifyPilot, student, newSession };
