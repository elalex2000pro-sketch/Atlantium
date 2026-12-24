const assert = require('node:assert/strict');

async function verifyLocalCopy(browser, { WEB, request }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `copy-${Date.now()}@example.com`,
    password: 'LocalCopyTest123!',
    full_name: 'Alumna con conexión intermitente',
  });
  const user = await request('/auth/me', token);
  await request('/classes', token, 'POST', { name: 'Grupo de estudio' });
  const context = await browser.newContext({ viewport: { width: 390, height: 842 }, serviceWorkers: 'block' });
  try {
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('autopilot_token', token);
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'responses') {
          if (window.failCopy) throw new DOMException('Sin espacio', 'QuotaExceededError');
          this.transaction.addEventListener('complete', () => window.writes++);
        }
        return put.apply(this, args);
      };
      const transaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (...args) {
        if (args[0] === 'responses' && args[1] === 'readwrite' && window.failClear) {
          throw new DOMException('Borrado bloqueado', 'InvalidStateError');
        }
        return transaction.apply(this, args);
      };
    }, { token, user });
    const page = await context.newPage();
    const initialNotifications = Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/tasks'),
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/grades'),
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/courses'),
    ]);
    await page.goto(WEB + '/settings?tab=account', { waitUntil: 'networkidle' });
    await initialNotifications;
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: 'Descargar app', exact: true }).click();
    const modal = page.getByRole('dialog', { name: /Instala Atlantium/ });
    const save = modal.getByRole('button', { name: 'Guardar copia local ahora' });
    const clear = modal.getByRole('button', { name: 'Borrar copia local' });
    const notice = modal.getByRole('status');
    async function refresh() {
      await page.evaluate(() => { window.writes = 0; });
      await save.click();
      await notice.waitFor();
      return notice.innerText();
    }

    const first = await refresh();
    const writes = await page.evaluate(() => window.writes);
    assert.ok(writes > 0);
    assert.match(first, new RegExp('\\b' + writes + ' bloques'), 'Contar solo transacciones confirmadas');
    await page.route('**/api/v1/**', route => route.fulfill({ status: 503, body: '{}' }));
    assert.match(await refresh(), /No se ha actualizado ningún bloque/);
    assert.equal(await page.evaluate(() => window.writes), 0);
    await page.unroute('**/api/v1/**');
    await page.route('**/api/v1/courses', route => route.fulfill({ status: 503, body: '{}' }));
    assert.match(await refresh(), /Actualización parcial/);
    await page.unroute('**/api/v1/courses');

    await page.evaluate(() => { window.failCopy = true; });
    assert.match(await refresh(), /No se ha actualizado ningún bloque/);
    assert.equal(await page.evaluate(() => window.writes), 0);
    page.on('dialog', dialog => dialog.accept());
    await page.evaluate(() => { window.failClear = true; });
    await clear.click();
    await modal.getByText(/No se pudo borrar/).waitFor();
    await page.evaluate(() => { window.failClear = false; });
    await clear.click();
    await modal.getByText(/Caché borrada/).waitFor();
    assert.equal(await clear.isDisabled(), true);
  } finally {
    await context.close();
  }
}

module.exports = { verifyLocalCopy };
