const assert = require('node:assert/strict');

const screens = [[320, 640], [390, 844], [768, 1024], [1024, 768], [1100, 780], [1280, 800], [1366, 768], [1440, 900]];

async function settle(page, width, height) {
  await page.setViewportSize({ width, height });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function verifyLayout({ page, WEB, check, shot, options }) {
  await page.goto(WEB + '/');
  await page.locator('[data-dashboard-hero] h1').waitFor();
  await page.locator('[data-panel-id="tasks"]').waitFor();
  const mode = await page.evaluate(() => [
    document.documentElement.classList.contains('dark') ? 'dark' : 'light',
    document.documentElement.dataset.density,
  ].join('-'));
  assert.equal(mode, options.theme + '-' + options.density);

  for (const [width, height] of screens) {
    await check('Inicio · ' + mode + ' · ' + width, async () => {
      await settle(page, width, height);
      const sizes = await page.evaluate(() => {
        const heading = document.querySelector('[data-dashboard-hero] h1');
        const title = heading.getBoundingClientRect();
        const hero = document.querySelector('[data-dashboard-hero]');
        const bounds = hero.getBoundingClientRect();
        const actions = Array.from(hero.querySelectorAll('button,a')).map(el => el.getBoundingClientRect());
        return {
          lines: Math.round(title.height / parseFloat(getComputedStyle(heading).lineHeight)),
          width: title.width,
          visible: actions.every(el => el.left >= bounds.left - 1 && el.right <= bounds.right + 1 &&
            (el.top >= title.bottom - 1 || el.left >= title.right - 1)),
          tasks: document.querySelector('[data-panel-id="tasks"]').getBoundingClientRect().top,
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
      assert.ok(sizes.width > 180 && sizes.lines > 0 && sizes.lines <= 2, JSON.stringify(sizes));
      assert.ok(sizes.visible && sizes.tasks < height && sizes.overflow <= 1, JSON.stringify(sizes));
      await shot('inicio-' + width + '-' + mode);
    });
  }

  const controls = [
    ['/academics', 'Filtrar asignaturas por estado'],
    ['/library', 'Filtrar por estado de lectura'],
    ['/focus', 'Vista de Enfoque'],
    ['/documents', 'Tipo de documento'],
  ];
  for (const [route, name] of controls) {
    await page.goto(WEB + route);
    const group = page.getByRole('tablist', { name });
    await group.waitFor();
    for (const [width, height] of screens) {
      await check(name + ' · ' + mode + ' · ' + width, async () => {
        await settle(page, width, height);
        const metrics = await page.evaluate(() => {
          const containers = document.querySelectorAll('main [role="tablist"], main [aria-label="Modo de visualización"]');
          return Array.from(containers).filter(el => el.clientWidth && el.querySelector('button[aria-selected],button[aria-pressed]')).map(el => {
            const box = el.getBoundingClientRect();
            const buttons = Array.from(el.querySelectorAll('button')).map(button => button.getBoundingClientRect());
            return {
              name: el.getAttribute('aria-label'),
              right: Math.round(box.right),
              left: Math.round(box.left),
              inside: buttons.every(child => child.top >= box.top - 1 && child.bottom <= box.bottom + 1),
              touch: buttons.every(child => child.height >= 44 && child.width >= 44),
            };
          });
        });
        const measured = metrics.filter(m => m.name === name || m.name === 'Modo de visualización');
        assert.ok(measured.some(m => m.name === name), JSON.stringify(metrics));
        for (const m of measured) {
          assert.ok(m.inside && m.left >= 0 && m.right <= width && (width >= 768 || m.touch), JSON.stringify(m));
        }
        if (width === 390) await shot(route.slice(1) + '-390-' + mode);
      });
    }
  }
}

module.exports = { verifyLayout };
