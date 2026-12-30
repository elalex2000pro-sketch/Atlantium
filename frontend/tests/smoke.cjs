/* Route safety net. Real browser + isolated REST/WS; no external credentials.
 * npm run test:smoke starts owned servers (never reuses a running API).
 * --no-start uses explicitly started isolated servers; API health must match.
 * SMOKE_WEB_MODE=start needs a prior build with NEXT_PUBLIC_API_URL=the test API.
 */
const { launchBrowser, webDirectory } = require('./browser-options.cjs');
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
// El servidor aislado conserva el límite real de diez altas por minuto.
// Reservar el turno antes de esperar también cubre altas simultáneas.
const registrations = [];
async function request(route, token, method = 'GET', data) {
  if (route === '/auth/register' && method === 'POST') {
    const now = Date.now();
    const slot = registrations.length < 10 ? now : Math.max(now, registrations.shift() + 61_000);
    registrations.push(slot);
    if (slot > now) await sleep(slot - now);
  }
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
// La espera asíncrona permite vaciar los búferes de logs de ambos servidores.
function runBrowserTest(file, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [file, ...args], {
      stdio: 'inherit', windowsHide: true, env: { ...process.env, ...env },
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => signal
      ? reject(new Error('Recorrido interrumpido: ' + signal))
      : resolve(code));
  });
}

async function main() {
  const companion = process.argv.indexOf('--companion');
  if (companion >= 0) {
    assert.ok(Object.hasOwn(require('./audit/suites.cjs').companions, process.argv[companion + 1]));
    assert.equal(API, 'http://127.0.0.1:8000');
    assert.equal(WEB, 'http://localhost:3000');
  } else if (!process.argv.includes('--explore-only')) {
    for (const name of ['upload', 'file-download', 'task-delivery', 'task-snooze', 'gamification', 'review-import-parsers']) {
      execFileSync(process.execPath, ['--test', path.join(__dirname, name + '.test.cjs')], { stdio: 'inherit' });
    }
  }
  const output = process.env.SMOKE_OUTPUT || await fs.mkdtemp(path.join(os.tmpdir(), 'academic-smoke-'));
  await fs.mkdir(output, { recursive: true });
  console.log('Smoke artifacts: ' + output);
  assert.ok([API, WEB].every(url => ['localhost', '127.0.0.1'].includes(new URL(url).hostname)), 'Owned servers must be local');
  if (!process.argv.includes('--no-start')) {
    await freePort(API); await freePort(WEB);
    const localPython = path.join(ROOT, '.venv311', 'Scripts', 'python.exe');
    const python = process.env.SMOKE_PYTHON || (process.platform === 'win32' ? localPython : 'python3');
    const apiServer = start(python, ['-m', 'uvicorn', 'chat_test_server:app', '--app-dir', 'tests', '--host', '127.0.0.1', '--port', new URL(API).port], path.join(ROOT, 'backend'), { AUTOPILOT_TEST_DIR: path.join(output, 'database') });
    await until(async () => { if (apiServer.child.exitCode !== null) throw new Error(apiServer.log); try { return (await fetch(API + '/health')).ok; } catch { return false; } }, 'API startup');
    const mode = process.env.SMOKE_WEB_MODE || 'dev';
    assert.ok(['start', 'dev'].includes(mode));
    start(process.execPath, [require.resolve('next/dist/bin/next'), mode, '-H', '127.0.0.1', '-p', new URL(WEB).port], webDirectory, { NEXT_PUBLIC_API_URL: API, NEXT_TELEMETRY_DISABLED: '1' });
    await until(async () => { try { return (await fetch(WEB + '/login')).ok; } catch { return false; } }, 'web startup', 180000);
  }
  assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test', 'Never run against production');
  if (companion >= 0) {
    const file = path.join(__dirname, process.argv[companion + 1] + '-e2e.cjs');
    process.exitCode = await runBrowserTest(file, ['--no-start'], {
      CHAT_TEST_API: API, CHAT_TEST_WEB: WEB, SMOKE_OUTPUT: output,
      TIMETABLE_OUTPUT: output, REVIEW_OUTPUT: output, OFFICE_TRACE_OUTPUT: output, CHAT_TEST_OUTPUT: output,
    });
    return;
  }
  browser = await launchBrowser();
  if (process.argv.includes('--explore-only')) {
    assert.ok(!process.argv.includes('--no-start') && process.env.SMOKE_AUDIT_DIR, 'Usa npm run test:audit');
    return require('./audit/explore.cjs').verifyExplorer(browser, { WEB, API, request, output, pdfFixture });
  }
  if (process.argv.includes('--entrances-only')) {
    return await require('./page-entrances-e2e.cjs').verifyEntrances(browser, { WEB, request, pdfFixture });
  }
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await guest.goto(WEB + '/login');
  const guestCookie = guest.getByRole('button', { name: 'Abrir Cookie, tu asistente de IA' });
  await guest.getByRole('tab', { name: 'Crear cuenta', exact: true }).click();
  assert.equal(await guestCookie.count(), 0);
  await guest.getByRole('tab', { name: 'Entrar', exact: true }).click();
  assert.equal(await guestCookie.count(), 0);
  await guest.close();
  await fs.writeFile(path.join(output, 'guest.json'), JSON.stringify({ route: '/login', viewport: 390, ok: true }));
  async function firstSession() {
    await require('./first-session-e2e.cjs').verifyFirstSession(browser, { WEB });
    console.log('PASS Primer uso: alta, privacidad, recorrido, preferencias y recuperación');
  }
  if (process.argv.includes('--workspace-only')) return require('./workspace-e2e.cjs').verifyWorkspace(browser,{WEB,request,pdfFixture,output});
  if (process.argv.includes('--first-session-only')) return firstSession();
  if (process.argv.includes('--pilot-only') || process.argv.includes('--regressions-only')) {
    return require('./pilot-e2e.cjs').verifyPilot(browser, {
      WEB, request, output, matrix: process.argv.includes('--pilot-only'),
    });
  }
  if (process.argv.includes('--audit-block-2-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./audit-block-2-e2e.cjs').verifyAuditBlock2(browser, {
      WEB,
      request,
      output: process.env.SMOKE_OUTPUT ? path.join(output, 'audit-block-2') : undefined,
    });
    if (process.argv.includes('--audit-block-2-only')) return;
  }
  if (process.argv.includes('--notebooks-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./notebook-drafts-e2e.cjs').verifyNotebookDrafts(browser, { WEB, request });
    console.log('PASS Cuadernos: borradores por cuenta, cuota, cierre de sesión, versiones antiguas y sincronización');
    if (process.argv.includes('--notebooks-only')) return;
  }
  if (process.argv.includes('--library-isolation-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./library-isolation-e2e.cjs').verifyLibraryIsolation(browser, { WEB, request });
    console.log('PASS Biblioteca AUD-04: aislamiento por cuenta, lector, anotaciones, cambio de sesión y datos antiguos intactos');
    if (process.argv.includes('--library-isolation-only')) return;
  }
  if (process.argv.includes('--library-backup-only')) {
    await require('./library-backup-e2e.cjs').verifyLibraryBackup(browser, { WEB, request });
    console.log('PASS Biblioteca ATL-017: exportación .zip, idempotencia, restauración aislada, archivo corrupto y preservación v1');
    return;
  }
  if (process.argv.includes('--mobile-layout-only')) {
    await require('./mobile-layout-e2e.cjs').verifyMobileLayout(browser, { WEB, request });
    console.log('PASS Móvil 390x844 ATL-024: 5 rutas clave en claro/oscuro, navegación móvil y diálogos sin desbordes');
    return;
  }
  if (process.argv.includes('--canvas-isolation-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./documents-canvas-e2e.cjs').verifyCanvasIsolation(browser, { WEB, request });
    console.log('PASS Pizarras AUD-04: aislamiento por cuenta, autosave al cambiar de sesión, datos antiguos intactos y fallos IndexedDB');
    if (process.argv.includes('--canvas-isolation-only')) return;
  }
  if (process.argv.includes('--local-copy-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./local-copy-e2e.cjs').verifyLocalCopy(browser, { WEB, request });
    console.log('PASS Copia local: escrituras confirmadas, caída, guardado parcial, cuota y borrado');
    if (process.argv.includes('--local-copy-only')) return;
  }
  if (process.argv.includes('--session-privacy-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./session-privacy-e2e.cjs').verifySessionPrivacy(browser, { WEB, request });
    console.log('PASS Cuenta: cambio de sesión entre pestañas y caché sin conexión por titular');
    if (process.argv.includes('--session-privacy-only')) return;
  }
  if (process.argv.includes('--account-deletion-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./account-deletion-e2e.cjs').verifyAccountDeletion(browser, { WEB, API, request });
    console.log('PASS Privacidad y borrado ATL-051: aviso, contraseña errónea, borrado definitivo y aislamiento local v2/v1');
    if (process.argv.includes('--account-deletion-only')) return;
  }
  if (process.argv.includes('--audit-workflows')) return;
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
  if (process.argv.includes('--reader-safety-only') || process.argv.includes('--tools-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./reader-annotations-safety-e2e.cjs').verifyReaderAnnotationsSafety(browser, { WEB, request });
    console.log('PASS Lector PDF AUD-07: cuota/IndexedDB, JSON corrupto, volcado <400ms y doble pestaña');
    if (process.argv.includes('--reader-safety-only')) return;
  }
  if (process.argv.includes('--reader-lifecycle-only') || process.argv.includes('--tools-only') || !process.argv.some((arg) => arg.endsWith('-only'))) {
    await require('./reader-lifecycle-e2e.cjs').verifyReaderLifecycle(browser, { WEB, request });
    console.log('PASS Lector PDF AUD-08: ciclo de carga, miniaturas, cambio rápido de libro y medición de memoria');
    if (process.argv.includes('--reader-lifecycle-only')) return;
  }
  if (process.argv.includes('--reader-only')) {
    await require('./reader-e2e.cjs').verifyReader(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Lector PDF: anotaciones, navegación, guardado, temas y PDF de 240 páginas');
    await require('./reader-annotations-safety-e2e.cjs').verifyReaderAnnotationsSafety(browser, { WEB, request });
    console.log('PASS Lector PDF AUD-07: cuota/IndexedDB, JSON corrupto, volcado <400ms y doble pestaña');
    return;
  }
  if (process.argv.includes('--documents-only')) {
    await require('./documents-e2e.cjs').verifyDocuments(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Documentos: explorador, barras plegables sin remontar editor, recuperación, carpetas, duplicación, exportación y densidades');
    return;
  }
  if (process.argv.includes('--flashcard-import-only') || process.argv.includes('--review-only')) {
    await require('./flashcard-import-e2e.cjs').verifyFlashcardImport(browser, { WEB, request });
    console.log('PASS Importación de tarjetas en Chromium: 1440/390 px, formatos, edición, confirmación y recuperación');
    if (process.argv.includes('--flashcard-import-only')) return;
  }
  if (process.argv.includes('--quiz-import-only') || process.argv.includes('--review-only')) {
    await require('./quiz-import-e2e.cjs').verifyQuizImport(browser, { WEB, request });
    console.log('PASS Importación de exámenes en Chromium: 1440/390 px, texto/CSV/JSON, duplicados, errores y progreso intacto');
    if (process.argv.includes('--quiz-import-only')) return;
  }
  if (process.argv.includes('--review-only')) {
    await require('./review-redesign-e2e.cjs').verifyReviewRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Repaso: paneles Fuentes y Material, historial de solo lectura, tarjetas SM-2, atajos, minijuegos sin XP duplicada, exámenes, densidades y movimiento reducido');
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
  const navigationOnly = process.argv.includes('--audit-navigation-only');
  const reviewOnly = process.argv.includes('--audit-review-only');
  if (!navigationOnly && !reviewOnly) {
    await require('./interface-style-e2e.cjs').verifyInterfaceStyle(browser, { WEB, request });
    console.log('PASS appearance: onboarding, selector and persistence');
    if (process.argv.includes('--appearance-only')) return;
    await require('./settings-e2e.cjs').verifySettings(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Ajustes: categorías, búsqueda, teclado, preferencias y movimiento');
    if (process.argv.includes('--settings-only')) return;
    await require('./dashboard-e2e.cjs').verifyDashboard(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Dashboard: distribución fija, densidades, 390/1024/1280/1440 px, próxima tarea en su fila y movimiento reducido');
    if (process.argv.includes('--dashboard-only')) return;
    await require('./planner-quick-e2e.cjs').verifyPlannerQuick(browser, { WEB, request });
    console.log('PASS Planificador, alta rápida, campos, horario de verano y recarga interrumpida');
    await require('./continue-reading-e2e.cjs').verifyContinueReading(browser, { WEB, request });
    console.log('PASS Continuar leyendo: biblioteca local, última apertura, restauración de página y libros no disponibles');
    if (process.argv.includes('--continue-only')) return;
    assert.equal(await runBrowserTest(path.join(__dirname, 'sidebar-e2e.cjs'), [], {
      SMOKE_API: API, SMOKE_WEB: WEB, REDESIGN_OUTPUT: path.join(output, 'sidebar'),
    }), 0, 'Navegación lateral');
  }
  const { access_token: token } = await request('/auth/register', null, 'POST', { email: `smoke-${Date.now()}@example.com`, password: 'SmokeRouteTest123', full_name: 'Usuario de humo' });
  const user = await request('/auth/me', token);
  const group = await request('/classes', token, 'POST', { name: 'Clase de humo' });
  const office = await request('/office/documents', token, 'POST', { title: 'Documento de humo', content: '<h1>Documento de humo</h1><p>Contenido persistente.</p>' });
  await request('/notebooks', token, 'POST', {
    title: 'Clase transcrita de humo', content: '# Clase transcrita de humo\n\nTranscripción guardada de prueba.',
  });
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
  if (!navigationOnly && !reviewOnly) {
    await require('./academics-redesign-e2e.cjs').verifyAcademicsRedesign(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Académico: modales con focus trap, densidades, estado neutro, ordenación y sincronización');
    await require('./shared-focus-timer-e2e.cjs').verifySharedFocusTimer(browser, { WEB, request });
    console.log('PASS shared focus timer: panel, Enfoque, one save and one XP award');
    await require('./focus-redesign-e2e.cjs').verifyFocusRedesign(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Modo Enfoque: Habitual/Inmersivo, audio único, densidades, Fullscreen y movimiento reducido');
    await require('./library-e2e.cjs').verifyLibrary(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Biblioteca: importación múltiple, categorías sin mutar updatedAt, filtros, lista/cuadrícula y recientes persistentes, offline y densidades');
    await require('./reader-e2e.cjs').verifyReader(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Lector PDF: anotaciones, navegación, guardado, temas y PDF de 240 páginas');
    await require('./documents-canvas-e2e.cjs').verifyDocumentsCanvas(browser, { WEB, token, user });
    console.log('PASS Documents: delayed canvas creation, one board per click');
    await require('./documents-e2e.cjs').verifyDocuments(browser, { WEB, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Documentos: explorador, barras plegables sin remontar editor, recuperación, carpetas, duplicación, exportación y densidades');
    await require('./flashcard-import-e2e.cjs').verifyFlashcardImport(browser, { WEB, request });
    console.log('PASS Importación de tarjetas en Chromium: 1440/390 px, formatos, edición, confirmación y recuperación');
    await require('./quiz-import-e2e.cjs').verifyQuizImport(browser, { WEB, request });
    console.log('PASS Importación de exámenes en Chromium: 1440/390 px, texto/CSV/JSON, duplicados, errores y progreso intacto');
    if (process.argv.includes('--tools-only')) return;
  }
  if (!navigationOnly) {
    await require('./review-redesign-e2e.cjs').verifyReviewRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Repaso: paneles Fuentes y Material, historial de solo lectura, tarjetas SM-2, atajos, minijuegos sin XP duplicada, exámenes, densidades y movimiento reducido');
    await require('./classes-redesign-e2e.cjs').verifyClassesRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Aulas: tarjetas uniformes, creación/incorporación, navegación lateral expandible, permisos propietario/miembro, Novedades, Trabajo, Calendario, Materiales, Personas y densidades');
    await require('./chat-redesign-e2e.cjs').verifyChatRedesign(browser, { WEB, API, request, output: process.env.SMOKE_OUTPUT ? output : undefined });
    console.log('PASS Chat: tiempo real, adjuntos, reenvío, paginación, compositor expandible, panel plegable, móvil 390px y teclado');
    await require('./library-backup-e2e.cjs').verifyLibraryBackup(browser, { WEB, request });
    console.log('PASS Biblioteca ATL-017: exportación .zip, idempotencia, restauración aislada, archivo corrupto y preservación v1');
    await require('./mobile-layout-e2e.cjs').verifyMobileLayout(browser, { WEB, request, token, user });
    console.log('PASS Móvil 390x844 ATL-024: 5 rutas clave en claro/oscuro, navegación móvil y diálogos sin desbordes');
    if (process.env.SMOKE_WEB_MODE === 'start') {
      await require('./pwa-e2e.cjs').verifyPwa(browser, { WEB, API, token, user, office, output, pdfFixture });
    }
    if (reviewOnly) return;
  }
  const reports = [];
  for (const viewport of [{ width: 1440, height: 960 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'no-preference' });
    await context.addInitScript(({ token, user }) => { localStorage.setItem('autopilot_token', token); localStorage.setItem('autopilot_user', JSON.stringify(user)); localStorage.setItem('hasCompletedOnboarding_v1', 'true'); }, { token, user });
    const page = await context.newPage(); const errors = []; let current = 'startup';
    function watchErrors(view) {
      view.on('console', message => { if (message.type() === 'error') errors.push(`${current}: console ${message.text()}`); });
      view.on('pageerror', error => errors.push(`${current}: ${error.message}`));
    }
    watchErrors(page);
    async function assertView(view, route, expected = route) {
      await view.waitForURL(url => url.pathname + url.search + url.hash === expected, { timeout: 30000 });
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
      // No interrumpir las precargas del menú al encadenar redirecciones de Next.
      await page.waitForLoadState('networkidle', { timeout: 15000 });
      await assertNoFallback(page, route);
      assert.equal(await page.locator('[data-cookie-orb], [data-cookie-welcome], .cookie-launcher').count(), 0);
      assert.equal(await page.getByRole('button', { name: /Cookie/ }).count(), 0);
      assert.equal(await page.locator('a[href="/studio"], [data-studio-drawer]').count(), 0);
      assert.deepEqual(errors.slice(before), [], route + ': browser errors');
      reports.push({ viewport: viewport.width, route, ok: true }); console.log(`PASS ${viewport.width} ${route}`);
    }
    try {
      for (const route of ['/', '/planner', '/calendar', '/schedule', '/academics', '/classes', `/classes/${group.id}`, '/chat', '/review', '/notebooks', '/documents', '/office', `/office/${office.id}`, '/focus', '/settings', '/files', '/library']) await visit(route);
      await visit('/documents');
      await page.getByRole('button', { name: 'Nuevo', exact: true }).click();
      const documentsDialog = page.getByRole('dialog', { name: '¿Qué quieres crear?' });
      await documentsDialog.waitFor();
      await documentsDialog.getByRole('button', { name: 'Cerrar' }).click();
      await documentsDialog.waitFor({ state: 'hidden' });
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
      assert.equal(await directReader.getByRole('button', { name: 'Preguntar a la IA sobre esta página' }).count(), 0);
      await assertNoFallback(directReader, reader);
      assert.deepEqual(errors.slice(beforeReader), [], reader + ': browser errors');
      reports.push({ viewport: viewport.width, route: reader, ok: true, linked: true, direct: true });
      console.log(`PASS ${viewport.width} ${reader} (link and direct)`);
      for (const [route, target] of [
        ['/studio', '/files#materiales-anteriores'],
        ['/studio?mode=document', '/files#materiales-anteriores'],
        ['/assistant', '/files#materiales-anteriores'],
        ['/studio?mode=audio', '/notebooks'],
        ['/transcribe', '/notebooks'],
        ['/subjects', '/academics'],
        ['/exams', '/academics'],
      ]) {
        await visit(route, target);
        if (target.startsWith('/files#')) {
          await page.getByText('Todavía no hay materiales anteriores.').waitFor();
        }
        if (target === '/notebooks') {
          const transcript = page.getByText('Clase transcrita de humo', { exact: true });
          await transcript.click();
          await page.getByRole('button', { name: 'Historial del cuaderno' }).click();
          const history = page.getByRole('dialog', { name: 'Historial del cuaderno' });
          await history.getByText('Todavía no hay mensajes guardados.').waitFor();
          await history.getByRole('button', { name: 'Cerrar historial' }).click();
          assert.equal(await page.getByRole('button', { name: 'IA del cuaderno' }).count(), 0);
        }
      }
      await page.getByRole('link', { name: 'Documentos', exact: true }).filter({ visible: true }).first().click();
      await page.waitForURL((url) => url.pathname === '/documents');
      await visit('/notebooks');
      await page.getByRole('link', { name: 'Materiales anteriores' }).click();
      await page.waitForURL((url) => url.pathname === '/files' && url.hash === '#materiales-anteriores');
      await page.getByRole('button', { name: 'Exportar historial JSON' }).waitFor();
      assert.deepEqual(errors, [], 'Late errors must also fail');
    } catch (error) {
      await page.screenshot({ path: path.join(output, `failure-${viewport.width}.png`), fullPage: true }).catch(() => {});
      await fs.writeFile(path.join(output, `failure-${viewport.width}.txt`), `${error.stack}\n${errors.join('\n')}\n${await page.locator('body').innerText()}`);
      throw error;
    } finally { await context.close(); }
  }
  // El alta real por interfaz se separa de la tanda inicial de cuentas de prueba.
  await firstSession();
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
