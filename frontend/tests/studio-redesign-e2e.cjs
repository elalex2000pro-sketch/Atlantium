/* IA Studio redesign E2E regression test (Fase 2.11).
 * Verifies sober workspace (no aurora/suggestions), 6 academic modes,
 * collapsible History & Sources panels, auto-expanding composer, state
 * preservation (no duplicate requests, lost draft/attachments/replies or
 * auto-confirmation when toggling panels/modes/density), legacy audio/document
 * routes, embedded global assistant drawer, mobile 390px layout & Cookie
 * clearance, and keyboard Tab trap + Escape focus return.
 */
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');

const DEFAULT_API = process.env.STUDIO_TEST_API || 'http://127.0.0.1:8000';
const DEFAULT_WEB = process.env.STUDIO_TEST_WEB || 'http://localhost:3000';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const ACADEMIC_MODE_LABELS = [
  'Chat general',
  'Aprender paso a paso',
  'Preparar un examen',
  'Planificar estudios',
  'Redacción y revisión',
  'Explicaciones visuales',
];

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

function boxesOverlap(a, b) {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

async function verifyStudioRedesign(browser, options = {}) {
  const API = options.API || DEFAULT_API;
  const WEB = options.WEB || DEFAULT_WEB;
  const output = options.output;
  const req = (route, token, method = 'GET', body) =>
    defaultRequest(API, route, token, method, body);

  assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test');

  const suffix = Date.now().toString(36);
  const { access_token: token } = await req('/auth/register', null, 'POST', {
    email: `studio-redesign-${suffix}@example.com`,
    password: 'StudioRedesign123',
    full_name: 'Sofía Estudio',
  });
  const user = await req('/auth/me', token);

  const sourceForm = new FormData();
  sourceForm.append(
    'file',
    new Blob(['Apuntes de biología celular sobre mitocondrias y ATP.'], { type: 'text/plain' }),
    'apuntes-celula.txt',
  );
  await req('/files', token, 'POST', sourceForm);
  await req('/assistant/profile', token, 'PUT', {
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    api_key: 'clave-simulada-test',
  });

  const errors = [];
  async function createSession(viewport = { width: 1440, height: 960 }) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('academic-autopilot-theme-v18', 'light');
      sessionStorage.setItem(`atlantium:cookie-welcome:${user.id}`, '1');
    }, { token, user });
    const page = await context.newPage();
    await page.route('**/api/v1/assistant/models/gemini', (route) => route.fulfill({ json: {
      models: [{ id: 'gemini-3.8-flash', name: 'Gemini Flash de prueba', capabilities: [] }],
      stale: false,
      warning: null,
    } }));
    page.on('pageerror', (e) => errors.push(e.message));
    return { context, page };
  }

  const desktop = await createSession({ width: 1440, height: 960 });
  let mobileCtx;

  try {
    const page = desktop.page;
    const simulatedHistory = [];
    const chatRequests = [];
    const confirmRequests = [];
    let clearDeleteCount = 0;
    const proposalId = '33333333-3333-4333-8333-333333333333';

    await page.route('**/api/v1/assistant/messages?*', (route) =>
      route.fulfill({ json: simulatedHistory }),
    );
    await page.route('**/api/v1/assistant/messages', async (route) => {
      if (route.request().method() === 'DELETE') {
        clearDeleteCount += 1;
        simulatedHistory.length = 0;
        await route.fulfill({ status: 204, body: '' });
        return;
      }
      await route.continue();
    });
    await page.route('**/api/v1/assistant/chat', async (route) => {
      const payload = route.request().postDataJSON();
      chatRequests.push(payload);
      const now = new Date().toISOString();
      simulatedHistory.push({
        id: `u-${chatRequests.length}`,
        role: 'user',
        content: payload.message,
        source: null,
        document_id: payload.document_id ?? null,
        created_at: now,
      });
      const withPending = chatRequests.length === 1;
      const reply = withPending
        ? 'He preparado la eliminación solicitada. Confirma si deseas continuar.'
        : 'Explicación paso a paso simulada correctamente.';
      simulatedHistory.push({
        id: `a-${chatRequests.length}`,
        role: 'assistant',
        content: reply,
        source: 'ai',
        document_id: payload.document_id ?? null,
        created_at: now,
      });
      await route.fulfill({
        json: {
          reply,
          source: 'ai',
          created_at: now,
          document_id: payload.document_id ?? null,
          pending_action: withPending
            ? { proposal_id: proposalId, tool: 'delete_task', args: { elemento: 'Tarea antigua' } }
            : null,
        },
      });
    });
    await page.route('**/api/v1/assistant/confirm', async (route) => {
      const payload = route.request().postDataJSON();
      confirmRequests.push(payload);
      const now = new Date().toISOString();
      const reply = payload.approve ? 'Acción confirmada.' : 'Acción cancelada por el usuario.';
      simulatedHistory.push({
        id: `c-${confirmRequests.length}`,
        role: 'assistant',
        content: reply,
        source: 'ai',
        document_id: null,
        created_at: now,
      });
      await route.fulfill({
        json: { reply, source: 'ai', created_at: now, document_id: null, pending_action: null },
      });
    });

    await page.goto(WEB + '/studio');
    await page.locator('[data-studio-welcome]').waitFor({ timeout: 30000 });

    // 1. Sober workspace: no aurora/canvas slop, no legacy suggestion cards, integrated Cookie, 6 academic modes
    assert.equal(await page.locator('.studio-canvas, .studio-aurora').count(), 0, 'Aurora canvas must be removed');
    assert.equal(await page.getByText('¿Qué tareas tengo esta semana?').count(), 0, 'Legacy suggestions must be removed');
    assert.equal(await page.getByText('Chat Tutor SMR').count(), 0, 'Hardcoded SMR label must be removed');
    assert.equal(await page.getByRole('button', { name: 'Nuevo chat', exact: true }).count(), 0, 'Misleading Nuevo chat button must be replaced');
    await page.locator('[data-studio-welcome] [data-cookie-orb]').waitFor();

    const modesGroup = page.locator('[data-studio-academic-modes]');
    for (const label of ACADEMIC_MODE_LABELS) {
      await modesGroup.getByRole('radio', { name: label, exact: true }).waitFor();
    }

    // 2. Collapsible History and Sources panels visible by default on 1440px
    await page.locator('[data-studio-history-panel]').waitFor();
    await page.locator('[data-studio-sources-panel]').waitFor();
    await page.locator('[data-studio-sources-panel]').getByText('apuntes-celula.txt').waitFor();

    // 3. Send first message producing a pending confirmation action
    const composer = page.getByLabel('Mensaje para la IA');
    await composer.fill('Borra la tarea antigua');
    await page.getByRole('button', { name: 'Enviar mensaje', exact: true }).click();
    await page.getByText('Confirmar acción').waitFor({ timeout: 15000 });
    assert.equal(chatRequests.length, 1);
    assert.equal(confirmRequests.length, 0);

    // 4. Auto-expanding composer grows with multiline text and caps <= 164px
    const hSingle = await composer.evaluate((el) => el.getBoundingClientRect().height);
    await composer.fill('L1\nL2\nL3\nL4\nL5\nL6\nL7\nL8\nL9');
    await page.waitForTimeout(80);
    const hMulti = await composer.evaluate((el) => el.getBoundingClientRect().height);
    assert.ok(hMulti > hSingle, `Composer should expand (${hSingle} -> ${hMulti})`);
    assert.ok(hMulti <= 164, `Composer height should cap <= 164px (got ${hMulti})`);

    // 5. Preserve draft, attachment, reply, pending action without duplicate requests or auto-confirm
    // While pending confirmation is active, new sends are blocked in both modes while draft remains editable
    const draftText = 'Borrador persistente sin duplicados';
    assert.equal(await composer.isDisabled(), false, 'Draft textarea must stay editable while confirmation is pending');
    await composer.fill(draftText);
    const sendBtn = page.getByRole('button', { name: 'Enviar mensaje', exact: true });
    assert.equal(await sendBtn.isDisabled(), true, 'Send button must be disabled while confirmation is pending');
    await page.getByText('Confirma o cancela la acción pendiente antes de enviar otro mensaje.').first().waitFor();
    await composer.press('Enter');
    await page.waitForTimeout(80);
    assert.equal(chatRequests.length, 1, 'Pressing Enter during pending confirmation must not send');
    assert.equal(await composer.inputValue(), draftText, 'Draft must be preserved after blocked Enter');

    await page.locator('form input[type="file"]').setInputFiles({
      name: 'esquema.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    });
    await page.locator('[data-studio-attachments]').getByText('esquema.png').waitFor();

    // Collapse & restore History and Sources panels; clear must stay disabled while pending action is active
    const historyClearBtn = page.locator('[data-studio-history-panel]').getByRole('button', { name: 'Limpiar conversación', exact: true });
    assert.equal(await historyClearBtn.isDisabled(), true, 'History clear button must be disabled while pending confirmation is active');

    await page.locator('[data-studio-history-toggle]').click();
    assert.equal(await page.locator('[data-studio-history-panel]').count(), 0);
    const headerClearBtn = page.locator('header.studio-header').getByRole('button', { name: 'Limpiar conversación', exact: true });
    assert.equal(await headerClearBtn.isDisabled(), true, 'Header clear button must be disabled while pending confirmation is active');
    await page.locator('[data-studio-sources-toggle]').click();
    assert.equal(await page.locator('[data-studio-sources-panel]').count(), 0);
    await page.locator('[data-studio-history-toggle]').click();
    await page.locator('[data-studio-sources-toggle]').click();

    // Switching tool (Document / Audio) and uploading a new source must NOT discard pending confirmation or alter active context
    await page.locator('[data-studio-history-panel]').getByRole('button', { name: 'Documentos', exact: true }).click();
    const docComposer = page.getByLabel('Mensaje para la IA');
    await docComposer.fill('Consulta bloqueada en documentos');
    assert.equal(await sendBtn.isDisabled(), true, 'Send button must stay disabled in document mode while confirmation is pending');
    await docComposer.press('Enter');
    await page.waitForTimeout(60);
    assert.equal(chatRequests.length, 1, 'Document mode must not send while confirmation is pending');
    await page.getByRole('button', { name: 'Ver confirmación pendiente', exact: true }).click();
    await page.getByText('Confirmar acción').waitFor();

    await page.locator('[data-studio-sources-panel] input[type="file"]').setInputFiles({
      name: 'fuente-extra.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Contenido adicional mientras hay confirmación pendiente.'),
    });
    await page.locator('[data-studio-sources-panel]').getByText('fuente-extra.txt').waitFor();
    await page.getByText('Confirmar acción').waitFor();
    assert.equal(await page.getByText('Fuente activa: fuente-extra.txt').count(), 0, 'Uploading source during pending confirmation must not alter operation context');

    // Switch academic mode via composer dropdown
    await page.locator('[data-studio-mode-trigger]').click();
    await page.getByRole('menuitemradio', { name: 'Aprender paso a paso', exact: true }).click();

    // Switch density, interface style and reduced motion
    await page.evaluate(() => {
      document.documentElement.dataset.density = 'essential';
      document.documentElement.dataset.interfaceStyle = 'solid';
      document.documentElement.dataset.animations = 'reduced';
    });
    await page.waitForTimeout(80);

    assert.equal(chatRequests.length, 1, 'Toggling panels/modes/density must not duplicate requests');
    assert.equal(confirmRequests.length, 0, 'Toggling panels/modes/density must not auto-confirm actions');
    assert.equal(await composer.inputValue(), draftText, 'Draft must survive panel/mode/density changes');
    await page.locator('[data-studio-attachments]').getByText('esquema.png').waitFor();
    await page.getByText('He preparado la eliminación solicitada. Confirma si deseas continuar.').waitFor();
    await page.getByText('Confirmar acción').waitFor();

    await page.evaluate(() => {
      document.documentElement.dataset.density = 'detailed';
      document.documentElement.dataset.interfaceStyle = 'glass';
      document.documentElement.dataset.animations = 'standard';
    });

    // Explicit cancel of pending action re-enables sending with preserved draft
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.getByText('Acción cancelada por el usuario.').waitFor();
    assert.equal(confirmRequests.length, 1);
    assert.equal(confirmRequests[0].approve, false);
    assert.equal(await sendBtn.isDisabled(), false, 'Send button must re-enable after resolving confirmation');

    // 6. Send second message under "Aprender paso a paso" and verify academic mode context is sent
    await page.getByRole('button', { name: 'Quitar esquema.png' }).click();
    await composer.fill('Explícame la respiración celular');
    await page.getByRole('button', { name: 'Enviar mensaje', exact: true }).click();
    await page.getByText('Explicación paso a paso simulada correctamente.').waitFor();
    assert.equal(chatRequests.length, 2);
    assert.match(chatRequests[1].page_context_label || '', /Modo: Aprender paso a paso/);
    assert.match(chatRequests[1].page_context || '', /paso a paso/i);

    // 6b. Explicit clear confirmation: cancel preserves history (both History panel and Header), confirm clears once
    assert.equal(await historyClearBtn.isDisabled(), false, 'Clear button must re-enable after pending action resolves');
    await historyClearBtn.click();
    const clearDialog = page.getByRole('alertdialog', { name: 'Limpiar conversación' });
    await clearDialog.waitFor();
    await clearDialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await clearDialog.waitFor({ state: 'hidden' });
    assert.equal(clearDeleteCount, 0, 'Canceling clear must not call DELETE /assistant/messages');
    await page.getByText('Explicación paso a paso simulada correctamente.').waitFor();

    // Header clear button must also require explicit confirmation; Escape cancels safely
    await page.locator('[data-studio-history-toggle]').click();
    await headerClearBtn.click();
    await clearDialog.waitFor();
    await page.keyboard.press('Escape');
    await clearDialog.waitFor({ state: 'hidden' });
    assert.equal(clearDeleteCount, 0, 'Escape on header clear dialog must preserve history');
    await page.getByText('Explicación paso a paso simulada correctamente.').waitFor();

    // Confirming clear deletes history once and returns to welcome screen
    await headerClearBtn.click();
    await clearDialog.waitFor();
    await clearDialog.getByRole('button', { name: 'Sí, limpiar historial', exact: true }).click();
    await clearDialog.waitFor({ state: 'hidden' });
    assert.equal(clearDeleteCount, 1, 'Confirming clear must call DELETE /assistant/messages once');
    await page.locator('[data-studio-welcome]').waitFor();

    // 7. Legacy routes ?mode=audio and ?mode=document open cleanly
    await page.goto(WEB + '/studio?mode=audio');
    await page.getByRole('button', { name: 'Grabar clase', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Volver al chat tutor' }).waitFor();

    await page.goto(WEB + '/studio?mode=document');
    await page.locator('aside input[type=file]').waitFor({ state: 'attached' });
    assert.equal(await page.getByText('Resume este documento en 5 ideas.').count(), 0, 'Document suggestions must be removed');

    // 8. Global embedded assistant drawer (IAStudio embedded)
    await page.goto(WEB + '/settings');
    await page.waitForTimeout(300);
    await page.evaluate(() => window.dispatchEvent(new Event('autopilot:open-ai')));
    const embeddedDialog = page.getByRole('dialog', { name: 'IA Studio', exact: true });
    await embeddedDialog.waitFor();
    assert.equal(await embeddedDialog.locator('[data-studio-history-panel]').count(), 0, 'Embedded drawer keeps side panels collapsed by default');
    await embeddedDialog.getByRole('button', { name: 'Cerrar IA Studio', exact: true }).click();
    await embeddedDialog.waitFor({ state: 'hidden' });

    // 9. Mobile 390x844: zero overflow, Cookie clearance, overlay Tab trap + Escape focus return
    const mobile = await createSession({ width: 390, height: 844 });
    mobileCtx = mobile.context;
    const mp = mobile.page;
    const mobileHistory = [];
    await mp.route('**/api/v1/assistant/messages?*', route => route.fulfill({ json: mobileHistory }));
    await mp.goto(WEB + '/studio');
    await mp.locator('[data-studio-welcome]').waitFor({ timeout: 30000 });

    const overflow = await mp.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    assert.ok(overflow <= 1, `Mobile 390px horizontal overflow: ${overflow}px`);

    const send = mp.getByRole('button', { name: 'Enviar mensaje', exact: true });
    const cookie = mp.getByRole('button', { name: 'Abrir Cookie, tu asistente de IA', exact: true });
    await send.waitFor();
    await cookie.waitFor();
    const sendBox = await send.boundingBox();
    const cookieBox = await cookie.boundingBox();
    const brandBox = await mp.locator('header').getByText('Atlantium', { exact: true }).boundingBox();
    const modeBox = await mp.locator('[data-studio-mode-trigger]').boundingBox();
    const micBox = await mp.getByRole('button', { name: 'Dictar mensaje', exact: true }).boundingBox();
    assert.ok(sendBox && cookieBox && brandBox && modeBox && micBox);
    assert.equal(boxesOverlap(brandBox, cookieBox), false, 'Cookie must not overlap the brand');
    assert.equal(boxesOverlap(sendBox, cookieBox), false, 'Send and Cookie must not overlap on 390px');
    assert.equal(boxesOverlap(modeBox, micBox), false, 'Mode selector must not overlap microphone button on 390px');

    const mobileMessage = 'Resume la respiración celular';
    const mobileReply = 'Respuesta de prueba móvil';
    await mp.route('**/api/v1/assistant/chat', route => {
      const createdAt = new Date().toISOString();
      mobileHistory.push(
        { id: 'mobile-user', role: 'user', content: route.request().postDataJSON().message, source: null, document_id: null, created_at: createdAt },
        { id: 'mobile-assistant', role: 'assistant', content: mobileReply, source: 'ai', document_id: null, created_at: createdAt },
      );
      return route.fulfill({
        json: { reply: mobileReply, source: 'ai', document_id: null, created_at: createdAt, pending_action: null },
      });
    });
    await mp.getByLabel('Mensaje para la IA').fill(mobileMessage);
    const [submission] = await Promise.all([
      mp.waitForRequest(request => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/assistant/chat'),
      send.click(),
    ]);
    assert.equal(submission.postDataJSON().message, mobileMessage);
    await mp.getByText(mobileReply, { exact: true }).waitFor();

    const cookieDialog = mp.getByRole('dialog', { name: 'Panel de IA' });
    await cookie.click();
    await cookieDialog.waitFor();
    assert.equal(await cookieDialog.getAttribute('aria-modal'), 'true');
    await mp.waitForFunction(() => Boolean(document.activeElement?.closest('[data-cookie-ai-dialog]')));
    await mp.keyboard.press('Escape');
    await cookieDialog.waitFor({ state: 'hidden' });
    assert.equal(await cookie.evaluate(button => button === document.activeElement), true, 'Cookie must regain focus');
    await mp.keyboard.press('Enter');
    await cookieDialog.waitFor();
    await mp.keyboard.press('Escape');
    await cookieDialog.waitFor({ state: 'hidden' });
    assert.equal(await cookie.evaluate(button => button === document.activeElement), true, 'Cookie must regain keyboard focus');

    // Open Sources overlay, test Tab trap and Escape focus return
    await mp.locator('[data-studio-sources-toggle]').click();
    const mSources = mp.locator('[data-studio-sources-panel]');
    await mSources.waitFor();
    for (let i = 0; i < 8; i += 1) {
      await mp.keyboard.press('Tab');
      const inside = await mp.evaluate(() => Boolean(document.activeElement?.closest('[data-studio-sources-panel]')));
      assert.equal(inside, true, `Tab step ${i} escaped mobile sources overlay`);
    }
    await mp.keyboard.press('Escape');
    assert.equal(await mSources.count(), 0, 'Escape should close mobile sources overlay');
    assert.equal(
      await mp.evaluate(() => document.activeElement?.hasAttribute('data-studio-sources-toggle')),
      true,
      'Escape should return focus to Sources toggle',
    );

    if (output) {
      await mp.screenshot({ path: path.join(output, 'studio-mobile-390.png') });
    }

    assert.equal(errors.length, 0, errors.join('\n'));
    return {
      result: 'passed',
      checks: [
        'sober workspace without aurora or suggestion cards',
        '6 approved academic modes + Cookie integration',
        'collapsible History and Sources panels',
        'auto-expanding composer with max-height cap',
        'panel/mode/density toggles preserve draft/attachments/replies without duplicate requests or auto-confirm',
        'academic mode context payload sent cleanly',
        'legacy ?mode=audio and ?mode=document routes preserved',
        'embedded global assistant drawer verified',
        'mobile 390px Cookie clearance + overlay Tab trap + Escape focus return',
      ],
    };
  } finally {
    await desktop.context.close().catch(() => {});
    if (mobileCtx) await mobileCtx.close().catch(() => {});
  }
}

module.exports = { verifyStudioRedesign };

if (require.main === module) {
  (async () => {
    const browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
      headless: true,
    });
    try {
      const report = await verifyStudioRedesign(browser, {
        API: DEFAULT_API,
        WEB: DEFAULT_WEB,
        output: process.env.STUDIO_TEST_OUTPUT,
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
