/* Search and account-local visibility with the real Chat API and WebSocket. */
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

const api = process.env.CHAT_TEST_API || 'http://127.0.0.1:8000';
const web = process.env.CHAT_TEST_WEB || 'http://localhost:3000';

async function request(path, token, body) {
  const response = await fetch(api + '/api/v1' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body && (body instanceof FormData ? body : JSON.stringify(body)),
  });
  assert.ok(response.ok, path + ' ' + response.status + ' ' + (response.ok ? '' : await response.text()));
  return response.json();
}

async function main() {
  assert.equal((await (await fetch(api + '/health')).json()).environment, 'isolated-chat-test');
  const suffix = Date.now();
  async function account(name, handle) {
    const { access_token: token } = await request('/auth/register', null, {
      email: `${handle}${suffix}@example.com`, password: 'SearchTest123Strong', full_name: name,
    });
    return { token, user: await request('/auth/me', token) };
  }

  const alice = await account('Elena de búsqueda', 'elena');
  const bob = await account('Óscar de búsqueda', 'oscar');
  const group = await request('/chat/conversations', alice.token, {
    kind: 'group', title: 'Biología Ártica', usernames: [bob.user.username],
  });
  const messages = `/chat/conversations/${group.id}/messages`;
  async function send(content, attachment) {
    const form = new FormData();
    form.set('content', content);
    if (attachment) form.set('file', new Blob(['apuntes'], { type: 'text/plain' }), attachment);
    return request(messages, bob.token, form);
  }

  const original = await send('Primera lección de los glaciares', 'Revisión-Ártica.txt');
  for (let i = 1; i <= 21; i++) await send('Lección número ' + i);
  for (let i = 1; i <= 51; i++) await send('Mensaje reciente ' + i);

  const executablePath = process.env.CHAT_TEST_CHROMIUM;
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : { channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' }),
  });
  const errors = [];
  async function session(viewport) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
    }, alice);
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(web + '/chat');
    return page;
  }

  const groupButton = (page) => page.getByRole('button', { name: /^Biología Ártica/ });
  const globalSearch = (page) => page.getByRole('searchbox', { name: 'Buscar chats o mensajes' });
  const thread = (page) => page.getByRole('log', { name: 'Mensajes' });

  async function confirmHide(page) {
    await page.getByRole('button', { name: 'Información de la conversación' }).click();
    await page.getByRole('button', { name: 'Quitar de mi lista' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByText('El historial, los archivos y los participantes se conservan.', { exact: false }).waitFor();
    await dialog.getByRole('button', { name: 'Cancelar' }).click();
    await page.getByRole('button', { name: 'Quitar de mi lista' }).click();
    await dialog.getByRole('button', { name: 'Quitar de mi lista' }).click();
    await dialog.waitFor({ state: 'hidden' });
  }

  try {
    const desktop = await session({ width: 1440, height: 900 });
    const mobile = await session({ width: 390, height: 844 });
    await groupButton(desktop).waitFor();
    await groupButton(mobile).click();

    // An obsolete request must be cancelled and its response must never replace a new term.
    let release;
    const delayed = new Promise((resolve) => { release = resolve; });
    await desktop.route('**/chat/search/conversations?*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('q') !== 'antigua') return route.continue();
      await delayed;
      await route.fulfill({ json: { results: [{ id: 'obsolete', title: 'Resultado obsoleto' }] } }).catch(() => {});
    });
    const stale = desktop.waitForRequest((req) => req.url().includes('q=antigua'));
    await globalSearch(desktop).fill('Antigua');
    await stale;
    await globalSearch(desktop).fill('OSCAR');
    await groupButton(desktop).waitFor();
    release();
    assert.equal(await desktop.getByText('Resultado obsoleto').count(), 0);

    await globalSearch(desktop).fill('LECCIÓN');
    await desktop.getByRole('button', { name: 'Mensajes', exact: true }).click();
    await desktop.getByRole('button', { name: 'Cargar más resultados' }).click();
    const hit = desktop.getByRole('button', { name: /Primera lección de los glaciares/ });
    await hit.waitFor();
    assert.match(await hit.innerText(), /Óscar de búsqueda/);
    await hit.locator('time[datetime]').waitFor();
    await hit.click();
    const anchor = desktop.locator('#chat-hit-' + original.id);
    await anchor.waitFor();
    assert.equal(await anchor.evaluate((el) => el === document.activeElement), true);
    assert.equal(await desktop.getByText('Lección número 1', { exact: true }).isVisible(), true);
    await desktop.getByRole('button', { name: 'Volver a los mensajes recientes' }).click();
    await thread(desktop).getByText('Mensaje reciente 51', { exact: true }).waitFor();

    await mobile.getByRole('button', { name: 'Buscar en la conversación' }).click();
    await mobile.getByRole('searchbox', { name: 'Buscar en la conversación' }).fill('REVISION-ARTICA');
    await mobile.getByRole('button', { name: /Revisión-Ártica\.txt/ }).click();
    await mobile.locator('#chat-hit-' + original.id).waitFor();
    assert.equal(await mobile.locator('.chat-thread').evaluate((el) => el.scrollWidth <= el.clientWidth), true);

    await confirmHide(mobile);
    await globalSearch(mobile).waitFor();
    await desktop.getByRole('heading', { name: 'Tu espacio para conversar' }).waitFor();
    await groupButton(mobile).waitFor({ state: 'hidden' });
    await mobile.reload();
    await mobile.getByRole('button', { name: 'Conversaciones ocultas', exact: true }).click();
    await mobile.getByRole('button', { name: 'Recuperar Biología Ártica' }).click();
    await groupButton(desktop).waitFor();
    await thread(mobile).getByText('Mensaje reciente 51', { exact: true }).waitFor();
    await confirmHide(mobile);

    await send('Recuperado por mensaje nuevo');
    await groupButton(mobile).click();
    await thread(mobile).getByText('Recuperado por mensaje nuevo', { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS Chat: cancelación, paginación, mensaje antiguo, adjunto, ocultación confirmada y recuperación en escritorio y móvil');
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
