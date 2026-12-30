const assert = require('node:assert/strict');

async function verifyEntrances(browser, { WEB, request, pdfFixture }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `entrances-${Date.now()}@example.com`, password: 'EntranceTest123', full_name: 'Prueba de navegación',
  });
  const user = await request('/auth/me', token);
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
        window.entries.push({
          path: event.target.dataset.pageTransition,
          from: getComputedStyle(event.target).getPropertyValue('--entry-from'),
        });
      });
    }, { token, user });
    const page = await context.newPage();
    const seen = new Set();
    async function check(path) {
      await page.waitForFunction(path => window.entries.some(entry => entry.path === path), path, { timeout: 15000 });
      const { from } = await page.evaluate(path => window.entries.find(entry => entry.path === path), path);
      assert.ok(from && !seen.has(from), `Entrada ausente o repetida en ${path}`);
      seen.add(from);
      console.log(path, from);
    }
    for (const path of ['/login', '/', '/planner', '/calendar', '/schedule', '/academics', '/classes',
      '/classes/' + group.id, '/chat', '/review', '/notebooks', '/documents', '/office', '/office/' + doc.id,
      '/focus', '/settings', '/files', '/localsend', '/surveys', '/admin', '/library']) {
      await page.goto(WEB + path, { waitUntil: 'domcontentloaded' });
      await check(path);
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
      assert.equal(await page.locator('[data-page-transition="/planner"]').evaluate(el => getComputedStyle(el).animationName), 'none');
      assert.deepEqual(await page.evaluate(() => window.entries), [], JSON.stringify({ media, preferences }));
    }
    console.log(`PASS: ${seen.size} entradas distintas y cuatro opciones sin movimiento`);
  } finally {
    await context.close();
  }
}

module.exports = { verifyEntrances };
