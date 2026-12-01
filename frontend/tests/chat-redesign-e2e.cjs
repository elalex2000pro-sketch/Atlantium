/* Two-account Chat redesign E2E regression test (Fase 2.10).
 * Verifies real-time messaging, attachments, forwarding, conversation switch,
 * pagination, auto-expanding composer, collapsible info panel, and state
 * preservation across panel toggle and density changes.
 */
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');

const API = process.env.CHAT_TEST_API || 'http://127.0.0.1:8000';
const WEB = process.env.CHAT_TEST_WEB || 'http://localhost:3000';

async function request(route, token, method = 'GET', body) {
  const response = await fetch(API + '/api/v1' + route, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: body instanceof FormData ? body : JSON.stringify(body) } : {}),
  });
  assert.ok(response.ok, route + ': ' + response.status + ' ' + (response.ok ? '' : await response.text()));
  return response.status === 204 ? null : response.json();
}

async function until(check, label, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  throw new Error('Timed out: ' + label);
}

async function main() {
  assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test');
  const suffix = Date.now().toString(36);
  async function account(name, handle) {
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email: `${handle}${suffix}@example.com`,
      password: 'ChatRedesignTest123',
      full_name: name,
    });
    const user = await request('/auth/username', token, 'PUT', { username: `${handle}${suffix}` });
    return { token, user };
  }

  const alice = await account('Elena Prueba', 'elena_r_');
  const bob = await account('Marcos Prueba', 'marcos_r_');

  const group = await request('/chat/conversations', alice.token, 'POST', {
    kind: 'group',
    title: 'Grupo Historia',
    usernames: [bob.user.username],
  });
  const direct = await request('/chat/conversations', alice.token, 'POST', {
    kind: 'direct',
    usernames: [bob.user.username],
  });

  // Seed 55 messages in group so pagination ("Cargar mensajes anteriores") activates
  for (let i = 1; i <= 55; i++) {
    const form = new FormData();
    form.set('content', `Historial ${i}`);
    await request(`/chat/conversations/${group.id}/messages`, bob.token, 'POST', form);
  }

  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true });
  const errors = [];
  async function session(acc) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      serviceWorkers: 'block',
    });
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('academic-autopilot-theme-v18', 'light');
    }, acc);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(WEB + '/chat');
    return { context, page };
  }

  try {
    const a = await session(alice);
    const b = await session(bob);

    // 1. Open group on both accounts; info panel must be hidden by default
    await a.page.locator('.chat-conversation').filter({ hasText: 'Grupo Historia' }).click();
    await a.page.locator('.chat-messages[aria-busy="false"]').waitFor();
    await b.page.locator('.chat-conversation').filter({ hasText: 'Grupo Historia' }).click();
    await b.page.locator('.chat-messages[aria-busy="false"]').waitFor();

    assert.equal(await a.page.locator('.chat-info-panel').count(), 0, 'Info panel must be hidden by default');

    // 2. Real-time send & receive between two accounts
    await a.page.getByRole('textbox', { name: 'Mensaje', exact: true }).fill('Hola en tiempo real');
    await a.page.getByRole('button', { name: 'Enviar mensaje', exact: true }).click();
    await b.page.locator('.chat-messages').getByText('Hola en tiempo real', { exact: true }).waitFor();

    // 3. Attachment upload & visibility in thread + collapsible info panel
    const pdf = Buffer.from('%PDF-1.4\nResumen Historia\n%%EOF');
    await a.page.locator('input[type=file]').setInputFiles({
      name: 'Resumen_Historia.pdf',
      mimeType: 'application/pdf',
      buffer: pdf,
    });
    await a.page.getByRole('button', { name: 'Enviar mensaje', exact: true }).click();
    await a.page.locator('.chat-bubble').filter({ hasText: 'Resumen_Historia.pdf' }).waitFor();
    await b.page.locator('.chat-bubble').filter({ hasText: 'Resumen_Historia.pdf' }).waitFor();

    // 4. Collapsible info panel shows members, mute, personalization, shared files
    await a.page.getByRole('button', { name: 'Información de la conversación', exact: true }).click();
    const infoPanel = a.page.locator('.chat-info-panel');
    await infoPanel.waitFor();
    assert.ok(await infoPanel.getByText(/^Miembros\s*\(2\)$/).isVisible());
    assert.ok(await infoPanel.getByText('Resumen_Historia.pdf').isVisible());
    assert.ok(await infoPanel.getByText('Notificaciones').isVisible());
    assert.ok(await infoPanel.getByText('Personalización').isVisible());

    // 5. Auto-expanding composer grows with multiline text and caps at <= 160px
    const composer = a.page.getByRole('textbox', { name: 'Mensaje', exact: true });
    const hSingle = await composer.evaluate((el) => el.getBoundingClientRect().height);
    await composer.fill('Línea 1\nLínea 2\nLínea 3\nLínea 4\nLínea 5\nLínea 6\nLínea 7\nLínea 8\nLínea 9');
    await a.page.waitForTimeout(100);
    const hMulti = await composer.evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(hMulti > hSingle, `Composer should grow (${hSingle} -> ${hMulti})`);
    assert.ok(hMulti <= 164, `Composer should respect max height cap (got ${hMulti})`);

    // 6. Toggling info panel & changing density must preserve draft, pending attachment, and messages
    const draftText = 'Borrador persistente al plegar y cambiar densidad';
    await composer.fill(draftText);
    await a.page.locator('input[type=file]').setInputFiles({
      name: 'nota-borrador.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('contenido de prueba'),
    });
    await a.page.locator('.chat-file-preview').getByText('nota-borrador.txt').waitFor();
    const msgCountBefore = await a.page.locator('.chat-bubble').count();

    // Collapse panel
    await a.page.getByRole('button', { name: 'Cerrar información', exact: true }).click();
    assert.equal(await a.page.locator('.chat-info-panel').count(), 0);
    assert.equal(await composer.inputValue(), draftText);
    assert.ok(await a.page.locator('.chat-file-preview').getByText('nota-borrador.txt').isVisible());
    assert.equal(await a.page.locator('.chat-bubble').count(), msgCountBefore);

    // Switch density to essential and back to detailed
    await a.page.evaluate(() => { document.documentElement.dataset.density = 'essential'; });
    await a.page.waitForTimeout(80);
    assert.equal(await composer.inputValue(), draftText);
    assert.ok(await a.page.locator('.chat-file-preview').getByText('nota-borrador.txt').isVisible());
    assert.equal(await a.page.locator('.chat-bubble').count(), msgCountBefore);
    await a.page.evaluate(() => { document.documentElement.dataset.density = 'detailed'; });

    // Clean up pending attachment/draft before forwarding
    await a.page.getByRole('button', { name: 'Quitar adjunto', exact: true }).click();
    await composer.fill('');

    // 7. Pagination: load older messages
    await a.page.getByRole('button', { name: 'Cargar mensajes anteriores', exact: true }).click();
    await until(
      async () => (await a.page.locator('.chat-messages').getByText('Historial 1', { exact: true }).count()) > 0,
      'older messages loaded via pagination',
    );

    // 8. Forward message to direct conversation & switch conversation
    const targetBubbleRow = a.page.locator('.chat-message-row').filter({ hasText: 'Hola en tiempo real' });
    await targetBubbleRow.hover();
    await targetBubbleRow.getByRole('button', { name: 'Reenviar mensaje', exact: true }).click();
    const forwardDialog = a.page.getByRole('dialog', { name: 'Reenviar mensaje' });
    await forwardDialog.waitFor();
    await forwardDialog.getByRole('button').filter({ hasText: bob.user.full_name }).click();
    await a.page.getByRole('status').filter({ hasText: bob.user.full_name }).waitFor();

    // Switch to direct conversation and verify forwarded message is present
    await a.page.locator('.chat-conversation').filter({ hasText: bob.user.full_name }).click();
    await a.page.locator('.chat-messages[aria-busy="false"]').waitFor();
    await a.page.locator('.chat-messages').getByText('Hola en tiempo real', { exact: true }).waitFor();

    assert.equal(errors.length, 0, errors.join('\n'));
    console.log(JSON.stringify({
      result: 'passed',
      checks: [
        'info panel hidden by default',
        'two-account real-time send/receive',
        'attachment upload + info panel shared files',
        'auto-expanding composer with max-height cap',
        'panel toggle & density switch preserve draft/attachment/messages',
        'pagination loads older messages',
        'forward message & conversation switch',
      ],
    }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
