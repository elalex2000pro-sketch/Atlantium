const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => {
    const surfaces = [
      document.documentElement,
      document.querySelector('[data-classes-density], [data-class-detail-density]'),
      document.querySelector('[data-class-tab]'),
    ];
    return Math.max(...surfaces.filter(Boolean).map((el) => el.scrollWidth - el.clientWidth));
  });
  assert.ok(overflow <= 2, `${label}: horizontal overflow ${overflow}px`);
}

async function setTheme(page, theme) {
  await page.evaluate((nextTheme) => {
    localStorage.setItem('academic-autopilot-theme-v18', nextTheme);
    document.documentElement.classList.toggle('dark', nextTheme === 'dark');
    document.documentElement.style.colorScheme = nextTheme;
  }, theme);
  await page.waitForTimeout(140);
}

async function createAuthedContext(browser, {
  token, user, viewport, theme = 'light', density = 'detailed',
  performanceProfile = 'quality', reducedMotion = 'no-preference',
}) {
  const context = await browser.newContext({
    viewport,
    serviceWorkers: 'block',
    colorScheme: theme,
    reducedMotion,
  });
  await context.addInitScript(
    ({ token, user, theme, density, performanceProfile }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      if (!localStorage.getItem('academic-autopilot-theme-v18')) {
        localStorage.setItem('academic-autopilot-theme-v18', theme);
      }
      if (!localStorage.getItem('academic-autopilot-preferences')) {
        localStorage.setItem(
          'academic-autopilot-preferences',
          JSON.stringify({
            density,
            gradients: false,
            interfaceStyle: 'glass',
            performanceProfile,
            animationLevel: 'standard',
          }),
        );
      }
    },
    { token, user, theme, density, performanceProfile },
  );
  return context;
}

async function verifyClassesRedesign(browser, { WEB, API, request, output } = {}) {
  const apiBase = API || process.env.SMOKE_API || 'http://127.0.0.1:8000';
  const suffix = Date.now();

  const ownerAuth = await request('/auth/register', null, 'POST', {
    email: `aulas-owner-${suffix}@example.com`,
    password: 'AulasRedesign123',
    full_name: 'Propietario Aulas',
  });
  const owner = { token: ownerAuth.access_token, user: await request('/auth/me', ownerAuth.access_token) };

  const memberAuth = await request('/auth/register', null, 'POST', {
    email: `aulas-member-${suffix}@example.com`,
    password: 'AulasRedesign123',
    full_name: 'Miembro Aulas',
  });
  const member = { token: memberAuth.access_token, user: await request('/auth/me', memberAuth.access_token) };

  // Seed two additional classes via API so the grid has multiple cards of varying description lengths.
  await request('/classes', owner.token, 'POST', {
    name: 'Física y Química',
    description: 'Prácticas de laboratorio, ejercicios de formulación y proyectos compartidos de la materia.',
  });
  await request('/classes', owner.token, 'POST', {
    name: 'Matemáticas',
  });

  const shotDir = output ? path.join(output, 'aulas-3-8a') : null;
  if (shotDir) await fs.mkdir(shotDir, { recursive: true });

  // 1. Desktop 1920x1080: creation, uniform cards, join by code, permissions, all 5 tabs, density/collapsible persistence, screenshots.
  const ownerCtx = await createAuthedContext(browser, {
    token: owner.token,
    user: owner.user,
    viewport: { width: 1920, height: 1080 },
  });
  const memberCtx = await createAuthedContext(browser, {
    token: member.token,
    user: member.user,
    viewport: { width: 1920, height: 1080 },
  });

  const errors = [];
  let createdClassId = '';
  let createdClassCode = '';

  try {
    const ownerPage = await ownerCtx.newPage();
    ownerPage.on('pageerror', (err) => errors.push(`owner: ${err.message}`));

    await ownerPage.goto(`${WEB}/classes`, { waitUntil: 'domcontentloaded' });
    await ownerPage.getByRole('heading', { name: 'Aulas', exact: true }).waitFor({ timeout: 30000 });
    await ownerPage.locator('[data-class-card]').first().waitFor({ timeout: 30000 });
    await assertNoHorizontalOverflow(ownerPage, 'classes-1920');

    // Verify uniform card height across cards with and without descriptions.
    const detailedHeights = await ownerPage.locator('[data-class-card]').evaluateAll((els) =>
      els.map((el) => Math.round(el.getBoundingClientRect().height)),
    );
    assert.ok(detailedHeights.length >= 2, 'Expected at least 2 class cards');
    assert.ok(
      Math.max(...detailedHeights) - Math.min(...detailedHeights) <= 2,
      `Card heights not uniform in detailed density: ${detailedHeights.join(', ')}`,
    );

    // Verify collapsible create form preserves draft when collapsed and reopened.
    await ownerPage.getByRole('button', { name: 'Crear aula' }).first().click();
    await ownerPage.getByLabel('Nombre', { exact: true }).fill('Historia Contemporánea');
    await ownerPage.getByLabel('Descripción (opcional)', { exact: true }).fill('Apuntes, fechas y trabajos en grupo.');
    await ownerPage.getByRole('button', { name: 'Cerrar formulario de creación' }).click();
    await ownerPage.getByRole('button', { name: 'Crear aula' }).first().click();
    assert.equal(await ownerPage.getByLabel('Nombre', { exact: true }).inputValue(), 'Historia Contemporánea');
    assert.equal(await ownerPage.getByLabel('Descripción (opcional)', { exact: true }).inputValue(), 'Apuntes, fechas y trabajos en grupo.');

    // Search + list/grid toggle on /classes.
    await ownerPage.getByLabel('Buscar aulas').fill('Física');
    assert.equal(await ownerPage.locator('[data-class-card]').count(), 1);
    await ownerPage.getByLabel('Buscar aulas').fill('Sin coincidencias E2E');
    await ownerPage.getByRole('status').filter({ hasText: 'No hay aulas que coincidan' }).waitFor();
    assert.equal(await ownerPage.locator('[data-class-card]').count(), 0);
    await ownerPage.getByRole('button', { name: 'Limpiar búsqueda' }).click();
    await ownerPage.getByRole('button', { name: 'Lista', exact: true }).click();
    await ownerPage.locator('[data-classes-list]').waitFor();
    await ownerPage.getByRole('button', { name: 'Cuadrícula', exact: true }).click();
    await ownerPage.locator('[data-classes-grid]').waitFor();

    // Capture /classes screenshots at 1920x1080 light & dark.
    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'classes-list-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'classes-list-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }

    // Submit creation of new class and navigate into it.
    await Promise.all([
      ownerPage.waitForURL(/\/classes\/[^/]+$/, { timeout: 30000 }),
      ownerPage.locator('section[aria-label="Crear aula"]').getByRole('button', { name: 'Crear aula', exact: true }).click(),
    ]);
    createdClassId = new URL(ownerPage.url()).pathname.split('/').pop();
    assert.ok(createdClassId, 'Created class ID should exist');

    await ownerPage.getByRole('heading', { name: 'Historia Contemporánea' }).waitFor({ timeout: 30000 });
    const classInfo = await request(`/classes/${createdClassId}`, owner.token);
    createdClassCode = classInfo.code;

    const classPath = `/classes/${createdClassId}`;
    const historical = await request(classPath + '/messages', owner.token, 'POST', {
      content: 'Publicación de archivo sobre energía',
      kind: 'announcement',
    });
    const historicalReply = await request(classPath + '/messages', owner.token, 'POST', {
      content: 'Cronología histórica en una respuesta',
      parent_id: historical.id,
    });
    // SQLite genera las fechas de los mensajes con precisión de un segundo.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    for (let i = 0; i < 100; i++) {
      await request(classPath + '/messages', owner.token, 'POST', {
        content: i < 20 ? `Cronología reciente ${i}` : `Publicación reciente ${i}`,
      });
    }

    // Share a notebook from owner into the class so Notebooks tab has real content.
    const sharedNb = await request('/notebooks', owner.token, 'POST', {
      title: 'Tema 1 · Revolución Industrial',
      content: 'Causas económicas y tecnológicas del siglo XVIII.',
    });
    await request(`/notebooks/${sharedNb.id}/share`, owner.token, 'PUT', {
      class_id: createdClassId,
      permission: 'edit',
    });

    // Member joins via UI code input in /classes.
    const memberPage = await memberCtx.newPage();
    memberPage.on('pageerror', (err) => errors.push(`member: ${err.message}`));
    await memberPage.goto(`${WEB}/classes`, { waitUntil: 'domcontentloaded' });
    await memberPage.getByRole('button', { name: 'Unirse con código' }).first().click();
    await memberPage.getByLabel('Código del aula').waitFor({ timeout: 30000 });
    await memberPage.getByLabel('Código del aula').fill(createdClassCode);
    await memberPage.getByRole('button', { name: 'Cerrar formulario de incorporación' }).click();
    await memberPage.getByRole('button', { name: 'Unirse con código' }).first().click();
    assert.equal(await memberPage.getByLabel('Código del aula').inputValue(), createdClassCode);
    await Promise.all([
      memberPage.waitForURL(new RegExp(`/classes/${createdClassId}$`), { timeout: 30000 }),
      memberPage.getByRole('button', { name: 'Unirme al aula', exact: true }).click(),
    ]);
    await memberPage.getByRole('heading', { name: 'Historia Contemporánea' }).waitFor({ timeout: 30000 });

    // Verify differentiated permissions: owner sees Opciones del aula; member does not.
    await ownerPage.reload({ waitUntil: 'domcontentloaded' });
    await ownerPage.getByText('Opciones del aula').waitFor({ timeout: 30000 });
    assert.equal(await memberPage.getByText('Opciones del aula').count(), 0);
    await ownerPage.getByRole('button', { name: 'Comparte un aviso con el aula…' }).click();
    assert.equal(await ownerPage.getByLabel('Publicar como anuncio fijado').count(), 1);
    await memberPage.getByRole('button', { name: 'Comparte un aviso con el aula…' }).click();
    assert.equal(await memberPage.getByLabel('Publicar como anuncio fijado').count(), 0);

    // Verify horizontal labeled navigation exists and does not overlap news content.
    const sideNav = ownerPage.getByRole('navigation', { name: 'Navegación del aula' });
    await sideNav.waitFor({ timeout: 10000 });
    const navBox = await sideNav.boundingBox();
    const panelBox = await ownerPage.locator('[data-class-tab="news"]').boundingBox();
    assert.ok(navBox && panelBox && navBox.y + navBox.height <= panelBox.y + 4, 'Horizontal nav must sit above tab content');

    // News tab: member posts, owner pins, member replies, collapsible upcoming panel preserves draft.
    await memberPage.getByRole('textbox').first().fill('Recordatorio de fuentes primarias.');
    await memberPage.getByRole('button', { name: 'Publicar', exact: true }).click();
    await ownerPage.getByText('Recordatorio de fuentes primarias.', { exact: true }).waitFor({ timeout: 20000 });

    const memberPost = ownerPage.locator('article').filter({ hasText: 'Recordatorio de fuentes primarias.' });
    await memberPost.getByRole('button', { name: 'Fijar', exact: true }).click();
    await memberPage.locator('article[data-pinned="true"]').waitFor({ timeout: 20000 });
    const pinnedPost = memberPage.locator('article[data-pinned="true"]');
    await pinnedPost.waitFor();
    assert.equal(await memberPage.getByRole('button', { name: 'Desfijar', exact: true }).count(), 0);
    await memberPost.getByRole('textbox', { name: /Responder a/ }).fill('Subiré la guía de lectura esta tarde.');
    await memberPost.getByRole('button', { name: 'Responder', exact: true }).click();
    await pinnedPost.getByText('Subiré la guía de lectura esta tarde.', { exact: true }).waitFor();

    // Collapsible upcoming deliveries preserves composer draft.
    await ownerPage.getByLabel('Compartir con el aula').fill('Borrador persistente');
    await ownerPage.getByRole('button', { name: 'Ocultar próximas entregas' }).click();
    await ownerPage.getByRole('button', { name: 'Próximas entregas', exact: true }).click();
    assert.equal(await ownerPage.getByLabel('Compartir con el aula').inputValue(), 'Borrador persistente');

    await memberPost.getByRole('textbox', { name: /Responder a/ }).fill('Borrador de respuesta');
    const newsSearch = ownerPage.getByRole('searchbox', { name: 'Buscar en Novedades' });
    assert.equal(await ownerPage.locator(`[data-post-id="${historical.id}"]`).count(), 0);
    await newsSearch.fill('CRONOLOGIA');
    const loadMore = ownerPage.getByRole('button', { name: 'Cargar más resultados' });
    await loadMore.click();
    await ownerPage.getByRole('status').filter({ hasText: '21 resultados' }).waitFor();
    await ownerPage.getByRole('button', { name: /Cronología histórica en una respuesta/ }).click();
    const archivedPost = ownerPage.locator(`[data-post-id="${historical.id}"]`);
    await archivedPost.getByText('Publicación de archivo sobre energía', { exact: true }).waitFor();
    assert.equal(await archivedPost.getAttribute('data-pinned'), 'true');
    assert.equal(await archivedPost.locator(':focus').getAttribute('id'), `class-message-${historicalReply.id}`);
    await ownerPage.getByRole('button', { name: 'Volver a Novedades' }).click();
    assert.equal(await ownerPage.getByLabel('Compartir con el aula').inputValue(), 'Borrador persistente');
    assert.equal(await memberPost.getByRole('textbox', { name: /Responder a/ }).inputValue(), 'Borrador de respuesta');

    const searchPath = (url) => url.pathname === `/api/v1${classPath}/messages/search`;
    const queries = [];
    let releaseSlow;
    const slowGate = new Promise((resolve) => { releaseSlow = resolve; });
    await ownerPage.route(searchPath, async (route) => {
      const q = new URL(route.request().url()).searchParams.get('q');
      queries.push(q);
      if (q !== 'cronologia') return route.continue();
      const response = await route.fetch();
      await slowGate;
      await route.fulfill({ response }).catch(() => undefined);
    });
    try {
      const slowStarted = ownerPage.waitForRequest((req) => {
        const url = new URL(req.url());
        return searchPath(url) && url.searchParams.get('q') === 'cronologia';
      });
      await newsSearch.fill('cronología');
      await slowStarted;
      await newsSearch.fill('sin coincidencia');
      const empty = ownerPage.getByRole('status').filter({ hasText: 'No se encontraron publicaciones' });
      await empty.waitFor();
      releaseSlow();
      await newsSearch.fill(' SIN COINCIDÉNCIA ');
      await empty.waitFor();
      assert.deepEqual(queries, ['cronologia', 'sin coincidencia']);
      assert.equal(await ownerPage.getByRole('button', { name: /Cronología reciente/ }).count(), 0);
      await ownerPage.getByRole('button', { name: 'Limpiar búsqueda' }).click();
      assert.equal(await ownerPage.getByLabel('Compartir con el aula').inputValue(), 'Borrador persistente');
    } finally {
      releaseSlow();
      await ownerPage.unroute(searchPath);
    }

    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-news-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-news-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }

    // Classwork tab: create task, update personal state, toggle Board/List.
    await ownerPage.getByRole('tab', { name: 'Tareas', exact: true }).click();
    await ownerPage.locator('[data-class-tab="work"]').waitFor();
    await ownerPage.getByRole('button', { name: '+ Nueva tarea', exact: true }).click();
    await ownerPage.getByLabel('Título de la tarea', { exact: true }).fill('Ensayo sobre la máquina de vapor');
    await ownerPage.getByLabel('Descripción', { exact: true }).fill('Extensión orientativa de dos páginas.');
    await ownerPage.getByRole('button', { name: 'Guardar tarea', exact: true }).click();
    await ownerPage.locator('summary').filter({ hasText: 'Ensayo sobre la máquina de vapor' }).waitFor({ timeout: 20000 });
    await ownerPage.locator('summary').filter({ hasText: 'Ensayo sobre la máquina de vapor' }).click();
    await ownerPage.getByLabel('Mi estado', { exact: true }).selectOption('in_progress');
    const workSearch = ownerPage.getByRole('searchbox', { name: 'Buscar tareas' });
    await ownerPage.getByLabel('Nota personal', { exact: true }).fill('Trabajo sin guardar');
    await workSearch.fill('MAQUINA');
    await ownerPage.getByRole('status').filter({ hasText: /^1 resultado$/ }).waitFor();
    await workSearch.fill('EXTENSION ORIENTATIVA');
    await ownerPage.getByRole('status').filter({ hasText: /^1 resultado$/ }).waitFor();
    await workSearch.fill('Tarea inexistente');
    await ownerPage.getByRole('status').filter({ hasText: 'No se encontraron tareas' }).waitFor();
    await ownerPage.getByLabel('Nota personal', { exact: true }).waitFor({ state: 'hidden' });
    await ownerPage.getByRole('button', { name: 'Limpiar búsqueda' }).click();
    assert.equal(await ownerPage.getByLabel('Nota personal', { exact: true }).inputValue(), 'Trabajo sin guardar');
    assert.equal(await ownerPage.getByLabel('Mi estado', { exact: true }).inputValue(), 'in_progress');
    await ownerPage.getByRole('button', { name: 'Guardar mi trabajo', exact: true }).click();
    await ownerPage.getByText('En progreso', { exact: true }).first().waitFor({ timeout: 15000 });

    await ownerPage.getByRole('button', { name: 'Tablero', exact: true }).click();
    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-work-board-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-work-board-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }
    await ownerPage.getByRole('button', { name: 'Lista', exact: true }).click();

    // Calendar tab: create exam event, verify collapsible agenda preserves draft.
    await ownerPage.getByRole('tab', { name: 'Calendario', exact: true }).click();
    await ownerPage.locator('[data-class-tab="calendar"]').waitFor();
    await ownerPage.getByRole('button', { name: 'Añadir evento' }).click();
    await ownerPage.getByLabel('Título', { exact: true }).fill('Parcial de Historia');
    await ownerPage.getByRole('button', { name: 'Ocultar agenda lateral' }).click();
    await ownerPage.getByRole('button', { name: 'Mostrar agenda' }).click();
    assert.equal(await ownerPage.getByLabel('Título', { exact: true }).inputValue(), 'Parcial de Historia');
    await ownerPage.getByLabel('Es un examen (se resalta para toda la clase)').check();
    await ownerPage.getByRole('button', { name: 'Crear evento', exact: true }).click();
    await ownerPage.getByText('Parcial de Historia', { exact: true }).first().waitFor({ timeout: 20000 });

    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-calendar-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-calendar-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }

    // Materials tab (Notebooks + Files): open & edit notebook, upload file, check member cannot delete owner's file.
    await ownerPage.getByRole('tab', { name: 'Materiales', exact: true }).click();
    await ownerPage.locator('[data-class-tab="notebooks"]').waitFor();
    await ownerPage.getByText('Tema 1 · Revolución Industrial', { exact: true }).waitFor({ timeout: 20000 });

    const materialSearch = ownerPage.getByRole('searchbox', { name: 'Buscar materiales' });
    const uploadChunk = (url) => /\/files\/uploads\/[^/]+\/chunk$/.test(url.pathname);
    let releaseUpload;
    const uploadGate = new Promise((resolve) => { releaseUpload = resolve; });
    await ownerPage.route(uploadChunk, async (route) => {
      await uploadGate;
      await route.continue();
    });
    try {
      await ownerPage.locator('input[type="file"]').setInputFiles({
        name: 'guia-historia.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('Guía de estudio compartida en el aula.'),
      });
      await ownerPage.getByText(/Subiendo…/).waitFor();
      await materialSearch.fill('REVOLUCION');
      await ownerPage.getByRole('status').filter({ hasText: /^1 resultado$/ }).waitFor();
      await ownerPage.getByRole('button', { name: 'Cuadernos', exact: true }).click();
    } finally {
      releaseUpload();
    }
    await ownerPage.getByRole('button', { name: 'Archivos', exact: true }).click();
    await ownerPage.getByRole('status').filter({ hasText: 'No se encontraron materiales' }).waitFor();
    await materialSearch.fill('GUIA-HISTORIA');

    await ownerPage.getByText('guia-historia.txt', { exact: true }).waitFor({ timeout: 20000 });
    assert.equal(await ownerPage.getByRole('button', { name: 'Borrar guia-historia.txt' }).count(), 1);
    await ownerPage.unroute(uploadChunk);
    await ownerPage.getByRole('button', { name: 'Limpiar búsqueda' }).click();

    // Filter tabs in Materials without losing uploaded file.
    await ownerPage.getByRole('button', { name: 'Cuadernos', exact: true }).click();
    await ownerPage.getByRole('button', { name: 'Archivos', exact: true }).click();
    await ownerPage.getByText('guia-historia.txt', { exact: true }).waitFor();
    await ownerPage.getByRole('button', { name: 'Todos', exact: true }).click();

    // Open a filtered notebook and save an edit without resetting the search.
    await materialSearch.fill('REVOLUCION');
    await ownerPage.getByRole('button', { name: 'Abrir', exact: true }).first().click();
    const nbDialog = ownerPage.getByRole('dialog', { name: 'Tema 1 · Revolución Industrial' });
    await nbDialog.waitFor();
    await nbDialog.locator('textarea').first().fill('Causas económicas, demográficas y tecnológicas.');
    await nbDialog.getByRole('button', { name: 'Historial del cuaderno' }).click();
    const history = ownerPage.getByRole('dialog', { name: 'Historial del cuaderno' });
    await history.getByText('Todavía no hay mensajes guardados.').waitFor();
    assert.equal(await history.locator('form, textarea').count(), 0);
    await history.getByRole('button', { name: 'Cerrar historial' }).click();
    assert.equal(await nbDialog.locator('textarea').first().inputValue(), 'Causas económicas, demográficas y tecnológicas.');
    await nbDialog.getByRole('button', { name: 'Guardar cambios', exact: true }).click();
    await nbDialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await nbDialog.waitFor({ state: 'hidden', timeout: 10000 });
    assert.equal(await materialSearch.inputValue(), 'REVOLUCION');
    await ownerPage.getByRole('button', { name: 'Limpiar búsqueda' }).click();

    // Member sees file and can download, but cannot delete owner's file.
    await memberPage.reload({ waitUntil: 'domcontentloaded' });
    const uploaded = (await request(classPath + '/files', owner.token)).find((file) => file.filename === 'guia-historia.txt');
    const topic = await request(classPath + '/topics', owner.token, 'POST', { title: 'Revolución tecnológica', order: 0 });
    await request(classPath + '/assignments', owner.token, 'POST', {
      title: 'Analizar una fuente',
      topic_id: topic.id,
      attachment_ids: [uploaded.id],
    });
    await memberPage.getByRole('tab', { name: 'Tareas', exact: true }).click();
    const memberSearch = memberPage.getByRole('searchbox', { name: 'Buscar tareas' });
    await memberSearch.fill('REVOLUCION TECNOLOGICA');
    await memberPage.getByRole('status').filter({ hasText: /^1 resultado$/ }).waitFor();
    await memberPage.getByRole('button', { name: 'Tablero', exact: true }).click();
    await memberSearch.fill('GUIA-HISTORIA');
    await memberPage.getByRole('status').filter({ hasText: /^1 resultado$/ }).waitFor();
    await memberPage.getByText('Analizar una fuente', { exact: true }).waitFor();
    await memberPage.getByRole('tab', { name: 'Materiales', exact: true }).click();
    await memberPage.getByText('guia-historia.txt', { exact: true }).waitFor({ timeout: 20000 });
    await memberPage.getByRole('searchbox', { name: 'Buscar materiales' }).fill('GUIA');
    const [download] = await Promise.all([
      memberPage.waitForEvent('download'),
      memberPage.getByRole('button', { name: 'Descargar guia-historia.txt' }).click(),
    ]);
    assert.equal(await fs.readFile(await download.path(), 'utf8'), 'Guía de estudio compartida en el aula.');
    assert.equal(await memberPage.getByRole('button', { name: 'Borrar guia-historia.txt' }).count(), 0);

    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-materials-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-materials-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }

    // People tab: verify owner and member roles.
    await ownerPage.getByRole('tab', { name: 'Miembros', exact: true }).click();
    await ownerPage.locator('[data-class-tab="people"]').waitFor();
    await ownerPage.getByText('Propietario · Control total', { exact: true }).waitFor();
    await ownerPage.getByText('Alumno', { exact: true }).waitFor();
    const grant = ownerPage.getByRole('button', { name: /Eliminar documentos · Miembro Aulas/ });
    await grant.click();
    await ownerPage.locator('button[aria-pressed="true"]').filter({ hasText: 'Eliminar documentos' }).waitFor();
    await memberPage.getByRole('button', { name: 'Borrar guia-historia.txt' }).waitFor();
    await grant.click();
    await memberPage.getByRole('button', { name: 'Borrar guia-historia.txt' }).waitFor({ state: 'hidden' });
    await memberPage.getByRole('tab', { name: 'Miembros', exact: true }).click();
    await memberPage.getByText('Sin permisos adicionales').waitFor();
    assert.equal(await memberPage.getByRole('button', { name: 'Expulsar' }).count(), 0);

    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-people-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-people-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }

    await assertNoHorizontalOverflow(ownerPage, 'class-people-detailed-1920');

    // #201: la expulsión revoca el acceso en la otra pestaña y renueva la invitación.
    const expel = ownerPage.getByRole('button', { name: 'Expulsar', exact: true });
    ownerPage.once('dialog', dialog => dialog.dismiss());
    await expel.click();
    assert.equal((await request(classPath, owner.token)).code, createdClassCode);
    ownerPage.once('dialog', dialog => dialog.accept());
    await Promise.all([
      memberPage.waitForURL(WEB + '/classes'),
      expel.click(),
    ]);
    await expel.waitFor({ state: 'hidden' });
    const refreshed = await request(classPath, owner.token);
    assert.notEqual(refreshed.code, createdClassCode);
    assert.ok(!refreshed.members.some(m => m.user_id === member.user.id));
    const denied = await fetch(apiBase + '/api/v1' + classPath, {
      headers: { Authorization: 'Bearer ' + member.token },
    });
    assert.equal(denied.status, 403);
    await memberPage.getByRole('button', { name: 'Unirse con código' }).first().click();
    const code = memberPage.getByLabel('Código del aula');
    const join = memberPage.getByRole('button', { name: 'Unirme al aula', exact: true });
    await code.fill(createdClassCode);
    await join.click();
    await memberPage.getByRole('alert').filter({ hasText: /c[oó]digo de clase no v[aá]lido/i }).waitFor();
    await code.fill(refreshed.code);
    await Promise.all([memberPage.waitForURL(WEB + classPath), join.click()]);
    await memberPage.getByRole('tab', { name: 'Miembros', exact: true }).click();
    await memberPage.getByText('Sin permisos adicionales').waitFor();
    await expel.waitFor();
    assert.equal((await request(classPath, member.token)).my_role, 'member');
    console.log('PASS #201: cancelación, expulsión en vivo, código anterior rechazado y reingreso sin privilegios');
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }

  const outsiderAuth = await request('/auth/register', null, 'POST', {
    email: `aulas-outsider-${suffix}@example.com`,
    password: 'AulasRedesign123',
    full_name: 'Visitante Aulas',
  });
  const outsiderCtx = await createAuthedContext(browser, {
    token: outsiderAuth.access_token,
    user: await request('/auth/me', outsiderAuth.access_token),
    viewport: { width: 1366, height: 768 },
  });
  try {
    const page = await outsiderCtx.newPage();
    await page.route((url) => url.pathname === '/api/v1/classes', async (route) => {
      await page.getByText('Cargando aulas…', { exact: true }).waitFor({ state: 'attached' });
      await route.fulfill({ status: 503, json: { detail: 'Servicio temporalmente no disponible' } });
    });
    await page.goto(`${WEB}/classes`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('alert').filter({ hasText: 'No se pudieron cargar tus aulas' }).waitFor();
    assert.equal(await page.getByText('Aún no perteneces a ninguna aula').count(), 0);
    await page.unrouteAll();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByText('Aún no perteneces a ninguna aula', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-class-card]').count(), 0);
    await page.goto(`${WEB}/classes/${createdClassId}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('alert').filter({ hasText: 'No eres miembro de esta clase' }).waitFor();
    assert.equal(await page.getByRole('tablist', { name: 'Secciones de la clase' }).count(), 0);
  } finally {
    await outsiderCtx.close();
  }

  const tabs = [
    ['Novedades', 'news'],
    ['Tareas', 'work'],
    ['Miembros', 'people'],
    ['Calendario', 'calendar'],
    ['Materiales', 'notebooks'],
  ];
  const viewports = [
    { width: 1920, height: 1080 },
    { width: 2560, height: 1440 },
    { width: 1366, height: 768 },
    { width: 390, height: 844 },
  ];
  const variants = [
    { theme: 'light', density: 'detailed', performanceProfile: 'quality', reducedMotion: 'no-preference' },
    { theme: 'dark', density: 'essential', performanceProfile: 'efficiency', reducedMotion: 'reduce' },
  ];

  for (const viewport of viewports) {
    for (const variant of variants) {
      const { theme, density, performanceProfile, reducedMotion } = variant;
      const label = `${viewport.width}-${theme}-${density}`;
      const context = await createAuthedContext(browser, { ...owner, viewport, density, performanceProfile, reducedMotion });
      try {
        const page = await context.newPage();
        page.on('pageerror', (err) => errors.push(`${label}: ${err.message}`));
        await page.goto(`${WEB}/classes`, { waitUntil: 'domcontentloaded' });
        await page.locator(`[data-classes-density="${density}"] [data-class-card]`).first().waitFor();
        await page.locator('[data-boot-splash]').waitFor({ state: 'detached' });
        await assertNoHorizontalOverflow(page, `classes-grid-${label}`);
        if (shotDir) await page.screenshot({ path: path.join(shotDir, `classes-grid-${label}.png`) });
        await page.getByRole('button', { name: 'Lista', exact: true }).click();
        await page.locator('[data-classes-list]').waitFor();
        await assertNoHorizontalOverflow(page, `classes-list-${label}`);
        if (shotDir && viewport.width === 1366) {
          await page.screenshot({ path: path.join(shotDir, `classes-list-${label}.png`) });
        }
        if (viewport.width === 390) {
          const createToggle = page.getByRole('button', { name: 'Crear aula' }).first();
          await createToggle.click();
          const nameInput = page.getByLabel('Nombre', { exact: true });
          await nameInput.fill('Borrador móvil');
          await createToggle.click();
          await nameInput.waitFor({ state: 'hidden' });
          await createToggle.click();
          assert.equal(await nameInput.inputValue(), 'Borrador móvil');
          await assertNoHorizontalOverflow(page, `class-create-${label}`);
          await createToggle.click();
        }

        await page.getByRole('link', { name: /Historia Contemporánea/ }).click();
        await page.locator(`[data-class-detail-density="${density}"] [data-class-tab="news"]`).waitFor();
        if (viewport.width === 390) {
          const search = page.getByRole('searchbox', { name: 'Buscar en Novedades' });
          await search.fill('MIEMBRO AULAS');
          await page.getByRole('button', { name: /Recordatorio de fuentes primarias/ }).waitFor();
          await assertNoHorizontalOverflow(page, `class-news-search-${label}`);
          await page.getByRole('button', { name: 'Limpiar búsqueda' }).click();
        }
        if (performanceProfile === 'efficiency') {
          await page.getByRole('button', { name: 'Comparte un aviso con el aula…' }).click();
          const composer = page.getByRole('textbox', { name: 'Compartir con el aula' }).locator('..');
          assert.equal(await composer.evaluate((el) => getComputedStyle(el).backdropFilter), 'none');
        }

        for (const [name, id] of tabs) {
          await page.getByRole('tab', { name, exact: true }).click();
          const panel = page.locator(`[data-class-tab="${id}"]`);
          await panel.waitFor();
          await assertNoHorizontalOverflow(page, `class-${id}-${label}`);
          if (viewport.width === 390 && (id === 'work' || id === 'notebooks')) {
            const search = panel.getByRole('searchbox');
            await search.fill(id === 'work' ? 'MAQUINA' : 'REVOLUCION');
            await panel.getByRole('status').filter({ hasText: /^1 resultado$/ }).waitFor();
            await assertNoHorizontalOverflow(page, `class-${id}-search-${label}`);
            await panel.getByRole('button', { name: 'Limpiar búsqueda' }).click();
          }
          if (shotDir && (id === 'news' || (id === 'calendar' && viewport.width === 390))) {
            await page.screenshot({
              path: path.join(shotDir, `class-${id}-${label}.png`),
              animations: 'disabled',
            });
          }
        }
      } finally {
        await context.close();
      }
    }
  }

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join('\n')}`);
}

module.exports = { verifyClassesRedesign };
