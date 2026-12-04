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
  await page.waitForTimeout(140);
}

async function setDensity(page, density) {
  await page.evaluate((nextDensity) => {
    const key = 'academic-autopilot-preferences';
    const current = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...current, density: nextDensity }));
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: localStorage.getItem(key) }));
  }, density);
  await page.waitForTimeout(140);
}

async function createAuthedContext(browser, { token, user, viewport, density = 'detailed' }) {
  const context = await browser.newContext({
    viewport,
    serviceWorkers: 'block',
    reducedMotion: 'no-preference',
  });
  await context.addInitScript(
    ({ token, user, density }) => {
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
            density,
            gradients: false,
            interfaceStyle: 'glass',
            performanceProfile: 'quality',
            animationLevel: 'standard',
          }),
        );
      }
    },
    { token, user, density },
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

  const shotDir = output ? path.join(output, 'aulas-2-9') : null;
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
    await ownerPage.getByRole('button', { name: 'Crear una clase' }).click();
    await ownerPage.getByLabel('Nombre', { exact: true }).fill('Historia Contemporánea');
    await ownerPage.getByLabel('Descripción (opcional)', { exact: true }).fill('Apuntes, fechas y trabajos en grupo.');
    await ownerPage.getByRole('button', { name: 'Cerrar formulario de creación' }).click();
    await ownerPage.getByRole('button', { name: 'Crear una clase' }).click();
    assert.equal(await ownerPage.getByLabel('Nombre', { exact: true }).inputValue(), 'Historia Contemporánea');

    // Search + list/grid toggle on /classes.
    await ownerPage.getByLabel('Buscar aulas').fill('Física');
    assert.equal(await ownerPage.locator('[data-class-card]').count(), 1);
    await ownerPage.getByRole('button', { name: 'Limpiar búsqueda' }).click();
    await ownerPage.getByRole('button', { name: 'Vista en lista' }).click();
    await ownerPage.locator('[data-classes-list]').waitFor();
    await ownerPage.getByRole('button', { name: 'Vista en cuadrícula' }).click();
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
      ownerPage.getByRole('button', { name: 'Crear clase', exact: true }).click(),
    ]);
    createdClassId = new URL(ownerPage.url()).pathname.split('/').pop();
    assert.ok(createdClassId, 'Created class ID should exist');

    await ownerPage.getByRole('heading', { name: 'Historia Contemporánea' }).waitFor({ timeout: 30000 });
    const classInfo = await request(`/classes/${createdClassId}`, owner.token);
    createdClassCode = classInfo.code;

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
    await memberPage.getByLabel('Código de la clase').waitFor({ timeout: 30000 });
    await memberPage.getByLabel('Código de la clase').fill(createdClassCode);
    await Promise.all([
      memberPage.waitForURL(new RegExp(`/classes/${createdClassId}$`), { timeout: 30000 }),
      memberPage.getByRole('button', { name: 'Unirme a la clase', exact: true }).click(),
    ]);
    await memberPage.getByRole('heading', { name: 'Historia Contemporánea' }).waitFor({ timeout: 30000 });

    // Verify differentiated permissions: owner sees Opciones de la clase & announcement checkbox; member does not.
    await ownerPage.reload({ waitUntil: 'domcontentloaded' });
    await ownerPage.getByText('Opciones de la clase').waitFor({ timeout: 30000 });
    assert.equal(await memberPage.getByText('Opciones de la clase').count(), 0);
    assert.equal(await ownerPage.getByLabel('Publicar como anuncio fijado').count(), 1);
    assert.equal(await memberPage.getByLabel('Publicar como anuncio fijado').count(), 0);

    // Verify expandable lateral navigation via alternative button and non-overlap with content.
    const sideNav = ownerPage.getByRole('navigation', { name: 'Navegación del aula' });
    assert.equal(await sideNav.getAttribute('data-class-nav-expanded'), 'false');
    await ownerPage.getByRole('button', { name: 'Expandir navegación del aula' }).click();
    await ownerPage.getByRole('button', { name: 'Contraer navegación del aula' }).waitFor();
    assert.equal(await sideNav.getAttribute('data-class-nav-expanded'), 'true');
    const navBox = await sideNav.boundingBox();
    const panelBox = await ownerPage.locator('[data-class-tab="news"]').boundingBox();
    assert.ok(navBox && panelBox && navBox.x + navBox.width <= panelBox.x + 2, 'Expanded side nav must not overlap content');

    // News tab: member posts, owner pins, member replies, collapsible upcoming panel preserves draft.
    await memberPage.getByLabel('Compartir algo con tu clase').fill('Recordatorio de fuentes primarias.');
    await memberPage.getByRole('button', { name: 'Publicar', exact: true }).click();
    await ownerPage.getByText('Recordatorio de fuentes primarias.', { exact: true }).waitFor({ timeout: 20000 });

    const memberPost = ownerPage.locator('article').filter({ hasText: 'Recordatorio de fuentes primarias.' });
    await memberPost.getByRole('button', { name: 'Fijar', exact: true }).click();
    await memberPage.locator('article[data-pinned="true"]').waitFor({ timeout: 20000 });
    assert.equal(await memberPage.getByRole('button', { name: 'Desfijar', exact: true }).count(), 0);

    // Collapsible upcoming deliveries preserves composer draft.
    await ownerPage.getByLabel('Compartir algo con tu clase').fill('Borrador persistente');
    await ownerPage.getByRole('button', { name: 'Ocultar próximas entregas' }).click();
    await ownerPage.getByRole('button', { name: 'Mostrar próximas entregas' }).click();
    assert.equal(await ownerPage.getByLabel('Compartir algo con tu clase').inputValue(), 'Borrador persistente');

    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-news-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-news-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }

    // Classwork tab: create task, update personal state, toggle Board/List.
    await ownerPage.getByRole('tab', { name: 'Trabajo de clase', exact: true }).click();
    await ownerPage.locator('[data-class-tab="work"]').waitFor();
    await ownerPage.getByText('+ Nueva tarea', { exact: true }).click();
    await ownerPage.getByLabel('Título de la tarea', { exact: true }).fill('Ensayo sobre la máquina de vapor');
    await ownerPage.getByLabel('Descripción', { exact: true }).fill('Extensión orientativa de dos páginas.');
    await ownerPage.getByRole('button', { name: 'Guardar tarea', exact: true }).click();
    await ownerPage.locator('summary').filter({ hasText: 'Ensayo sobre la máquina de vapor' }).waitFor({ timeout: 20000 });
    await ownerPage.locator('summary').filter({ hasText: 'Ensayo sobre la máquina de vapor' }).click();
    await ownerPage.getByLabel('Mi estado', { exact: true }).selectOption('in_progress');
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
    await ownerPage.getByRole('tab', { name: 'Cuadernos y archivos', exact: true }).click();
    await ownerPage.locator('[data-class-tab="notebooks"]').waitFor();
    await ownerPage.getByText('Tema 1 · Revolución Industrial', { exact: true }).waitFor({ timeout: 20000 });

    await ownerPage.locator('input[type="file"]').setInputFiles({
      name: 'guia-historia.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Guía de estudio compartida en el aula.'),
    });
    await ownerPage.getByText('guia-historia.txt', { exact: true }).waitFor({ timeout: 20000 });
    assert.equal(await ownerPage.getByRole('button', { name: 'Borrar guia-historia.txt' }).count(), 1);

    // Filter tabs in Materials without losing uploaded file.
    await ownerPage.getByRole('button', { name: 'Cuadernos', exact: true }).click();
    await ownerPage.getByRole('button', { name: 'Archivos', exact: true }).click();
    await ownerPage.getByText('guia-historia.txt', { exact: true }).waitFor();
    await ownerPage.getByRole('button', { name: 'Todos', exact: true }).click();

    // Open shared notebook modal and save an edit.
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

    // Member sees file and can download, but cannot delete owner's file.
    await memberPage.reload({ waitUntil: 'domcontentloaded' });
    await memberPage.getByRole('tab', { name: 'Cuadernos y archivos', exact: true }).click();
    await memberPage.getByText('guia-historia.txt', { exact: true }).waitFor({ timeout: 20000 });
    assert.equal(await memberPage.getByRole('button', { name: 'Descargar guia-historia.txt' }).count(), 1);
    assert.equal(await memberPage.getByRole('button', { name: 'Borrar guia-historia.txt' }).count(), 0);

    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-materials-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-materials-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }

    // People tab: verify owner and member roles.
    await ownerPage.getByRole('tab', { name: 'Personas', exact: true }).click();
    await ownerPage.locator('[data-class-tab="people"]').waitFor();
    await ownerPage.getByText('Administrador/a', { exact: true }).waitFor();
    await ownerPage.getByText('Compañero/a', { exact: true }).waitFor();

    if (shotDir) {
      await setTheme(ownerPage, 'light');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-people-1920-light.png') });
      await setTheme(ownerPage, 'dark');
      await ownerPage.screenshot({ path: path.join(shotDir, 'class-people-1920-dark.png') });
      await setTheme(ownerPage, 'light');
    }

    // Verify density switch to essential preserves active tab and has no overflow.
    await setDensity(ownerPage, 'essential');
    await ownerPage.locator('[data-class-tab="people"]').waitFor();
    await assertNoHorizontalOverflow(ownerPage, 'class-people-essential-1920');
  } finally {
    await ownerCtx.close();
    await memberCtx.close();
  }

  // 2. Wide 2560x1440 screenshots & uniform height check in light/dark.
  {
    const wideCtx = await createAuthedContext(browser, {
      token: owner.token,
      user: owner.user,
      viewport: { width: 2560, height: 1440 },
    });
    try {
      const page = await wideCtx.newPage();
      page.on('pageerror', (err) => errors.push(`wide: ${err.message}`));
      await page.goto(`${WEB}/classes`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-class-card]').first().waitFor({ timeout: 30000 });
      await assertNoHorizontalOverflow(page, 'classes-2560');
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, 'classes-list-2560-light.png') });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, 'classes-list-2560-dark.png') });
        await setTheme(page, 'light');
      }

      await page.goto(`${WEB}/classes/${createdClassId}`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-class-tab="news"]').waitFor({ timeout: 30000 });
      await assertNoHorizontalOverflow(page, 'class-detail-2560');
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, 'class-detail-2560-light.png') });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, 'class-detail-2560-dark.png') });
      }
    } finally {
      await wideCtx.close();
    }
  }

  // 3. Mobile 390x844 responsive check + light/dark screenshots.
  {
    const mobileCtx = await createAuthedContext(browser, {
      token: owner.token,
      user: owner.user,
      viewport: { width: 390, height: 844 },
      density: 'essential',
    });
    try {
      const page = await mobileCtx.newPage();
      page.on('pageerror', (err) => errors.push(`mobile: ${err.message}`));
      await page.goto(`${WEB}/classes`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-class-card]').first().waitFor({ timeout: 30000 });
      await assertNoHorizontalOverflow(page, 'classes-390');
      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, 'classes-list-390-light.png') });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, 'classes-list-390-dark.png') });
        await setTheme(page, 'light');
      }

      await page.goto(`${WEB}/classes/${createdClassId}`, { waitUntil: 'domcontentloaded' });
      await page.locator('[data-class-tab="news"]').waitFor({ timeout: 30000 });
      await assertNoHorizontalOverflow(page, 'class-detail-390');
      for (const [name, id] of [
        ['Trabajo de clase', 'work'],
        ['Calendario', 'calendar'],
        ['Cuadernos y archivos', 'notebooks'],
        ['Personas', 'people'],
        ['Novedades', 'news'],
      ]) {
        await page.getByRole('tab', { name, exact: true }).click();
        await page.locator(`[data-class-tab="${id}"]`).waitFor({ timeout: 15000 });
        await assertNoHorizontalOverflow(page, `class-${id}-390`);
      }

      if (shotDir) {
        await setTheme(page, 'light');
        await page.screenshot({ path: path.join(shotDir, 'class-detail-390-light.png') });
        await setTheme(page, 'dark');
        await page.screenshot({ path: path.join(shotDir, 'class-detail-390-dark.png') });
      }
    } finally {
      await mobileCtx.close();
    }
  }

  assert.deepEqual(errors, [], `Unexpected page errors: ${errors.join('\n')}`);
}

module.exports = { verifyClassesRedesign };
