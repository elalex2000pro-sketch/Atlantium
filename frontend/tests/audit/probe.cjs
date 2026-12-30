/* Solo para la copia instrumentada de pruebas. Nunca lee valores, texto, teclas,
 * identificadores de usuarios o URL con parámetros. */
const fs = require('node:fs');
const path = require('node:path');

function observeControls(paths) {
  if (location.origin !== 'http://localhost:3000' || window.top !== window) return;
  const selector = '[data-pilot-control]';
  const recorded = new Map();
  function record(controls, activation) {
    const route = location.pathname.replace(/^\/(office|library|classes)\/[^/]+$/, '/$1/[id]');
    if (!paths.includes(route)) return;
    const batch = [];
    for (const el of controls) {
      const id = Number(el.dataset.pilotControl);
      const key = route + ':' + id;
      const previous = recorded.get(key) || 0;
      if (previous >= (activation ? 3 : 2)) continue;
      if (!activation && (!el.getClientRects().length || getComputedStyle(el).visibility === 'hidden')) continue;
      const level = activation ? 3 : el.matches(':disabled,[aria-disabled="true"]') ? 1 : 2;
      if (level > previous) {
        recorded.set(key, level);
        batch.push([id, level]);
      }
    }
    if (batch.length) void window.pilotControls(route, batch).catch(() => {});
  }

  for (const name of ['click', 'input', 'change', 'submit']) {
    document.addEventListener(name, event => {
      const target = event.target instanceof Element && event.target.closest(selector);
      if (!target || (target.tagName === 'FORM' && name !== 'submit')) return;
      if (name === 'click' && target.matches('input:not([type=button],[type=submit]),textarea,select')) return;
      record([target], true);
    }, true);
  }
  let pending = false;
  function refresh() {
    if (pending) return;
    pending = true;
    setTimeout(() => {
      pending = false;
      record(document.querySelectorAll(selector), false);
    }, 180);
  }
  new MutationObserver(refresh).observe(document, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['disabled', 'hidden', 'aria-hidden', 'aria-disabled', 'open'],
  });
  window.addEventListener('resize', refresh);
  window.addEventListener('load', refresh);
}

function auditBrowser(browser, dir) {
  const { routes, controls } = JSON.parse(fs.readFileSync(path.join(dir, 'inventory.json'), 'utf8'));
  const log = path.join(process.env.SMOKE_OUTPUT, 'controls.ndjson');
  fs.mkdirSync(path.dirname(log), { recursive: true });
  const emitted = new Set();
  async function attach(context) {
    await context.exposeBinding('pilotControls', ({ frame }, route, entries) => {
      if (!frame.url().startsWith('http://localhost:3000/') || !routes.includes(route)) return;
      const unique = entries.filter(([id, level]) => {
        if (!Number.isInteger(id) || !controls[id] || ![1, 2, 3].includes(level)) return false;
        const key = route + ':' + id + ':' + level;
        if (emitted.has(key)) return false;
        emitted.add(key);
        return true;
      });
      if (unique.length) fs.appendFileSync(log, JSON.stringify({ route, entries: unique }) + '\n');
    });
    await context.addInitScript(observeControls, routes);
    return context;
  }
  return {
    attachContext: attach,
    newContext: async options => attach(await browser.newContext(options)),
    newPage: async options => {
      const page = await browser.newPage(options);
      await attach(page.context());
      return page;
    },
    browserType: () => browser.browserType(),
    version: () => browser.version(),
    close: () => browser.close(),
  };
}

module.exports = { auditBrowser };
