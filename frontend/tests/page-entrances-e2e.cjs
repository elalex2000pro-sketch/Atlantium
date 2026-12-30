const assert = require('node:assert/strict');

async function verifyEntrances(browser, { WEB, request, pdfFixture }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `entrances-${Date.now()}@example.com`, password: 'EntranceTest123', full_name: 'Prueba de navegación',
  });
  const user = await request('/auth/me', token);
  for (const title of ['Primera tarea', 'Segunda tarea', 'Tercera tarea']) {
    await request('/tasks', token, 'POST', { title, priority: 'short_task', estimated_minutes: 30 });
  }
  const group = await request('/classes', token, 'POST', { name: 'Clase de prueba' });
  const doc = await request('/office/documents', token, 'POST', { title: 'Apuntes', content: '<p>Texto</p>' });
  const context = await browser.newContext({ reducedMotion: 'no-preference', serviceWorkers: 'block' });
  try {
    await context.addInitScript(({ token, user }) => {
      if (location.pathname !== '/login') {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      }
      window.entries = [];
      document.addEventListener('animationstart', event => {
        if (event.animationName !== 'route-entry') return;
        const route = event.target.closest('[data-page-transition]');
        window.entries.push({
          path: route?.dataset.pageTransition,
          task: event.target.matches('#tasks-panel [role="article"]'),
          wholePage: route === event.target,
          duration: getComputedStyle(event.target).animationDuration,
          delay: getComputedStyle(event.target).animationDelay,
          from: getComputedStyle(event.target).getPropertyValue('--entry-from'),
        });
      });
    }, { token, user });
    const page = await context.newPage();
    const seen = new Set();
    async function check(path) {
      await page.waitForFunction(path => {
        const blocks = window.entries.filter(entry => entry.path === path);
        return new Set(blocks.map(entry => entry.delay)).size >= 2;
      }, path, { timeout: 15000 }).catch(error => {
        throw new Error(`No hay dos pasos en ${path}: ${error.message}`);
      });
      assert.equal(await page.evaluate(() => window.entries.some(entry => entry.wholePage)), false);
      const { from } = await page.evaluate(path => window.entries.find(entry => entry.path === path), path);
      assert.ok(from && !seen.has(from), `Entrada ausente o repetida en ${path}`);
      seen.add(from);
      assert.equal(await page.locator('[data-page-transition]').last().evaluate(el => getComputedStyle(el).animationName), 'none');
      console.log(path, from);
    }
    for (const path of ['/login', '/', '/planner', '/calendar', '/schedule', '/academics', '/classes',
      '/classes/' + group.id, '/chat', '/review', '/notebooks', '/documents', '/office', '/office/' + doc.id,
      '/focus', '/settings', '/files', '/localsend', '/surveys', '/admin', '/library']) {
      await page.goto(WEB + path, { waitUntil: 'domcontentloaded' });
      await check(path);
      if (path === '/files') {
        // Recrear el inicio de la entrada sin depender de la velocidad de la API.
        await page.locator('[data-entry="enabled"]').waitFor({ state: 'detached' });
        const positions = await page.getByRole('button', { name: 'Subir archivo' }).evaluate(button => {
          const route = button.closest('[data-page-transition]');
          route.dataset.entry = 'enabled';
          const entry = route.getAnimations({ subtree: true }).find(animation =>
            animation.animationName === 'route-entry' && animation.effect.target.contains(button));
          entry.pause();
          entry.currentTime = 0;
          const before = button.getBoundingClientRect().top;
          button.focus({ preventScroll: true });
          const after = button.getBoundingClientRect().top;
          delete route.dataset.entry;
          return { before, after };
        });
        assert.equal(positions.after, positions.before, 'El foco desplazó los botones de Archivos');
      }
      if (path === '/') {
        await page.waitForFunction(() => window.entries.filter(entry => entry.task).length >= 3);
        const tasks = await page.evaluate(() => window.entries.filter(entry => entry.task));
        assert.ok(tasks.every(entry => entry.duration === '0.35s'));
        assert.deepEqual(tasks.map(entry => entry.delay), ['0.56s', '0.672s', '0.784s']);
        await page.locator('[data-entry="enabled"]').waitFor({ state: 'detached' });
      }
    }
    await page.locator('input[type=file]').setInputFiles({ name: 'entrada.pdf', mimeType: 'application/pdf', buffer: pdfFixture() });
    const link = page.locator('a[href^="/library/"]:visible').first();
    const reader = await link.getAttribute('href');
    await link.click();
    await check(reader);
    await page.locator('.pdf-reader canvas').first().waitFor();

    for (const [media, preferences] of [
      ['reduce', {}], ['no-preference', { navigationMotion: false }],
      ['no-preference', { animationLevel: 'reduced' }], ['no-preference', { performanceProfile: 'efficiency' }],
    ]) {
      await page.emulateMedia({ reducedMotion: media });
      await page.evaluate(p => localStorage.setItem('academic-autopilot-preferences', JSON.stringify(p)), preferences);
      await page.goto(WEB + '/planner', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-planner-view]').waitFor();
      assert.equal(await page.locator('[data-entry="enabled"]').count(), 0);
      assert.deepEqual(await page.evaluate(() => window.entries), [], JSON.stringify({ media, preferences }));
    }
    console.log(`PASS: ${seen.size} entradas distintas y cuatro opciones sin movimiento`);
  } finally {
    await context.close();
  }
}

module.exports = { verifyEntrances };
