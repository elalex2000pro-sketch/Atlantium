/* Two-account Chat redesign E2E regression test (Fase 2.10).
 * Verifies real-time messaging, attachments, forwarding, conversation switch,
 * pagination, auto-expanding composer, collapsible info panel, density/panel
 * state preservation, mobile 390px layout (Cookie clearance + hidden header
 * actions via info panel), and keyboard navigation / Escape closing.
 */
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');

const DEFAULT_API = process.env.CHAT_TEST_API || 'http://127.0.0.1:8000';
const DEFAULT_WEB = process.env.CHAT_TEST_WEB || 'http://localhost:3000';

async function defaultRequest(apiBase, route, token, method = 'GET', body) {
  const response = await fetch(apiBase + '/api/v1' + route, {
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

function boxesOverlap(a, b) {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

async function verifyChatRedesign(browser, options = {}) {
  const API = options.API || DEFAULT_API;
  const WEB = options.WEB || DEFAULT_WEB;
  const output = options.output;
  const req = (route, token, method = 'GET', body) =>
    defaultRequest(API, route, token, method, body);

  assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test');
  const suffix = Date.now().toString(36);
  async function account(name, handle) {
    const { access_token: token } = await req('/auth/register', null, 'POST', {
      email: `${handle}${suffix}@example.com`,
      password: 'ChatRedesignTest123',
      full_name: name,
    });
    const user = await req('/auth/username', token, 'PUT', { username: `${handle}${suffix}` });
    return { token, user };
  }

  const alice = await account('Elena Prueba', 'elena_r_');
  const bob = await account('Marcos Prueba', 'marcos_r_');

  const group = await req('/chat/conversations', alice.token, 'POST', {
    kind: 'group',
    title: 'Grupo Historia',
    usernames: [bob.user.username],
  });
  await req('/chat/conversations', alice.token, 'POST', {
    kind: 'direct',
    usernames: [bob.user.username],
  });

  // Seed 55 messages in group so pagination ("Cargar mensajes anteriores") activates
  for (let i = 1; i <= 55; i++) {
    const form = new FormData();
    form.set('content', `Historial ${i}`);
    await req(`/chat/conversations/${group.id}/messages`, bob.token, 'POST', form);
  }

  const errors = [];
  async function session(acc, viewport = { width: 1440, height: 960 }) {
    const context = await browser.newContext({
      viewport,
      serviceWorkers: 'block',
    });
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('academic-autopilot-theme-v18', 'light');
      sessionStorage.setItem(`atlantium:cookie-welcome:${user.id}`, '1');
    }, acc);
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(WEB + '/chat');
    return { context, page };
  }

  const a = await session(alice);
  const b = await session(bob);
  let mobileCtx;

  try {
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

    // 4. Collapsible info panel shows members, mute, personalization, shared files + Escape closes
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

    // 6. Toggling info panel (via Escape) & changing density must preserve draft, pending attachment, and messages
    const draftText = 'Borrador persistente al plegar y cambiar densidad';
    await composer.fill(draftText);
    await a.page.locator('input[type=file]').setInputFiles({
      name: 'nota-borrador.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('contenido de prueba'),
    });
    await a.page.locator('.chat-file-preview').getByText('nota-borrador.txt').waitFor();
    const msgCountBefore = await a.page.locator('.chat-bubble').count();

    await a.page.keyboard.press('Escape');
    assert.equal(await a.page.locator('.chat-info-panel').count(), 0, 'Escape should close info panel');
    assert.equal(
      await a.page.evaluate(() => document.activeElement?.hasAttribute('data-chat-info-toggle')),
      true,
      'Closing panel via Escape should return focus to toggle button',
    );
    assert.equal(await composer.inputValue(), draftText);
    assert.ok(await a.page.locator('.chat-file-preview').getByText('nota-borrador.txt').isVisible());
    assert.equal(await a.page.locator('.chat-bubble').count(), msgCountBefore);

    await a.page.evaluate(() => { document.documentElement.dataset.density = 'essential'; });
    await a.page.waitForTimeout(80);
    assert.equal(await composer.inputValue(), draftText);
    assert.ok(await a.page.locator('.chat-file-preview').getByText('nota-borrador.txt').isVisible());
    assert.equal(await a.page.locator('.chat-bubble').count(), msgCountBefore);
    await a.page.evaluate(() => { document.documentElement.dataset.density = 'detailed'; });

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

    await a.page.locator('.chat-conversation').filter({ hasText: bob.user.full_name }).click();
    await a.page.locator('.chat-messages[aria-busy="false"]').waitFor();
    await a.page.locator('.chat-messages').getByText('Hola en tiempo real', { exact: true }).waitFor();

    // 9. Mobile 390x844: Cookie clearance, hidden secondary header actions, info panel access & keyboard trap
    const mobileSession = await session(alice, { width: 390, height: 844 });
    mobileCtx = mobileSession.context;
    const mp = mobileSession.page;

    await mp.locator('.chat-conversation').filter({ hasText: 'Grupo Historia' }).click();
    await mp.locator('.chat-messages[aria-busy="false"]').waitFor();
    await mp.waitForTimeout(200);

    const overflow = await mp.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.ok(overflow <= 1, `Mobile 390px horizontal overflow: ${overflow}px`);

    // Secondary header actions must be hidden on mobile
    assert.equal(await mp.locator('.chat-thread-header .chat-header-secondary').first().isVisible(), false);

    // Cookie launcher must not overlap Send button or textarea
    const cookieBtn = mp.getByRole('button', { name: 'Abrir Cookie, tu asistente de IA' });
    await cookieBtn.waitFor();
    const cookieBox = await cookieBtn.boundingBox();
    const sendBox = await mp.locator('.chat-send').boundingBox();
    const textareaBox = await mp.locator('.chat-textarea').boundingBox();
    assert.ok(cookieBox && sendBox && textareaBox);
    assert.equal(boxesOverlap(cookieBox, sendBox), false, 'Cookie must not overlap Send button on 390px');
    assert.equal(boxesOverlap(cookieBox, textareaBox), false, 'Cookie must not overlap textarea on 390px');

    if (output) {
      await mp.screenshot({ path: path.join(output, 'chat-mobile-390-thread.png') });
    }

    // Open info panel on mobile via keyboard/click and verify hidden actions are accessible
    const infoToggle = mp.locator('[data-chat-info-toggle]');
    await infoToggle.click();
    const mInfo = mp.locator('.chat-info-panel');
    await mInfo.waitFor();

    // Keyboard Tab trap: tabbing through the overlay info panel must never focus controls behind it
    for (let step = 0; step < 12; step++) {
      await mp.keyboard.press('Tab');
      const insidePanel = await mp.evaluate(() =>
        Boolean(document.activeElement?.closest('.chat-info-panel')),
      );
      assert.equal(insidePanel, true, `Tab step ${step} escaped mobile info panel overlay`);
    }

    // Toggle Notifications (mute) inside info panel
    const muteRow = mInfo.getByRole('button', { name: /Notificaciones/i });
    assert.equal(await muteRow.getAttribute('aria-pressed'), 'false');
    await muteRow.click();
    assert.equal(await muteRow.getAttribute('aria-pressed'), 'true');
    await muteRow.click();
    assert.equal(await muteRow.getAttribute('aria-pressed'), 'false');

    // Open Invite popover inside info panel (owner)
    await mInfo.getByRole('button', { name: 'Invitar al grupo', exact: true }).click();
    await mInfo.locator('#invite-username').waitFor();

    // Open Personalization modal from info panel and close it
    await mInfo.getByRole('button', { name: /Personalización/i }).click();
    const bgDialog = mp.getByRole('dialog', { name: 'Cambiar fondo del chat' });
    await bgDialog.waitFor();
    await bgDialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await bgDialog.waitFor({ state: 'hidden' });

    if (output) {
      await mp.screenshot({ path: path.join(output, 'chat-mobile-390-info.png') });
    }

    // Escape closes mobile info panel and returns focus to toggle button
    await mp.keyboard.press('Escape');
    assert.equal(await mInfo.count(), 0, 'Escape should close mobile info panel');
    assert.equal(
      await mp.evaluate(() => document.activeElement?.hasAttribute('data-chat-info-toggle')),
      true,
      'Mobile Escape should return focus to toggle button',
    );

    assert.equal(errors.length, 0, errors.join('\n'));
    return {
      result: 'passed',
      checks: [
        'info panel hidden by default',
        'two-account real-time send/receive',
        'attachment upload + info panel shared files',
        'auto-expanding composer with max-height cap',
        'panel toggle & density switch preserve draft/attachment/messages',
        'pagination loads older messages',
        'forward message & conversation switch',
        'mobile 390px Cookie clearance + info panel actions',
        'keyboard Tab trap on overlay + Escape focus return',
      ],
    };
  } finally {
    await a.context.close().catch(() => {});
    await b.context.close().catch(() => {});
    if (mobileCtx) await mobileCtx.close().catch(() => {});
  }
}

module.exports = { verifyChatRedesign };

if (require.main === module) {
  (async () => {
    const browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
      headless: true,
    });
    try {
      const report = await verifyChatRedesign(browser, {
        API: DEFAULT_API,
        WEB: DEFAULT_WEB,
        output: process.env.CHAT_TEST_OUTPUT,
      });
      console.log(JSON.stringify(report, null, 2));
    } finally {
      await browser.close();
    }
  })().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
