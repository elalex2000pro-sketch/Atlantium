const assert = require('node:assert/strict');

async function verifySessionPrivacy(browser, { WEB, request }) {
  async function student(name) {
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email: `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`,
      password: 'LocalTestSession123!',
      full_name: name,
    });
    return { token, user: await request('/auth/me', token) };
  }
  const a = await student('Perfil uno');
  const b = await student('Perfil dos');
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    await page.goto(WEB + '/login');
    const change = (target, session) => target.evaluate(({ token, user }) => {
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('autopilot_token', token);
    }, session);
    await change(page, a);
    await page.goto(WEB + '/settings?tab=account');
    await page.locator('[data-privacy-notice]').waitFor();
    await page.waitForFunction(async () => {
      const db = await new Promise(resolve => {
        const req = indexedDB.open('academic-autopilot-local');
        req.onsuccess = () => resolve(req.result);
      });
      try {
        const req = db.transaction('responses').objectStore('responses').get('/api/v1/auth/me');
        return await new Promise(resolve => { req.onsuccess = () => resolve(Boolean(req.result)); });
      } finally {
        db.close();
      }
    });

    await page.route('**/api/v1/auth/me', route => route.fulfill({ status: 503, body: '{}' }));
    await page.evaluate(() => localStorage.removeItem('autopilot_user'));
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-privacy-notice]').waitFor();
    const cachedId = () => page.evaluate(() => JSON.parse(localStorage.getItem('autopilot_user')).id);
    assert.equal(await cachedId(), a.user.id, 'La copia de A sigue disponible sin red');

    // Una pestaña con otra sesión debe ignorar el perfil previo si falla la red.
    await change(page, b);
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-privacy-notice]').waitFor();
    assert.equal(await cachedId(), b.user.id, 'La caché de A no puede sustituir el perfil de B');
    await page.unroute('**/api/v1/auth/me');
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-privacy-notice]').waitFor();

    const second = await context.newPage();
    await second.goto(WEB + '/login');
    await change(second, a);
    await page.getByRole('heading', { name: 'La sesión ha cambiado' }).waitFor({ timeout: 10000 });
    assert.equal(await page.getByText('Perfil dos', { exact: true }).count(), 0);
    assert.equal(await page.locator('[data-privacy-notice]').count(), 0);
    await change(second, b);
    await page.locator('[data-privacy-notice]').waitFor();
    await second.evaluate(() => localStorage.removeItem('autopilot_token'));
    await page.getByRole('heading', { name: 'La sesión ha cambiado' }).waitFor();
    await page.getByRole('button', { name: 'Continuar' }).click();
    await page.waitForURL(url => url.pathname === '/login');
    await page.getByRole('tab', { name: 'Entrar' }).waitFor();
  } finally {
    await context.close();
  }

  // Sembrar antes de montar la aplicación. Si /login se hidrata después de inyectar
  // el token puede cachear un perfil válido justo antes de simular la caída de red.
  const coldContext = await browser.newContext({
    serviceWorkers: 'block',
    storageState: { cookies: [], origins: [{
      origin: new URL(WEB).origin,
      localStorage: [
        { name: 'hasCompletedOnboarding_v1', value: 'true' },
        { name: 'autopilot_token', value: a.token },
        { name: 'autopilot_user', value: JSON.stringify(b.user) },
      ],
    }] },
  });
  try {
    const page = await coldContext.newPage();
    const profilePath = '**/api/v1/auth/me';
    const retry = page.getByRole('button', { name: 'Reintentar' });
    const account = page.locator('[data-privacy-notice]');
    const storedToken = () => page.evaluate(() => localStorage.getItem('autopilot_token'));
    await page.route(profilePath, route => route.abort('internetdisconnected'));
    await page.goto(WEB + '/settings?tab=account');
    await retry.waitFor();
    assert.equal(new URL(page.url()).pathname, '/settings');
    assert.ok(await storedToken(), 'Un error de red conserva el token');
    assert.equal(await account.count(), 0, 'No se muestra un perfil de otra cuenta');

    await page.unroute(profilePath);
    await page.route(profilePath, route => route.fulfill({ status: 503, body: '{}' }));
    const unavailable = page.waitForResponse(response => response.url().endsWith('/auth/me') && response.status() === 503);
    await retry.click();
    await unavailable;
    await retry.waitFor();
    assert.ok(await storedToken(), 'Una respuesta temporal conserva el token');

    await page.unroute(profilePath);
    await coldContext.setOffline(true);
    await coldContext.setOffline(false);
    await account.waitFor();
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('autopilot_user')).id), a.user.id);

    await request('/auth/password', a.token, 'PUT', {
      current_password: 'LocalTestSession123!',
      new_password: 'LocalTestSession456!',
    });
    await page.reload();
    await page.waitForURL(url => url.pathname === '/login');
    assert.equal(await storedToken(), null, 'La API invalida la sesión anterior al cambiar la contraseña');
    assert.equal(await page.evaluate(() => localStorage.getItem('autopilot_user')), null);

    await page.evaluate(token => localStorage.setItem('autopilot_token', token), b.token);
    await page.route(profilePath, route => route.abort('internetdisconnected'));
    await page.goto(WEB + '/settings?tab=account');
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await page.waitForURL(url => url.pathname === '/login');
    await page.unroute(profilePath);
    await page.reload();
    assert.equal(await storedToken(), null, 'Cerrar sesión durante el fallo impide restaurarla');
  } finally {
    await coldContext.close();
  }
}

module.exports = { verifySessionPrivacy };
