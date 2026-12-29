/* Exploración complementaria en la copia instrumentada, con una cuenta efímera.
 * Las operaciones con datos, permisos y archivos tienen sus propias pruebas con aserciones. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { student, newSession } = require('../pilot-e2e.cjs');
const { routeName } = require('./report.cjs');

const manual = /eliminar|borrar|vaciar|desvincular|expulsar|abandonar|cerrar sesión|contraseña|publicar|enviar|denunciar|subir|descargar|exportar|importar|adjuntar|archivo del equipo|imprimir|instalar|comprar|actualizar ahora|google|generar enlace|escanear|permisos|cámara|micrófono|portapapeles|notificaci[oó]n de prueba/i;
const close = /^(cerrar|cancelar|volver|salir|descartar|ocultar)(\s|$)/i;
const search = /buscar|filtrar/i;

function action(item) {
  if (item.disabled || item.hidden || item.external || item.selected || manual.test(item.label)) return null;
  if (item.tag === 'FORM' || item.type === 'submit' || item.type === 'reset') return null;
  if (item.tag === 'INPUT' || item.tag === 'TEXTAREA') {
    if (['search', 'text'].includes(item.type) && search.test(item.label)) return 'filter';
    if (['checkbox', 'radio'].includes(item.type)) return 'click';
    return null;
  }
  if (item.tag === 'SELECT') return item.option >= 0 ? 'select' : null;
  return 'click';
}

// Solo etiquetas del entorno sintético, usadas en memoria para reconocer las
// acciones. El informe conserva exclusivamente origen JSX, ruta y resultado.
function scan() {
  const marker = '[data-pilot-control]';
  const layers = '[role="dialog"],dialog[open],[role="menu"],[role="listbox"],[role="alertdialog"]';
  const visible = node => node.getClientRects().length &&
    getComputedStyle(node).visibility !== 'hidden' && !node.closest('[inert],[hidden],[aria-hidden="true"]');
  const overlay = Array.from(document.querySelectorAll(layers)).filter(visible).at(-1);
  const items = [];
  const offsets = new Map();
  for (const node of document.querySelectorAll(marker)) {
    const id = Number(node.dataset.pilotControl);
    const index = offsets.get(id) || 0;
    offsets.set(id, index + 1);
    if (!visible(node) || (overlay && !overlay.contains(node))) continue;
    const link = node.closest('a[href]');
    const role = node.getAttribute('role');
    const label = (node.getAttribute('aria-label') || node.getAttribute('title') || node.getAttribute('placeholder') ||
      node.labels?.[0]?.innerText || node.innerText || '').trim().slice(0, 100);
    const types = ['INPUT', 'BUTTON', 'SELECT', 'TEXTAREA'];
    items.push({
      id, index, tag: node.tagName, type: types.includes(node.tagName) && (node.tagName !== 'BUTTON' || node.form) ? node.type : '', role, label,
      external: Boolean(link && (link.origin !== location.origin || link.hasAttribute('download') ||
        link.target === '_blank' || link.href === location.href)),
      disabled: node.matches(':disabled,[aria-disabled="true"]'),
      hidden: getComputedStyle(node).pointerEvents === 'none',
      selected: node.matches('[aria-current="page"],[aria-selected="true"]'),
      option: node.tagName === 'SELECT'
        ? Array.from(node.options).findIndex(opt => !opt.disabled && !opt.selected && opt.value) : -1,
      opens: node.matches('summary,[aria-haspopup],[aria-expanded="false"]'),
      tab: role === 'tab', link: Boolean(link),
      local: Boolean(node.closest('main, .pdf-reader, [role="main"]')),
    });
  }
  return { overlay: Boolean(overlay), items };
}

function observeActions() {
  const events = new Map();
  window.auditEventCount = id => events.get(id) || 0;
  for (const type of ['click', 'input', 'change']) {
    document.addEventListener(type, event => {
      const target = event.target instanceof Element && event.target.closest('[data-pilot-control]');
      if (!target || !event.isTrusted) return;
      const id = Number(target.dataset.pilotControl);
      events.set(id, (events.get(id) || 0) + 1);
    }, true);
  }
  window.print = () => {};
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async () => {}, readText: async () => '' },
  });
}

async function seed(request) {
  const account = await student(request, 'Álex Pruebas');
  const add = (url, body) => request(url, account.token, 'POST', body);
  const course = await add('/courses', { name: 'Física', color: '#0066FF' });
  await add('/courses', { name: 'Historia' });
  const tomorrow = new Date(Date.now() + 86400000).toISOString();
  await add('/tasks', { title: 'Revisar el tema dos', course_id: course.id, due_at: tomorrow, estimated_minutes: 25 });
  await add('/grades', { title: 'Prueba de ondas', course_id: course.id, graded_at: tomorrow.slice(0, 10), is_exam: true, max_score: 10, weight: 30 });
  await add('/important-dates', { title: 'Salida al museo', date: tomorrow.slice(0, 10) });
  await add('/timetable', { day_of_week: 1, start_time: '10:00', end_time: '11:00', title: 'Laboratorio' });
  const note = await add('/notebooks', { title: 'Preguntas del tema', content: 'Repasar óptica y acústica.' });
  for (const [front, back] of [['Luz', 'Óptica'], ['Sonido', 'Acústica'], ['Calor', 'Termodinámica'], ['Movimiento', 'Mecánica']]) {
    await add('/flashcards', { notebook_id: note.id, front, back });
  }
  const doc = await add('/office/documents', { title: 'Práctica de ciencias', content: '<p>Observaciones de clase</p>' });
  const sheet = await add('/office/documents', { title: 'Resultados', kind: 'sheet', content: '{}' });
  const group = await add('/classes', { name: 'Grupo de ciencias' });
  const peer = await student(request, 'Elena Pruebas');
  await request('/classes/join', peer.token, 'POST', { code: group.code });
  const topic = await add('/classes/' + group.id + '/topics', { title: 'Prácticas', order: 0 });
  await add('/classes/' + group.id + '/assignments', { title: 'Informe de grupo', topic_id: topic.id, due_at: tomorrow });
  await add('/classes/' + group.id + '/events', { title: 'Preparar el laboratorio', start_at: tomorrow });
  return { account, doc, sheet, group };
}

function rank(item) {
  if (item.link) return 7;
  if (close.test(item.label)) return 6;
  if (item.tab) return 5;
  if (item.opens) return 1;
  return item.local ? 2 : 4;
}

async function verifyExplorer(browser, { WEB, API, request, output, pdfFixture }) {
  assert.equal(WEB, 'http://localhost:3000');
  assert.equal(API, 'http://127.0.0.1:8000');
  assert.equal((await (await fetch(API + '/health')).json()).environment, 'isolated-chat-test');
  const { routes } = JSON.parse(await fs.readFile(path.join(process.env.SMOKE_AUDIT_DIR, 'inventory.json'), 'utf8'));
  const { account, doc, sheet, group } = await seed(request);
  const page = await newSession(browser, WEB, account, { width: 1440, height: 900, acceptDownloads: false });
  const ctx = page.context();
  const allowed = new Set([WEB, API, 'http://localhost:8000']);
  await ctx.route('**/*', route => {
    const url = new URL(route.request().url());
    return allowed.has(url.origin) ? route.continue() : route.abort();
  });
  await ctx.addInitScript(observeActions);
  page.on('dialog', modal => modal.dismiss().catch(() => {}));
  page.on('popup', popup => popup.close().catch(() => {}));
  const attempts = [], errors = [], seen = new Set();
  page.on('pageerror', () => errors.push('Error de ejecución'));
  page.on('response', r => {
    if (r.status() >= 500 && allowed.has(new URL(r.url()).origin)) errors.push('HTTP ' + r.status());
  });
  const current = () => routeName(new URL(page.url()).pathname, routes);
  const settle = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const completed = () => fs.writeFile(path.join(output, 'attempts.json'), JSON.stringify(attempts, null, 2));

  async function visit(url) {
    const response = await page.goto(WEB + url, { waitUntil: 'domcontentloaded' });
    assert.ok(response?.ok(), 'Apertura fallida');
    if (url === '/surveys') {
      // La cuenta recién creada no tiene encuestas y su estado vacío no tiene botones.
      await page.getByText('No hay encuestas activas ahora mismo').waitFor();
    } else {
      await page.locator('main [data-pilot-control], .pdf-reader [data-pilot-control]').first().waitFor({ state: 'attached' });
    }
    await page.waitForTimeout(330);
    await settle();
    assert.equal(current(), routeName(url, routes), 'Ruta inesperada al abrir');
  }

  async function exercise(item, route) {
    const before = errors.length;
    const node = page.locator('[data-pilot-control="' + item.id + '"]').nth(item.index);
    const count = () => page.evaluate(id => window.auditEventCount(id), item.id);
    const n = await count();
    const step = { id: item.id, route, status: 'pendiente', reason: '' };
    attempts.push(step);
    try {
      if (item.action === 'select') {
        await node.selectOption({ index: item.option }, { timeout: 1500 });
      } else if (item.action === 'filter') {
        await node.fill('Prueba', { timeout: 1500 });
        await node.clear({ timeout: 1500 });
      } else {
        await node.click({ timeout: 1600 });
      }
      await settle();
      const left = current() !== route;
      const received = left || await count() > n ||
        (item.action === 'select' && await node.evaluate(el => el.selectedIndex) === item.option);
      if (received) {
        step.status = 'superada';
        step.reason = left ? 'Navegación interna' : item.action === 'filter' ? 'Escritura y limpieza'
          : item.action === 'select' ? 'Opción cambiada' : 'Pulsación recibida';
      } else {
        step.reason = 'Sin evento confirmado';
      }
    } catch (error) {
      if (error.name !== 'TimeoutError' && !/detached|navigation|context was destroyed/i.test(error.message)) throw error;
      step.status = 'bloqueada';
      step.reason = 'No se pudo interactuar en este estado';
    }
    if (errors.length > before) {
      step.status = 'fallida';
      step.reason = errors[before];
    }
  }

  async function explore(url, limit) {
    await visit(url);
    const route = current();
    const start = attempts.length;
    let resets = 0;
    while (attempts.length - start < limit) {
      const { overlay, items } = await page.evaluate(scan);
      const candidates = items.map(item => ({
        ...item, action: action(item),
        // Un botón repetido por fila cuenta una vez. Visitar todas las pestañas de un mismo grupo.
        key: [item.id, item.tab ? item.index : 0].join(':'),
      })).filter(item => item.action && !seen.has(item.key)).sort((a, b) => rank(a) - rank(b));
      const next = candidates[0];
      if (!next) {
        if (!overlay || ++resets > 3) break;
        await page.keyboard.press('Escape');
        await settle();
        if ((await page.evaluate(scan)).overlay) await visit(url);
        continue;
      }
      seen.add(next.key);
      await exercise(next, route);
      if (current() !== route) await visit(url);
    }
    console.log('Exploración', route, attempts.length - start, 'interacciones');
    await completed();
  }

  try {
    await visit('/library');
    await page.locator('input[type=file]').first().setInputFiles({
      name: 'Óptica.pdf', mimeType: 'application/pdf', buffer: pdfFixture(),
    });
    const reader = page.locator('a[href^="/library/"]:visible').first();
    await reader.waitFor();
    const href = await reader.getAttribute('href');
    assert.equal(routeName(href, routes), '/library/[id]');
    for (const [url, limit] of [
      ['/', 48], ['/documents', 60], ['/notebooks', 36], ['/library', 40], [href, 60],
      ['/files', 36], ['/planner', 65], ['/schedule', 40], ['/academics', 60],
      ['/classes', 36], ['/classes/' + group.id, 80], ['/chat', 38], ['/review', 50],
      ['/focus', 46], ['/office', 40], ['/office/' + doc.id, 100], ['/office/' + sheet.id, 62],
      ['/surveys', 20], ['/localsend', 18], ['/settings', 80],
    ]) {
      await explore(url, limit);
    }
    assert.ok(attempts.length > 0, 'No se detectaron controles explorables');
    assert.deepEqual(errors, [], 'Fallos durante la exploración');
  } finally {
    await completed();
    await ctx.close();
  }
}

module.exports = { verifyExplorer, action };
