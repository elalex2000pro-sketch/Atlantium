const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { verifyDashboardActions } = require('./dashboard-actions-e2e.cjs');

async function verifyDashboard(browser, { WEB, request, output }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `dashboard-${Date.now()}@example.com`,
    password: 'DashboardTest123',
    full_name: 'Alejandro Prueba',
  });
  const user = await request('/auth/me', token);

  const course = await request('/courses', token, 'POST', {
    name: 'Sistemas Operativos',
    color: '#0a84ff',
  });
  const dueSoon = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await request('/tasks', token, 'POST', {
    title: 'Práctica 1. Espacios y elementos del SCE',
    course_id: course.id,
    priority: 'urgent',
    estimated_minutes: 45,
    due_at: dueSoon,
  });
  await request('/tasks', token, 'POST', {
    title: 'T2_Tarea 3. Integración y rendimiento',
    course_id: course.id,
    priority: 'short_task',
    estimated_minutes: 30,
    due_at: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
  });
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await request('/grades', token, 'POST', {
    title: 'Examen de UD2-3 DAS',
    course_id: course.id,
    max_score: 10,
    weight: 30,
    is_exam: true,
    graded_at: yesterday,
  });

  const savedOldLayout = JSON.stringify({
    hero: { x: 6, y: 8, w: 6, h: 2 },
    calendar: { x: 0, y: 10, w: 4, h: 2 },
    agenda: { x: 0, y: 0, w: 12, h: 3 },
    tasks: { x: 8, y: 0, w: 4, h: 4 },
  });

  const shotDir = output ? path.join(output, 'dashboard-3-1c') : null;
  if (shotDir) await fs.mkdir(shotDir, { recursive: true });

  // 1. 1920x1080: Light & Dark, Detailed & Essential, 60/40 fluid layout,
  // right column order (Calendario + Agenda, Enfoque, estadísticas),
  // density switch preserving timer, day selection, disabled past days, and perf.
  {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      serviceWorkers: 'block',
      reducedMotion: 'no-preference',
    });
    try {
      await context.addInitScript(({ token, user, savedOldLayout }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        if (!localStorage.getItem('layout_dashboard')) {
          localStorage.setItem('layout_dashboard', savedOldLayout);
        }
        if (!localStorage.getItem('academic-autopilot-theme-v18')) {
          localStorage.setItem('academic-autopilot-theme-v18', 'dark');
        }
        if (!localStorage.getItem('academic-autopilot-preferences')) {
          localStorage.setItem(
            'academic-autopilot-preferences',
            JSON.stringify({
              density: 'detailed',
              gradients: false,
              interfaceStyle: 'glass',
              performanceProfile: 'quality',
              animationLevel: 'standard',
            }),
          );
        }
        localStorage.setItem(
          'autopilot:gamification:' + user.id,
          JSON.stringify({ xp: 420, awardedTasks: [], equippedBadge: null, equippedTheme: null }),
        );
      }, { token, user, savedOldLayout });

      const page = await context.newPage();
      const errors = [];
      let focusPosts = 0;
      page.on('pageerror', error => errors.push(error.message));
      page.on('request', req => {
        if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/v1/focus/sessions') {
          focusPosts++;
        }
      });

      await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-dashboard-layout="fixed"]').waitFor({ timeout: 30000 });
      await page.locator('[data-panel-id="tasks"]').getByText('Práctica 1. Espacios y elementos del SCE').waitFor({ timeout: 20000 });
      await page.getByText('Examen de UD2-3 DAS').waitFor({ timeout: 20000 });
      await page.getByRole('region', { name: 'Estadísticas de estudio' }).waitFor();
      const nextTask = page.locator('[data-panel-id="tasks"]').getByRole('article', {
        name: 'Práctica 1. Espacios y elementos del SCE',
        exact: true,
      });
      await nextTask.getByText('Próxima tarea', { exact: true }).waitFor();
      assert.equal(await page.locator('[data-next-task]').count(), 1);
      const xp = page.getByRole('progressbar', { name: /Progreso al nivel/ });
      await xp.waitFor();
      const bar = await xp.boundingBox();
      const xpSection = await page.getByRole('region', { name: /420 EXP/ }).boundingBox();
      assert.ok(bar && xpSection && Math.abs(bar.width - xpSection.width) <= 1, 'XP bar spans its section');

      for (const id of ['hero', 'tasks', 'calendar', 'agenda']) {
        assert.equal(await page.locator(`[data-panel-id="${id}"]`).count(), 1, `Missing panel id ${id}`);
      }
      assert.equal(await page.evaluate(() => localStorage.getItem('layout_dashboard')), savedOldLayout);
      assert.equal(await page.locator('html').getAttribute('data-gradients'), 'off');
      // Preferencias antiguas (sin claves de Dashboard) deben resolver exactamente a los defaults de PR #67.
      assert.equal(await page.locator('[data-dashboard-layout="fixed"]').getAttribute('data-dashboard-margin'), '32');
      assert.equal(await page.locator('[data-dashboard-layout="fixed"]').getAttribute('data-dashboard-ratio'), '60/40');
      assert.equal(await page.locator('[data-dashboard-layout="fixed"]').getAttribute('data-dashboard-max-width'), 'full');

      // Verify the fluid 60/40 layout and the unified Calendar + Agenda.
      const columnsBox = await page.locator('[data-dashboard-columns]').boundingBox();
      const tasksBox = await page.locator('[data-panel-id="tasks"]').boundingBox();
      const calendarBox = await page.locator('[data-panel-id="calendar"]').boundingBox();
      const timerBox = await page.getByRole('region', { name: 'Enfoque' }).boundingBox();
      const agendaBox = await page.locator('[data-panel-id="agenda"]').boundingBox();
      assert.ok(columnsBox && tasksBox && calendarBox && timerBox && agendaBox);
      assert.ok(columnsBox.width > 1350, `Expected fluid width at 1920px, got ${columnsBox.width}`);
      assert.ok(tasksBox.x < calendarBox.x, 'Tasks column must be left of right column');
      assert.ok(Math.abs(agendaBox.x - calendarBox.x) <= 4, 'Calendar and Agenda must be unified in the right column');
      assert.ok(agendaBox.y >= calendarBox.y + calendarBox.height - 4, 'Agenda must sit directly below Calendar');
      assert.ok(timerBox.y >= agendaBox.y + agendaBox.height - 4, 'Focus Timer must sit below unified Calendar + Agenda');
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        'No horizontal scroll at 1920px',
      );

      if (shotDir) {
        await page.getByRole('region', { name: /420 EXP/ }).getByText('420', { exact: true }).waitFor();
        await page.screenshot({ path: path.join(shotDir, 'dashboard-1920-dark-detailed.png'), fullPage: false });
      }

      const timerSurface = page.getByRole('region', { name: 'Enfoque' });
      const filters = await timerSurface.evaluate(element => {
        const root = document.documentElement;
        const original = { style: root.dataset.interfaceStyle, performance: root.dataset.performance };
        try {
          return ['glass', 'solid', 'wallpaper'].flatMap(style => ['quality', 'efficiency'].map(performance => {
            root.dataset.interfaceStyle = style;
            root.dataset.performance = performance;
            return { style, performance, blur: getComputedStyle(element).backdropFilter };
          }));
        } finally {
          root.dataset.interfaceStyle = original.style;
          root.dataset.performance = original.performance;
        }
      });
      for (const { style, performance, blur } of filters) {
        if (style === 'glass' && performance === 'quality') assert.match(blur, /^blur\(/);
        else assert.equal(blur, 'none', `${style}/${performance} must disable backdrop blur`);
      }

      // Start focus timer & fill exam draft before switching density to verify state preservation.
      const timerSection = page.getByRole('region', { name: 'Enfoque' });
      await timerSection.getByRole('button', { name: 'Empezar', exact: true }).click();
      await timerSection.getByRole('button', { name: 'Pausar', exact: true }).waitFor();
      const gradeInput = page.getByLabel('Nota de Examen de UD2-3 DAS');
      await gradeInput.fill('8.5');
      assert.equal(await gradeInput.inputValue(), '8.5');

      // Switch to Light theme + Essential density via Settings & return.
      await page.evaluate(() => localStorage.setItem('academic-autopilot-theme-v18', 'light'));
      await page.locator('aside[aria-label="Barra lateral"] button[aria-haspopup="menu"]').first().click();
      await page.getByRole('menuitem', { name: 'Ajustes', exact: true }).click();
      await page.waitForURL('**/settings');
      const settings = page.getByRole('tabpanel');
      await settings.getByText('Opciones avanzadas', { exact: true }).click();
      await settings.getByRole('tablist', { name: 'Densidad de interfaz' }).getByRole('tab', { name: 'Compacta', exact: true }).click();
      await page.waitForFunction(() => document.documentElement.dataset.density === 'essential');
      await page.locator('a[href="/"]:visible').first().click();
      await page.waitForURL(url => url.pathname === '/');
      await page.locator('[data-dashboard-density="essential"]').waitFor({ timeout: 20000 });
      await page.waitForTimeout(450);

      // Timer still running, no duplicate session POST, focus/break controls available in Essential.
      const essentialTimer = page.getByRole('region', { name: 'Enfoque' });
      await essentialTimer.getByRole('button', { name: 'Pausar', exact: true }).waitFor();
      assert.equal(focusPosts, 0, 'Running timer must not duplicate session POST');
      await essentialTimer.getByRole('button', { name: 'Pausar', exact: true }).click();
      await essentialTimer.getByRole('button', { name: 'Reiniciar temporizador' }).click();
      await essentialTimer.getByRole('button', { name: '5 min', exact: true }).click();
      await essentialTimer.getByText('05:00', { exact: true }).waitFor();
      await essentialTimer.getByRole('button', { name: '25 min', exact: true }).click();
      await essentialTimer.getByText('25:00', { exact: true }).waitFor();

      if (shotDir) {
        await page.getByRole('region', { name: /420 EXP/ }).getByText('420', { exact: true }).waitFor();
        await page.screenshot({ path: path.join(shotDir, 'dashboard-1920-light-essential.png'), fullPage: false });
      }

      // Switch back to Detailed in Light theme for 1920 light detailed screenshot.
      await page.evaluate(() => {
        const current = JSON.parse(localStorage.getItem('academic-autopilot-preferences') || '{}');
        localStorage.setItem('academic-autopilot-preferences', JSON.stringify({ ...current, density: 'detailed' }));
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-dashboard-density="detailed"]').waitFor({ timeout: 20000 });
      await nextTask.getByText('Próxima tarea', { exact: true }).waitFor();
      await page.getByRole('region', { name: 'Estadísticas de estudio' }).waitFor();
      if (shotDir) {
        await page.getByRole('region', { name: /420 EXP/ }).getByText('420', { exact: true }).waitFor();
        await page.screenshot({ path: path.join(shotDir, 'dashboard-1920-light-detailed.png'), fullPage: false });
      }

      // Day selection regression: future day updates AgendaTimeline; past days disabled with limitation notice.
      const calendarPanel = page.locator('[data-panel-id="calendar"]');
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const tomorrowDay = String(tomorrow.getDate());
      const tomorrowButton = calendarPanel.locator('button[aria-pressed]:not([disabled])').filter({ hasText: new RegExp(`\\b${tomorrowDay}$`) }).first();
      if (await tomorrowButton.count()) {
        await tomorrowButton.click();
        await page.waitForFunction(
          day => {
            const h3 = document.querySelector('[data-panel-id="agenda"] h3');
            return Boolean(h3 && h3.textContent && h3.textContent !== 'Agenda de hoy' && h3.textContent.includes(day));
          },
          tomorrowDay,
        );
      }
      await calendarPanel.getByRole('button', { name: 'Semana anterior' }).click();
      await calendarPanel.locator('button[aria-pressed][disabled]').first().waitFor();
      assert.ok((await calendarPanel.locator('button[aria-pressed][disabled]').count()) > 0, 'Past days must be disabled');

      assert.deepEqual(errors, [], 'Dashboard 1920px browser errors');
    } finally {
      await context.close();
    }
  }

  // 2. Desktop and mobile captures, with materials and performance profiles exercised separately.
  for (const cfg of [
    { width: 2560, height: 1440, theme: 'dark', density: 'detailed', reducedMotion: 'no-preference', shot: 'dashboard-2560-dark-detailed.png' },
    { width: 2560, height: 1440, theme: 'light', density: 'detailed', reducedMotion: 'no-preference', shot: 'dashboard-2560-light-detailed.png' },
    { width: 390, height: 844, theme: 'dark', density: 'essential', reducedMotion: 'reduce', shot: 'dashboard-390-dark-essential.png' },
    ...[1366, 390, 430].flatMap(width => ['light', 'dark'].map(theme => ({
      width,
      height: { 1366: 768, 390: 844, 430: 932 }[width],
      theme,
      density: 'detailed',
      reducedMotion: 'no-preference',
      shot: `dashboard-${width}-${theme}-detailed.png`,
    }))),
  ]) {
    const context = await browser.newContext({
      viewport: { width: cfg.width, height: cfg.height },
      serviceWorkers: 'block',
      reducedMotion: cfg.reducedMotion,
    });
    try {
      await context.addInitScript(({ token, user, savedOldLayout, theme, density }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        localStorage.setItem('layout_dashboard', savedOldLayout);
        localStorage.setItem('academic-autopilot-theme-v18', theme);
        localStorage.setItem(
          'academic-autopilot-preferences',
          JSON.stringify({
            density,
            gradients: false,
            interfaceStyle: 'glass',
            performanceProfile: 'auto',
            animationLevel: 'standard',
          }),
        );
        localStorage.setItem(
          'autopilot:gamification:' + user.id,
          JSON.stringify({ xp: 420, awardedTasks: [], equippedBadge: null, equippedTheme: null }),
        );
      }, { token, user, savedOldLayout, theme: cfg.theme, density: cfg.density });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
      await page.locator(`[data-dashboard-density="${cfg.density}"]`).waitFor({ timeout: 30000 });
      await page.locator('[data-panel-id="tasks"]').getByText('Práctica 1. Espacios y elementos del SCE').waitFor({ timeout: 20000 });
      await page.getByRole('region', { name: 'Estadísticas de estudio' }).waitFor();

      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `No horizontal scroll at ${cfg.width}px`,
      );
      assert.equal(await page.evaluate(() => localStorage.getItem('layout_dashboard')), savedOldLayout);

      const columnsBox = await page.locator('[data-dashboard-columns]').boundingBox();
      const tasksBox = await page.locator('[data-panel-id="tasks"]').boundingBox();
      const calendarBox = await page.locator('[data-panel-id="calendar"]').boundingBox();
      assert.ok(columnsBox && tasksBox && calendarBox);
      if (cfg.width >= 2560) {
        assert.ok(columnsBox.width > 1950, `Expected fluid width at 2560px without 1600/1720 cap, got ${columnsBox.width}`);
        assert.ok(tasksBox.x < calendarBox.x, 'Two columns expected at 2560px');
      } else if (cfg.width >= 1024) {
        assert.ok(tasksBox.x < calendarBox.x, `Two columns expected at ${cfg.width}px`);
      } else {
        const timer = await page.getByRole('region', { name: 'Enfoque' }).boundingBox();
        assert.ok(timer && timer.y >= tasksBox.y + tasksBox.height - 4, 'Mobile stacks the columns');
        assert.ok(calendarBox.y >= timer.y + timer.height - 4, 'Mobile puts Pomodoro before Calendar');
      }

      if (cfg.reducedMotion === 'reduce') {
        assert.equal(await page.locator('html').getAttribute('data-system-reduced-motion'), 'true');
      }

      if (shotDir) {
        await page.getByRole('region', { name: /420 EXP/ }).getByText('420', { exact: true }).waitFor();
        await page.screenshot({ path: path.join(shotDir, cfg.shot), fullPage: cfg.width < 1024, animations: 'disabled' });
      }
      assert.deepEqual(errors, [], `Dashboard ${cfg.width}px browser errors`);
    } finally {
      await context.close();
    }
  }

  // 3. Fase 2.1D: personalización del Dashboard (valores extremos, normalización de
  // preferencias corruptas/antiguas y ausencia de desbordamientos en 390, 1024, 1920 y 2560 px).
  const customCases = [
    {
      name: '390-extreme',
      width: 390,
      height: 844,
      prefs: { dashboardMargin: 64, dashboardColumnRatio: 70, dashboardMaxWidth: '1400' },
      expected: { margin: '64', ratio: '70/30', maxWidth: '1400' },
      stacked: true,
      shot: 'dashboard-2-1d-390-extreme.png',
    },
    {
      name: '1024-default',
      width: 1024,
      height: 768,
      prefs: {},
      expected: { margin: '32', ratio: '60/40', maxWidth: 'full' },
      stacked: false,
      shot: 'dashboard-2-1d-1024-default.png',
    },
    {
      name: '1024-extreme-max',
      width: 1024,
      height: 768,
      prefs: { dashboardMargin: 999, dashboardColumnRatio: 95, dashboardMaxWidth: '1400' },
      expected: { margin: '64', ratio: '70/30', maxWidth: '1400' },
      stacked: false,
      shot: 'dashboard-2-1d-1024-extreme.png',
    },
    {
      name: '1024-extreme-min',
      width: 1024,
      height: 768,
      prefs: { dashboardMargin: 2, dashboardColumnRatio: 10, dashboardMaxWidth: 'invalid' },
      expected: { margin: '8', ratio: '50/50', maxWidth: 'full' },
      stacked: false,
    },
    {
      name: '1920-70-30-1400',
      width: 1920,
      height: 1080,
      prefs: { dashboardMargin: 64, dashboardColumnRatio: 70, dashboardMaxWidth: '1400' },
      expected: { margin: '64', ratio: '70/30', maxWidth: '1400' },
      stacked: false,
      maxContainerWidth: 1401,
      ratioMin: 2.0,
      shot: 'dashboard-2-1d-1920-70-30-1400.png',
    },
    {
      name: '1920-50-50-full',
      width: 1920,
      height: 1080,
      prefs: { dashboardMargin: 8, dashboardColumnRatio: 50, dashboardMaxWidth: 'full' },
      expected: { margin: '8', ratio: '50/50', maxWidth: 'full' },
      stacked: false,
      equalColumns: true,
    },
    {
      name: '2560-65-35-1800',
      width: 2560,
      height: 1440,
      prefs: { dashboardMargin: 48, dashboardColumnRatio: 65, dashboardMaxWidth: '1800' },
      expected: { margin: '48', ratio: '65/35', maxWidth: '1800' },
      stacked: false,
      maxContainerWidth: 1801,
      shot: 'dashboard-2-1d-2560-65-35-1800.png',
    },
  ];

  for (const cfg of customCases) {
    const context = await browser.newContext({
      viewport: { width: cfg.width, height: cfg.height },
      serviceWorkers: 'block',
      reducedMotion: 'no-preference',
    });
    try {
      await context.addInitScript(({ token, user, savedOldLayout, prefs }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        localStorage.setItem('layout_dashboard', savedOldLayout);
        localStorage.setItem('academic-autopilot-theme-v18', 'dark');
        localStorage.setItem(
          'academic-autopilot-preferences',
          JSON.stringify({
            density: 'detailed',
            gradients: false,
            interfaceStyle: 'glass',
            performanceProfile: 'quality',
            animationLevel: 'standard',
            ...prefs,
          }),
        );
        localStorage.setItem(
          'autopilot:gamification:' + user.id,
          JSON.stringify({ xp: 420, awardedTasks: [], equippedBadge: null, equippedTheme: null }),
        );
      }, { token, user, savedOldLayout, prefs: cfg.prefs });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
      const root = page.locator('[data-dashboard-layout="fixed"]');
      await root.waitFor({ timeout: 30000 });
      await page.locator('[data-panel-id="tasks"]').getByText('Práctica 1. Espacios y elementos del SCE').waitFor({ timeout: 20000 });
      await page.waitForTimeout(350);

      assert.equal(await root.getAttribute('data-dashboard-margin'), cfg.expected.margin, `${cfg.name} margin`);
      assert.equal(await root.getAttribute('data-dashboard-ratio'), cfg.expected.ratio, `${cfg.name} ratio`);
      assert.equal(await root.getAttribute('data-dashboard-max-width'), cfg.expected.maxWidth, `${cfg.name} maxWidth`);
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `No horizontal scroll in ${cfg.name} (${cfg.width}px)`,
      );

      const rootBox = await root.boundingBox();
      const tasksBox = await page.locator('[data-panel-id="tasks"]').boundingBox();
      const calendarBox = await page.locator('[data-panel-id="calendar"]').boundingBox();
      assert.ok(rootBox && tasksBox && calendarBox, `${cfg.name} bounding boxes`);

      if (cfg.stacked) {
        assert.ok(calendarBox.y >= tasksBox.y + tasksBox.height - 4, `${cfg.name} must stack in 1 column`);
      } else {
        assert.ok(tasksBox.x < calendarBox.x, `${cfg.name} must keep 2 columns`);
      }
      if (cfg.maxContainerWidth) {
        assert.ok(rootBox.width <= cfg.maxContainerWidth, `${cfg.name} width ${rootBox.width} <= ${cfg.maxContainerWidth}`);
      }
      if (cfg.equalColumns) {
        assert.ok(Math.abs(tasksBox.width - calendarBox.width) <= 8, `${cfg.name} equal columns: ${tasksBox.width} vs ${calendarBox.width}`);
      }
      if (cfg.ratioMin) {
        assert.ok(tasksBox.width / calendarBox.width >= cfg.ratioMin, `${cfg.name} left/right ratio >= ${cfg.ratioMin}`);
      }
      if (shotDir && cfg.shot) {
        await page.screenshot({ path: path.join(shotDir, cfg.shot), fullPage: false });
      }
      assert.deepEqual(errors, [], `${cfg.name} browser errors`);
    } finally {
      await context.close();
    }
  }
  await verifyDashboardActions(browser, { WEB, request, token, user, course });
}

module.exports = { verifyDashboard };
