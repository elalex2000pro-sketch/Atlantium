/* Route safety net. Real browser + isolated REST/WS; no external credentials.
 * npm run test:smoke starts owned servers (never reuses a running API).
 * --no-start uses explicitly started isolated servers; API health must match.
 * SMOKE_WEB_MODE=start needs a prior build with NEXT_PUBLIC_API_URL=the test API.
 */
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const API = process.env.SMOKE_API || 'http://127.0.0.1:8000';
const WEB = process.env.SMOKE_WEB || 'http://localhost:3000';
const FRONTEND = path.resolve(__dirname, '..');
const ROOT = path.resolve(FRONTEND, '..');
const servers = [];
let browser;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 90000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await sleep(200); }
  throw new Error('Timeout: ' + label);
}
async function freePort(url) {
  const port = Number(new URL(url).port || 80);
  await new Promise((resolve, reject) => {
    const probe = net.createServer(); probe.once('error', () => reject(new Error(`Port ${port} occupied; smoke refuses to use or stop another server. Use --no-start only with the isolated API.`)));
    probe.listen(port, () => probe.close(resolve));
  });
}
function start(command, args, cwd, env) {
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  const entry = { child, log: '' }; servers.push(entry);
  const collect = data => { entry.log = (entry.log + data).slice(-12000); };
  child.stdout.on('data', collect); child.stderr.on('data', collect);
  child.on('error', error => collect(error.message));
  return entry;
}
async function request(route, token, method = 'GET', data) {
  const result = await fetch(API + '/api/v1' + route, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' }, ...(data ? { body: JSON.stringify(data) } : {}) });
  assert.ok(result.ok, `${route}: ${result.status} ${result.ok ? '' : await result.text()}`);
  return result.status === 204 ? null : result.json();
}
function pdfFixture() {
  const stream = 'BT /F1 18 Tf 40 140 Td (Smoke reader fixture) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let value = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, index) => { offsets.push(Buffer.byteLength(value)); value += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(value); value += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(value);
}
async function main() {
  execFileSync(process.execPath, ['--test', path.join(__dirname, 'task-delivery.test.cjs')], { stdio: 'inherit' });
  execFileSync(process.execPath, ['--test', path.join(__dirname, 'task-snooze.test.cjs')], { stdio: 'inherit' });
  execFileSync(process.execPath, ['--test', path.join(__dirname, 'cookie-levels.test.cjs')], { stdio: 'inherit' });
  const output = process.env.SMOKE_OUTPUT || await fs.mkdtemp(path.join(os.tmpdir(), 'academic-smoke-'));
  await fs.mkdir(output, { recursive: true });
  console.log('Smoke artifacts: ' + output);
  if (!process.argv.includes('--no-start')) {
    assert.ok(['localhost', '127.0.0.1'].includes(new URL(API).hostname) && ['localhost', '127.0.0.1'].includes(new URL(WEB).hostname), 'Owned servers must be local');
    await freePort(API); await freePort(WEB);
    const localPython = path.join(ROOT, '.venv311', 'Scripts', 'python.exe');
    const python = process.env.SMOKE_PYTHON || (process.platform === 'win32' ? localPython : 'python3');
    const apiServer = start(python, ['-m', 'uvicorn', 'chat_test_server:app', '--app-dir', 'tests', '--host', '0.0.0.0', '--port', new URL(API).port], path.join(ROOT, 'backend'), { AUTOPILOT_TEST_DIR: path.join(output, 'database'), AI_ENABLED: 'false' });
    await until(async () => { if (apiServer.child.exitCode !== null) throw new Error(apiServer.log); try { return (await fetch(API + '/health')).ok; } catch { return false; } }, 'API startup');
    const mode = process.env.SMOKE_WEB_MODE || 'dev';
    assert.ok(['start', 'dev'].includes(mode));
    start(process.execPath, [require.resolve('next/dist/bin/next'), mode, '-p', new URL(WEB).port], FRONTEND, { NEXT_PUBLIC_API_URL: API, NEXT_TELEMETRY_DISABLED: '1' });
    await until(async () => { try { return (await fetch(WEB + '/login')).ok; } catch { return false; } }, 'web startup', 180000);
  }
  assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test', 'Never run against production');
  const channel = process.env.SMOKE_BROWSER_CHANNEL || 'chrome';
  browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'], ...(channel === 'chromium' ? {} : { channel }) });
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await guest.goto(WEB + '/login');
  const guestCookie = guest.getByRole('button', { name: 'Abrir Cookie, tu asistente de IA' });
  await guest.getByRole('tab', { name: 'Crear cuenta', exact: true }).click();
  assert.equal(await guestCookie.count(), 0);
  await guest.getByRole('tab', { name: 'Entrar', exact: true }).click();
  assert.equal(await guestCookie.count(), 0);
  await guest.close();
  if (process.argv.includes('--focus-only')) {
    await require('./shared-focus-timer-e2e.cjs').verifySharedFocusTimer(browser, { WEB, request });
    console.log('PASS shared focus timer: panel, Enfoque, one save and one XP award');
    await require('./focus-redesign-e2e.cjs').verifyFocusRedesign(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Modo Enfoque: Habitual/Inmersivo, audio único, densidades, Fullscreen y movimiento reducido');
    return;
  }
  if (process.argv.includes('--library-only')) {
    await require('./library-e2e.cjs').verifyLibrary(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Biblioteca: importación múltiple, categorías sin mutar updatedAt, filtros, lista/cuadrícula y recientes persistentes, offline y densidades');
    return;
  }
  if (process.argv.includes('--reader-only')) {
    await require('./reader-e2e.cjs').verifyReader(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Lector PDF: anotaciones, navegación, guardado, temas, Cookie y PDF de 240 páginas');
    return;
  }
  if (process.argv.includes('--documents-only')) {
    await require('./documents-e2e.cjs').verifyDocuments(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Documentos: explorador, barras plegables sin remontar editor, recuperación, carpetas, duplicación, exportación y densidades');
    return;
  }
  if (process.argv.includes('--review-only')) {
    await require('./review-redesign-e2e.cjs').verifyReviewRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Repaso: espacio Fuentes/Chat/Studio plegable, tarjetas SM-2, atajos, minijuegos sin XP duplicada, exámenes, densidades y movimiento reducido');
    return;
  }
  if (process.argv.includes('--classes-only')) {
    await require('./classes-redesign-e2e.cjs').verifyClassesRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Aulas: tarjetas uniformes, creación/incorporación, navegación lateral expandible, permisos propietario/miembro, Novedades, Trabajo, Calendario, Materiales, Personas y densidades');
    return;
  }
  if (process.argv.includes('--chat-only')) {
    await require('./chat-redesign-e2e.cjs').verifyChatRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Chat: tiempo real, adjuntos, reenvío, paginación, compositor expandible, panel plegable, móvil 390px y teclado');
    return;
  }
  if (process.argv.includes('--studio-redesign-only')) {
    await require('./studio-redesign-e2e.cjs').verifyStudioRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS IA Studio: paneles plegables, 6 modos, compositor expandible, sin duplicados ni autoconfirmación, drawer embebido y móvil 390px');
    return;
  }
  await require('./interface-style-e2e.cjs').verifyInterfaceStyle(browser, { WEB, request });
  console.log('PASS appearance: onboarding, selector and persistence');
  if (process.argv.includes('--appearance-only')) return;
  await require('./settings-e2e.cjs').verifySettings(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Ajustes: categorías, búsqueda, teclado, preferencias y movimiento');
  if (process.argv.includes('--settings-only')) return;
  await require('./dashboard-e2e.cjs').verifyDashboard(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Dashboard: distribución fija, densidades, 390/1024/1280/1440 px, próxima tarea en su fila y movimiento reducido');
  if (process.argv.includes('--dashboard-only')) return;
  await require('./continue-reading-e2e.cjs').verifyContinueReading(browser, { WEB, request });
  console.log('PASS Continuar leyendo: biblioteca local, última apertura, restauración de página y libros no disponibles');
  if (process.argv.includes('--continue-only')) return;
  const cookieMotionOnly = process.argv.includes('--cookie-motion-only');
  if (!cookieMotionOnly) {
    execFileSync(process.execPath, [path.join(__dirname, 'sidebar-e2e.cjs')], { stdio: 'inherit', windowsHide: true, env: { ...process.env, SMOKE_API: API, SMOKE_WEB: WEB, REDESIGN_OUTPUT: path.join(output, 'sidebar') } });
  }
  const { access_token: token } = await request('/auth/register', null, 'POST', { email: `smoke-${Date.now()}@example.com`, password: 'SmokeRouteTest123', full_name: 'Usuario de humo' });
  const user = await request('/auth/me', token);
  await require('./cookie-motion-e2e.cjs').verifyCookieMotion(browser, { WEB, token, user, output });
  if (cookieMotionOnly) return;
  const group = await request('/classes', token, 'POST', { name: 'Clase de humo' });
  const office = await request('/office/documents', token, 'POST', { title: 'Documento de humo', content: '<h1>Documento de humo</h1><p>Contenido persistente.</p>' });
  await request('/notebooks', token, 'POST', { title: 'Cuaderno de humo' });
  if (process.argv.includes('--deliveries-only')) {
    for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
      await require('./task-delivery-e2e.cjs').verifyTaskDeliveries(browser, { API, WEB, output, viewport });
    }
    return;
  }
  if (process.argv.includes('--snooze-only')) {
    for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) await require('./task-snooze-e2e.cjs').verifyTaskSnooze(browser, { API, WEB, output, viewport });
    return;
  }
  if (process.argv.includes('--grades-only')) {
    for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) await require('./grade-groups-e2e.cjs').verifyGradeGroups(browser, { API, WEB, output, viewport });
    return;
  }
  if (process.argv.includes('--academics-only')) {
    for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) await require('./grade-groups-e2e.cjs').verifyGradeGroups(browser, { API, WEB, output, viewport });
    await require('./academics-redesign-e2e.cjs').verifyAcademicsRedesign(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Académico: modales con focus trap, densidades, estado neutro, ordenación y sincronización');
    return;
  }
  await require('./academics-redesign-e2e.cjs').verifyAcademicsRedesign(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Académico: modales con focus trap, densidades, estado neutro, ordenación y sincronización');
  await require('./shared-focus-timer-e2e.cjs').verifySharedFocusTimer(browser, { WEB, request });
  console.log('PASS shared focus timer: panel, Enfoque, one save and one XP award');
  await require('./focus-redesign-e2e.cjs').verifyFocusRedesign(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Modo Enfoque: Habitual/Inmersivo, audio único, densidades, Fullscreen y movimiento reducido');
  await require('./library-e2e.cjs').verifyLibrary(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Biblioteca: importación múltiple, categorías sin mutar updatedAt, filtros, lista/cuadrícula y recientes persistentes, offline y densidades');
  await require('./reader-e2e.cjs').verifyReader(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Lector PDF: anotaciones, navegación, guardado, temas, Cookie y PDF de 240 páginas');
  await require('./documents-canvas-e2e.cjs').verifyDocumentsCanvas(browser, { WEB, token, user });
  console.log('PASS Documents: delayed canvas creation, one board per click');
  await require('./documents-e2e.cjs').verifyDocuments(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Documentos: explorador, barras plegables sin remontar editor, recuperación, carpetas, duplicación, exportación y densidades');
  await require('./review-redesign-e2e.cjs').verifyReviewRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Repaso: espacio Fuentes/Chat/Studio plegable, tarjetas SM-2, atajos, minijuegos sin XP duplicada, exámenes, densidades y movimiento reducido');
  await require('./classes-redesign-e2e.cjs').verifyClassesRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Aulas: tarjetas uniformes, creación/incorporación, navegación lateral expandible, permisos propietario/miembro, Novedades, Trabajo, Calendario, Materiales, Personas y densidades');
  await require('./chat-redesign-e2e.cjs').verifyChatRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS Chat: tiempo real, adjuntos, reenvío, paginación, compositor expandible, panel plegable, móvil 390px y teclado');
  await require('./studio-redesign-e2e.cjs').verifyStudioRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
  console.log('PASS IA Studio: paneles plegables, 6 modos, compositor expandible, sin duplicados ni autoconfirmación, drawer embebido y móvil 390px');
  if (process.env.SMOKE_WEB_MODE === 'start') {
    await require('./pwa-e2e.cjs').verifyPwa(browser, { WEB, API, token, user, office, output, pdfFixture });
  }
  const reports = [];
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', permissions: ['microphone'], reducedMotion: 'no-preference' });
    await context.addInitScript(({ token, user }) => { localStorage.setItem('autopilot_token', token); localStorage.setItem('autopilot_user', JSON.stringify(user)); localStorage.setItem('hasCompletedOnboarding_v1', 'true'); sessionStorage.setItem(`atlantium:cookie-welcome:${user.id}`, '1'); }, { token, user });
    const page = await context.newPage(); const errors = []; let current = 'startup';
    function watchErrors(view) {
      view.on('console', message => { if (message.type() === 'error') errors.push(`${current}: console ${message.text()}`); });
      view.on('pageerror', error => errors.push(`${current}: ${error.message}`));
    }
    watchErrors(page);
    async function assertView(view, route, expected = route) {
      await view.waitForURL(url => url.pathname + url.search === expected, { timeout: 30000 });
      await view.waitForFunction(() => {
        const main = document.querySelector('.pdf-reader') || document.querySelector('main');
        if (!main) return false; const text = main.textContent.trim(); const box = main.getBoundingClientRect();
        return box.width > 100 && box.height > 50 && text.length > 35 && main.querySelector('button,input,a,[contenteditable="true"]') && !/^Cargando[^.]*[.¡…]*$/.test(text);
      }, undefined, { timeout: 60000 });
      if (route.startsWith('/office/')) await view.locator('.ck-editor__editable_root').waitFor({ timeout: 60000 });
    }
    async function assertNoFallback(view, route) {
      const content = await view.locator('.pdf-reader, main').first().innerText();
      assert.ok(!/Algo ha fallado|Algo salió mal|Application error|No se pudo mostrar|Este PDF no está guardado/.test(content), route + ': error fallback');
    }
    async function visit(route, expected = route) {
      current = route; const before = errors.length;
      const response = await page.goto(WEB + route, { waitUntil: 'domcontentloaded', timeout: 90000 });
      assert.ok(response && response.ok(), `${route}: HTTP ${response?.status()}`);
      assert.match(await page.title(), /Atlantium/, route + ': nombre visible');
      await assertView(page, route, expected);
      await page.waitForTimeout(800);
      await assertNoFallback(page, route);
      assert.deepEqual(errors.slice(before), [], route + ': browser errors');
      reports.push({ viewport: viewport.width, route, ok: true }); console.log(`PASS ${viewport.width} ${route}`);
    }
    try {
      if (!process.argv.includes('--studio-only')) {
      for (const route of ['/', '/planner', '/calendar', '/schedule', '/academics', '/classes', `/classes/${group.id}`, '/chat', '/review', '/notebooks', '/documents', '/office', `/office/${office.id}`, '/focus', '/settings', '/files', '/studio', '/studio?mode=audio', '/studio?mode=document', '/library']) await visit(route);
      await visit('/documents');
      const documentsCookie = page.getByRole('button', { name: 'Abrir Cookie, tu asistente de IA' });
      await documentsCookie.waitFor();
      await page.getByRole('button', { name: 'Nuevo', exact: true }).click();
      const documentsDialog = page.getByRole('dialog', { name: '¿Qué quieres crear?' });
      await documentsDialog.waitFor();
      assert.equal(await documentsCookie.isVisible(), false);
      await documentsDialog.getByRole('button', { name: 'Cerrar' }).click();
      await documentsCookie.waitFor();
      reports.push(await require('./task-delivery-e2e.cjs').verifyTaskDeliveries(browser, { API, WEB, output, viewport }));
      await require('./task-snooze-e2e.cjs').verifyTaskSnooze(browser, { API, WEB, output, viewport });
      await require('./grade-groups-e2e.cjs').verifyGradeGroups(browser, { API, WEB, output, viewport });
      // The reader is local IndexedDB, not /books. Import an actual PDF through its UI.
      await visit('/library');
      await page.locator('input[type=file]').setInputFiles({ name: 'smoke-reader.pdf', mimeType: 'application/pdf', buffer: pdfFixture() });
      const link = page.locator('a[href^="/library/"]:visible').first(); await link.waitFor({ timeout: 30000 });
      const reader = await link.getAttribute('href'); current = reader; const beforeReader = errors.length;
      // Navegar por el enlace evita cancelar su precarga con un page.goto simultáneo.
      await Promise.all([page.waitForURL(url => url.pathname === reader), link.click()]);
      await assertView(page, reader);
      await page.locator('.pdf-reader canvas').first().waitFor({ timeout: 30000 });
      await assertNoFallback(page, reader);
      assert.deepEqual(errors.slice(beforeReader), [], reader + ': browser errors');
      // La apertura directa comparte IndexedDB y sesión, sin abandonar la página anterior.
      const directReader = await context.newPage();
      watchErrors(directReader);
      const response = await directReader.goto(WEB + reader, { waitUntil: 'domcontentloaded', timeout: 90000 });
      assert.ok(response && response.ok(), `${reader}: HTTP ${response?.status()}`);
      await assertView(directReader, reader);
      await directReader.locator('.pdf-reader canvas').first().waitFor({ timeout: 30000 });
      const readerCookie = directReader.getByRole('button', { name: 'Abrir Cookie, tu asistente de IA' });
      assert.ok(await readerCookie.isVisible());
      const readerCookieBounds = await readerCookie.boundingBox();
      const readerAi = directReader.getByRole('button', { name: 'Preguntar a la IA sobre esta página' });
      const readerAiBounds = await readerAi.boundingBox();
      assert.ok(readerAiBounds.y + readerAiBounds.height < readerCookieBounds.y);
      if (viewport.width === 390) {
        assert.ok(await directReader.getByRole('button', { name: 'Abrir panel de IA', exact: true }).isVisible());
      }
      await assertNoFallback(directReader, reader);
      assert.deepEqual(errors.slice(beforeReader), [], reader + ': browser errors');
      reports.push({ viewport: viewport.width, route: reader, ok: true, linked: true, direct: true });
      console.log(`PASS ${viewport.width} ${reader} (link and direct)`);
      for (const [route, target] of [['/assistant', '/studio?mode=chat'], ['/transcribe', '/studio?mode=audio'], ['/subjects', '/academics'], ['/exams', '/academics']]) await visit(route, target);
      }
      await request('/assistant/profile', token, 'PUT', { provider: 'gemini', api_key: '' });
      await visit('/planner');
      await page.locator('main').evaluate(element => { element.dataset.aiSmoke = 'preserved'; });
      const quickTrigger = page.getByRole('button', { name: 'Abrir Cookie, tu asistente de IA', exact: true });
      const orb = quickTrigger.locator('[data-cookie-orb]');
      const assertCookieStill = () => orb.evaluate(async element => {
        const start = performance.now();
        while (performance.now() - start < 600) {
          const transform = getComputedStyle(element).transform;
          if (transform !== 'none' && transform !== 'matrix(1, 0, 0, 1, 0, 0)') {
            throw new Error('Cookie no mantuvo la posición y escala de reposo');
          }
          await new Promise(resolve => requestAnimationFrame(resolve));
        }
      });
      await quickTrigger.waitFor();
      const bounds = await quickTrigger.boundingBox();
      assert.ok(bounds);
      const mobileNav = page.locator('[data-mobile-nav]');
      if (await mobileNav.isVisible()) {
        const mobileHeader = page.locator('header').filter({ has: quickTrigger });
        const headerBounds = await mobileHeader.boundingBox();
        assert.ok(headerBounds, 'Cookie must be in the mobile header');
        assert.ok(
          bounds.x >= headerBounds.x && bounds.x + bounds.width <= headerBounds.x + headerBounds.width &&
          bounds.y >= headerBounds.y && bounds.y + bounds.height <= headerBounds.y + headerBounds.height,
          'Cookie must fit inside the mobile header',
        );
        assert.ok(bounds.y + bounds.height <= (await mobileNav.boundingBox()).y);
      } else {
        assert.ok(bounds.x > viewport.width / 2 && bounds.y > viewport.height / 2);
        assert.equal(await quickTrigger.evaluate(element => getComputedStyle(element).position), 'fixed');
        assert.ok(viewport.height - bounds.y - bounds.height <= 24);
      }
      await assertCookieStill();
      if (process.env.SMOKE_OUTPUT) await page.screenshot({ path: path.join(output, `cookie-${viewport.width}.png`) });
      await page.keyboard.press('Tab');
      await quickTrigger.focus();
      assert.equal(await quickTrigger.evaluate(element => getComputedStyle(element).outlineStyle), 'solid');
      await page.keyboard.press('Enter');
      const quickPanel = page.getByRole('dialog', { name: 'Panel de IA', exact: true });
      const cookieOptions = quickPanel.getByLabel('Opciones de Cookie', { exact: true });
      const cookieContext = quickPanel.locator('summary').filter({ hasText: /^Contexto$/ });
      const cookieConsent = quickPanel.getByRole('checkbox', { name: 'Autorizo el envío del contenido revisado a este destino.' });
      await quickPanel.getByRole('textbox', { name: 'Mensaje para la IA' }).waitFor();
      const quickMessage = quickPanel.getByRole('textbox', { name: 'Mensaje para la IA' });
      assert.equal(await quickMessage.evaluate(element => document.activeElement === element), true);
      assert.equal(await quickPanel.getByText('Proveedor: Gemini', { exact: true }).isVisible(), false);
      await cookieOptions.click();
      await quickPanel.getByText('Proveedor: Gemini', { exact: true }).waitFor();
      assert.equal(await quickTrigger.isVisible(), false);
      await quickPanel.getByText('Falta tu clave de IA en Ajustes', { exact: false }).waitFor();
      assert.equal(await quickPanel.getByRole('link', { name: 'Abrir Ajustes de IA' }).getAttribute('href'), '/settings?tab=integrations');
      assert.ok(await quickPanel.getByRole('button', { name: 'Enviar mensaje' }).isDisabled());
      await page.keyboard.press('Escape');
      await quickPanel.waitFor({ state: 'hidden' });
      assert.equal(await quickTrigger.evaluate(element => document.activeElement === element), true);
      assert.equal(await page.locator('main').getAttribute('data-ai-smoke'), 'preserved');
      await request('/assistant/profile', token, 'PUT', { provider: 'gemini', api_key: 'clave-simulada' });
      let quickRequest;
      let quickSends = 0;
      await page.route('**/api/v1/assistant/panel/chat', route => {
        quickRequest = route.request().postDataJSON();
        if (++quickSends === 2) return route.fulfill({ status: 409, json: { detail: 'La revisión ha caducado.' } });
        return route.fulfill({ json: { reply: 'Respuesta del panel simulado', source: 'ai', created_at: new Date().toISOString() } });
      });
      await page.keyboard.press('Space');
      await quickPanel.getByText('¿En qué puedo ayudarte?', { exact: true }).waitFor();
      await quickPanel.getByText('Tu asistente académico', { exact: true }).waitFor();
      const suggestion = quickPanel.getByRole('button', { name: '¿Qué tengo mañana?' });
      assert.equal(await suggestion.isVisible(), false);
      if (process.env.SMOKE_OUTPUT) await page.screenshot({ path: path.join(output, `cookie-saludo-${viewport.width}.png`) });
      await cookieContext.click();
      assert.equal(await quickPanel.getByRole('checkbox', { name: 'Mensajes anteriores de esta conversación' }).isChecked(), true);
      assert.equal(await quickPanel.getByRole('checkbox', { name: 'Tareas pendientes' }).isChecked(), false);
      await cookieOptions.click();
      await quickPanel.getByText('Proveedor: Gemini', { exact: true }).waitFor();
      await quickPanel.locator('summary').filter({ hasText: /^Sugerencias$/ }).click();
      await suggestion.click();
      const sendCookie = quickPanel.getByRole('button', { name: 'Enviar mensaje' });
      const reviewCookie = quickPanel.getByRole('button', { name: 'Revisar envío' });
      await quickPanel.getByRole('heading', { name: 'Revisión del envío' }).waitFor();
      await quickPanel.getByText(/Destino: Gemini · Modelo: .+/).waitFor();
      await quickPanel.locator('pre').filter({ hasText: '¿Qué tengo mañana?' }).waitFor();
      assert.equal(await quickMessage.inputValue(), '¿Qué tengo mañana?');
      assert.ok(await sendCookie.isDisabled());
      assert.equal(quickRequest, undefined);
      await cookieConsent.check();
      assert.ok(await sendCookie.isEnabled());
      await cookieContext.click();
      assert.equal(await quickPanel.getByRole('group', { name: 'Contexto del envío' }).getByRole('checkbox', { checked: true }).count(), 2);
      assert.ok(await quickPanel.getByRole('checkbox', { name: 'Horario y disponibilidad' }).isChecked());
      await quickPanel.getByRole('checkbox', { name: 'Tareas pendientes' }).uncheck();
      assert.ok(await sendCookie.isDisabled());
      await cookieContext.click();

      const chooser = page.waitForEvent('filechooser');
      await quickPanel.getByRole('button', { name: 'Adjuntar imágenes' }).click();
      await (await chooser).setFiles({
        name: 'cookie.png', mimeType: 'image/png',
        buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aA3sAAAAASUVORK5CYII=', 'base64'),
      });
      await quickPanel.getByText('cookie.png', { exact: true }).waitFor();
      await reviewCookie.click();
      await quickPanel.getByRole('img', { name: 'Imagen 1 que se enviará' }).waitFor();
      assert.ok(await sendCookie.isDisabled());
      assert.equal(quickRequest, undefined);
      await cookieConsent.check();
      await sendCookie.click();
      await quickPanel.getByText('Respuesta del panel simulado', { exact: true }).waitFor();
      assert.equal(await quickPanel.getByText('¿En qué puedo ayudarte?', { exact: true }).count(), 0);
      assert.match(quickRequest.approval, /^\d+\.[0-9a-f]{64}$/);
      assert.deepEqual(quickRequest.context.selected, ['schedule', 'attachments']);
      assert.equal(quickRequest.context.attachments[0].name, 'cookie.png');
      assert.equal(quickRequest.context.attachments[0].mime_type, 'image/png');
      assert.equal(quickRequest.message, '¿Qué tengo mañana?');
      assert.equal(quickRequest.provider, 'gemini');
      if (process.env.SMOKE_OUTPUT) await page.screenshot({ path: path.join(output, `cookie-conversacion-${viewport.width}.png`) });

      await quickMessage.fill('¿Y después?');
      await cookieContext.click();
      await quickPanel.getByRole('checkbox', { name: 'Adjuntos', exact: true }).uncheck();
      await quickPanel.getByRole('checkbox', { name: 'Mensajes anteriores de esta conversación' }).check();
      await reviewCookie.click();
      await quickPanel.locator('pre').filter({ hasText: 'Respuesta del panel simulado' }).waitFor();
      await cookieConsent.check();
      const beforeConflict = errors.length;
      const conflict = page.waitForResponse(response =>
        response.url().endsWith('/api/v1/assistant/panel/chat') && response.status() === 409);
      await sendCookie.click();
      await conflict;
      await quickPanel.getByRole('alert').getByText('La revisión ha caducado.').waitFor();
      // El 409 simulado genera un diagnóstico de red esperado en Chromium.
      const conflictLog = errors.findIndex((entry, index) => index >= beforeConflict &&
        entry === '/planner: console Failed to load resource: the server responded with a status of 409 (Conflict)');
      if (conflictLog !== -1) errors.splice(conflictLog, 1);
      assert.ok(await sendCookie.isDisabled());
      assert.equal(quickSends, 2);
      await quickPanel.getByRole('button', { name: 'Cerrar panel de IA' }).click();
      await quickPanel.waitFor({ state: 'hidden' });
      assert.equal(new URL(page.url()).pathname, '/planner');
      assert.equal(await page.locator('main').getAttribute('data-ai-smoke'), 'preserved');
      const taskTitle = `Tarea para Cookie ${viewport.width}`;
      // La API SQLite del smoke devuelve la fecha sin zona. El mediodía de
      // mañana evita que el Planificador descarte la tarea por vencida de noche.
      const taskDue = await page.evaluate(() => {
        const today = new Date();
        return new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + 1, 12)).toISOString();
      });
      await request('/tasks', token, 'POST', { title: taskTitle, due_at: taskDue });
      await visit('/planner');
      await page.getByRole('button', { name: 'Día', exact: true }).click();
      await page.getByRole('button', { name: 'Periodo siguiente', exact: true }).click();
      const taskCard = page.getByRole('button', { name: `Editar ${taskTitle}`, exact: true }).locator('..');
      await taskCard.getByRole('button', { name: 'Preguntar a Cookie' }).click();
      await quickPanel.locator('pre').filter({ hasText: taskTitle }).waitFor();
      await cookieContext.click();
      assert.ok(await quickPanel.getByRole('checkbox', { name: 'Tarea seleccionada' }).isChecked());
      assert.ok(await quickPanel.getByRole('button', { name: 'Enviar mensaje' }).isDisabled());
      await page.keyboard.press('Escape');
      await quickPanel.waitFor({ state: 'hidden' });
      const fileForm = new FormData();
      fileForm.append('file', new Blob(['Texto de prueba para Cookie.'], { type: 'text/plain' }), `cookie-${viewport.width}.txt`);
      const upload = await fetch(API + '/api/v1/files', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fileForm });
      assert.equal(upload.status, 201);
      await visit('/files');
      const fileCard = page.getByText(`cookie-${viewport.width}.txt`, { exact: true }).locator('../..');
      await fileCard.getByRole('button', { name: 'Preguntar a Cookie' }).click();
      await quickPanel.locator('pre').filter({ hasText: 'Texto de prueba para Cookie.' }).waitFor();
      await cookieContext.click();
      assert.ok(await quickPanel.getByRole('checkbox', { name: 'Documento o PDF abierto' }).isChecked());
      await cookieContext.click();
      assert.ok(await quickPanel.getByRole('button', { name: 'Enviar mensaje' }).isDisabled());
      if (process.env.SMOKE_OUTPUT) await page.screenshot({ path: path.join(output, `cookie-panel-${viewport.width}.png`) });
      await page.keyboard.press('Escape');
      await quickPanel.waitFor({ state: 'hidden' });
      await page.unroute('**/api/v1/assistant/panel/chat');
      await visit('/planner');
      await request('/assistant/profile', token, 'PUT', { provider: 'gemini', api_key: '' });
      await page.evaluate(() => {
        const key = 'academic-autopilot-preferences';
        localStorage.setItem(key, JSON.stringify({
          ...JSON.parse(localStorage.getItem(key) ?? '{}'),
          animationLevel: 'reduced',
        }));
      });
      await page.reload();
      await page.waitForFunction(() => document.documentElement.dataset.animations === 'reduced');
      await assertCookieStill();
      await quickTrigger.click();
      await quickMessage.waitFor();
      assert.equal(await quickMessage.evaluate(element => document.activeElement === element), true);
      await cookieOptions.click();
      await quickPanel.getByText('Proveedor: Gemini', { exact: true }).waitFor();
      await quickPanel.getByRole('button', { name: 'Cerrar panel de IA' }).click();
      await quickPanel.waitFor({ state: 'hidden' });
      await page.evaluate(() => {
        const key = 'academic-autopilot-preferences';
        localStorage.setItem(key, JSON.stringify({
          ...JSON.parse(localStorage.getItem(key) ?? '{}'),
          animationLevel: 'standard',
        }));
      });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.reload();
      await page.waitForFunction(() => document.documentElement.dataset.animations === 'standard');
      await assertCookieStill();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      console.log(`PASS ${viewport.width} panel de IA: proveedor, clave, texto y pantalla conservada`);

      // Persist the model through the real test API; simulate provider replies only.
      await request('/assistant/profile', token, 'PUT', { provider: 'gemini', model: 'gemini-2.5-flash' });
      await visit('/studio');
      const studioSend = await page.getByRole('button', { name: 'Enviar mensaje' }).boundingBox();
      const studioCookie = await quickTrigger.boundingBox();
      assert.ok(studioSend && studioCookie);
      assert.ok(
        studioSend.x + studioSend.width <= studioCookie.x || studioCookie.x + studioCookie.width <= studioSend.x ||
        studioSend.y + studioSend.height <= studioCookie.y || studioCookie.y + studioCookie.height <= studioSend.y,
        'Studio send and Cookie must not overlap',
      );
      const model = page.getByLabel('Modelo de Gemini');
      await page.waitForFunction(() => document.querySelector('select[aria-label="Modelo de Gemini"]')?.value === 'gemini-3.8-flash');
      await model.selectOption('gemini-3.1-pro-preview');
      await page.getByText('Modelo de IA actualizado:', { exact: false }).waitFor();
      await page.reload();
      await page.waitForFunction(() => document.querySelector('select[aria-label="Modelo de Gemini"]')?.value === 'gemini-3.1-pro-preview');
      let providerReplied = false;
      const requestIds = [];
      const reply = 'Este modelo ya no está disponible. Elige otro en Ajustes';
      await page.route('**/api/v1/assistant/messages?*', route => route.fulfill({ json: providerReplied ? [{ id: 'mock-provider-error', role: 'assistant', content: reply, source: 'error', created_at: new Date().toISOString(), document_id: null }] : [] }));
      await page.route('**/api/v1/assistant/chat', route => {
        requestIds.push(route.request().postDataJSON().request_id);
        if (requestIds.length === 1) {
          return route.fulfill({ status: 200, contentType: 'application/json', body: '{"reply":' });
        }
        providerReplied = true;
        return route.fulfill({ json: { reply, source: 'error', created_at: new Date().toISOString(), document_id: null, pending_action: null } });
      });
      await page.getByLabel('Mensaje para la IA').fill('Consulta de prueba');
      await page.getByRole('button', { name: 'Enviar mensaje', exact: true }).click();
      await page.getByRole('button', { name: 'Reintentar el mismo envío' }).click();
      await page.getByText(reply, { exact: true }).waitFor();
      assert.match(requestIds[0], /^[0-9a-f-]{36}$/);
      assert.equal(requestIds[1], requestIds[0]);
      await page.getByLabel('Mensaje para la IA').fill('Consulta de prueba');
      await page.getByRole('button', { name: 'Enviar mensaje', exact: true }).click();
      await until(() => requestIds.length === 3, 'Nuevo envío intencionado');
      assert.notEqual(requestIds[2], requestIds[0]);
      assert.equal(await page.getByRole('link', { name: 'Elegir otro modelo en Ajustes' }).getAttribute('href'), '/settings?tab=integrations');
      await page.getByRole('button', { name: 'Modelo por defecto', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('select[aria-label="Modelo de Gemini"]')?.value === 'gemini-3.8-flash');
      await page.unroute('**/api/v1/assistant/chat');
      await page.unroute('**/api/v1/assistant/messages?*');
      await request('/assistant/profile', token, 'PUT', { provider: 'local', model: '' });
      console.log(`PASS ${viewport.width} Gemini model persistence, error and default recovery`);
      await visit('/studio?mode=audio');
      let recordedBytes = 0;
      await page.route('**/api/v1/transcribe', route => {
        recordedBytes = route.request().postDataBuffer()?.length || 0;
        return route.fulfill({ json: { text: 'Transcripción de la grabación de prueba.', filename: 'grabacion.webm' } });
      });
      await page.getByRole('button', { name: 'Grabar clase', exact: true }).click();
      await page.getByText('Grabando', { exact: true }).waitFor();
      await page.waitForTimeout(1200); // Capture a real MediaRecorder audio chunk.
      await page.getByRole('button', { name: 'Detener y transcribir', exact: true }).click();
      await page.getByText('Transcripción de la grabación de prueba.', { exact: true }).waitFor();
      assert.ok(recordedBytes > 0, 'Recording must send actual bytes');
      await page.getByRole('button', { name: 'Guardar como cuaderno', exact: true }).click();
      await page.getByRole('button', { name: 'Guardado en Cuadernos', exact: true }).waitFor();
      await page.unroute('**/api/v1/transcribe');
      console.log(`PASS ${viewport.width} Studio record, stop and save notebook`);
      await visit('/studio?mode=document');
      await page.locator('aside input[type=file]').setInputFiles({ name: 'studio-source.pdf', mimeType: 'application/pdf', buffer: pdfFixture() });
      await page.getByText('«studio-source.pdf» listo.', { exact: false }).waitFor();
      await page.getByRole('button', { name: 'Resumen', exact: true }).click();
      await page.getByText('Generado:', { exact: false }).waitFor();
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'PDF', exact: true }).first().click();
      const download = await downloadPromise;
      assert.equal(await download.failure(), null);
      assert.ok((await fs.stat(await download.path())).size > 0);
      console.log(`PASS ${viewport.width} Studio open source, generate and save PDF`);
      assert.deepEqual(errors, [], 'Late errors must also fail');
    } catch (error) {
      await page.screenshot({ path: path.join(output, `failure-${viewport.width}.png`), fullPage: true }).catch(() => {});
      await fs.writeFile(path.join(output, `failure-${viewport.width}.txt`), `${error.stack}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`);
      throw error;
    } finally { await context.close(); }
  }
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(reports, null, 2));
  console.log(`Smoke passed: ${reports.length} route/viewport checks. Artifacts: ${output}`);
}
main().catch(error => { console.error(error); for (const server of servers) console.error(server.log.replace(/([?&]token=)[^\s"'<>]+/g, '$1[REDACTED]')); process.exitCode = 1; }).finally(async () => {
  if (browser) await browser.close();
  for (const { child } of servers.reverse()) {
    if (child.exitCode !== null) continue;
    if (process.platform === 'win32') child.kill(); else { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); } }
  }
});
