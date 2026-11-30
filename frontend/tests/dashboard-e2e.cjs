const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function verifyDashboard(browser, { WEB, request, output }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `dashboard-${Date.now()}@example.com`,
    password: 'DashboardTest123',
    full_name: 'Alumno Dashboard',
  });
  const user = await request('/auth/me', token);

  const course = await request('/courses', token, 'POST', {
    name: 'Historia',
    color: '#0a84ff',
  });
  const dueSoon = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await request('/tasks', token, 'POST', {
    title: 'Estudiar Revolución Industrial',
    course_id: course.id,
    priority: 'urgent',
    estimated_minutes: 45,
    due_at: dueSoon,
  });
  await request('/tasks', token, 'POST', {
    title: 'Ejercicios de ecuaciones',
    course_id: course.id,
    priority: 'short_task',
    estimated_minutes: 30,
    due_at: dueSoon,
  });
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  await request('/grades', token, 'POST', {
    title: 'Examen Tema 2',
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

  const shotDir = output ? path.join(output, 'dashboard') : null;
  if (shotDir) await fs.mkdir(shotDir, { recursive: true });

  // 1. Desktop 1440px: fixed layout ignores old saved layout, preserves it,
  // verifies density switch without losing state, collapsible ContextPanel,
  // materials, themes, and captures comparable screenshots + localized perf.
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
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
          localStorage.setItem('academic-autopilot-theme-v18', 'light');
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
        sessionStorage.setItem(`atlantium:cookie-welcome:${user.id}`, '1');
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
      await page.getByText('Estudiar Revolución Industrial').waitFor({ timeout: 20000 });
      await page.getByText('Examen Tema 2').waitFor({ timeout: 20000 });
      await page.waitForTimeout(500);

      // Verify preserved identifiers & old saved layout untouched and ignored.
      for (const id of ['hero', 'tasks', 'calendar', 'agenda']) {
        assert.equal(await page.locator(`[data-panel-id="${id}"]`).count(), 1, `Missing panel id ${id}`);
      }
      assert.equal(await page.evaluate(() => localStorage.getItem('layout_dashboard')), savedOldLayout);
      assert.equal(await page.locator('html').getAttribute('data-gradients'), 'off');

      // Verify 2-column layout (tasks left of calendar/agenda) and lateral ContextPanel at 1440px.
      const tasksBox = await page.locator('[data-panel-id="tasks"]').boundingBox();
      const calendarBox = await page.locator('[data-panel-id="calendar"]').boundingBox();
      const agendaBox = await page.locator('[data-panel-id="agenda"]').boundingBox();
      const timerBox = await page.getByRole('region', { name: 'Modo Enfoque' }).boundingBox();
      const contextBox = await page.getByRole('complementary', { name: 'Panel de contexto' }).boundingBox();
      assert.ok(tasksBox && calendarBox && agendaBox && timerBox && contextBox);
      assert.ok(tasksBox.x < calendarBox.x, 'Tasks must be left of calendar at 1440px');
      assert.ok(timerBox.y >= agendaBox.y + agendaBox.height - 4, 'Timer must be below agenda');
      assert.ok(contextBox.x >= calendarBox.x + calendarBox.width - 4, 'ContextPanel must be lateral at 1440px');
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        'No horizontal scroll at 1440px',
      );

      if (shotDir) {
        await page.screenshot({ path: path.join(shotDir, 'dashboard-1440-detailed-light.png'), fullPage: false });
      }

      // Collapsible ContextPanel check.
      const contextToggle = page.getByRole('button', { name: 'Ocultar panel de contexto' });
      await contextToggle.click();
      await page.getByRole('button', { name: 'Mostrar panel de contexto' }).waitFor();
      await page.getByRole('button', { name: 'Mostrar panel de contexto' }).click();
      await page.getByRole('button', { name: 'Ocultar panel de contexto' }).waitFor();

      // Start focus timer & fill exam draft before switching density to verify state preservation.
      const timerSection = page.getByRole('region', { name: 'Modo Enfoque' });
      await timerSection.getByRole('button', { name: 'Empezar', exact: true }).click();
      await timerSection.getByRole('button', { name: 'Pausar', exact: true }).waitFor();
      const gradeInput = page.getByLabel('Nota de Examen Tema 2');
      await gradeInput.fill('8.5');
      assert.equal(await gradeInput.inputValue(), '8.5');

      // Switch density to Essential via Settings and return, verifying persistence & timer continuity.
      await page.locator('a[href="/settings"]:visible').first().click();
      await page.waitForURL('**/settings');
      await page.getByRole('button', { name: /Esencial/i }).first().click();
      await page.waitForFunction(() => document.documentElement.dataset.density === 'essential');
      await page.locator('a[href="/"]:visible').first().click();
      await page.waitForURL(url => url.pathname === '/');
      await page.locator('[data-dashboard-density="essential"]').waitFor({ timeout: 20000 });
      await page.waitForTimeout(450);

      // Timer still running, no duplicate session POST, all key controls accessible.
      const essentialTimer = page.getByRole('region', { name: 'Modo Enfoque' });
      await essentialTimer.getByRole('button', { name: 'Pausar', exact: true }).waitFor();
      assert.equal(focusPosts, 0, 'Running timer must not duplicate session POST');
      await essentialTimer.getByRole('button', { name: 'Pausar', exact: true }).click();
      await essentialTimer.getByRole('button', { name: 'Reiniciar temporizador' }).click();

      // Fix 2 regression: focus (25) and break (5) controls remain available in Essential density.
      await essentialTimer.getByRole('button', { name: '5', exact: true }).click();
      await essentialTimer.getByText('05:00', { exact: true }).waitFor();
      await essentialTimer.getByRole('button', { name: '25', exact: true }).click();
      await essentialTimer.getByText('25:00', { exact: true }).waitFor();

      // Fix 1 regression: selecting a future day updates AgendaTimeline; past days are disabled with limitation notice.
      const calendarPanel = page.locator('[data-panel-id="calendar"]');
      const agendaPanel = page.locator('[data-panel-id="agenda"]');
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const tomorrowDay = String(tomorrow.getDate());
      const tomorrowButton = calendarPanel.locator('button[aria-pressed]:not([disabled])').filter({ hasText: new RegExp(`\\b${tomorrowDay}$`) }).first();
      if (await tomorrowButton.count()) {
        await tomorrowButton.click();
        await page.waitForFunction(
          day => {
            const h3 = document.querySelector('[data-panel-id="agenda"] h3');
            return Boolean(h3 && h3.textContent && h3.textContent !== 'Hoy' && h3.textContent.includes(day));
          },
          tomorrowDay,
        );
      }
      await calendarPanel.getByRole('button', { name: 'Semana anterior' }).click();
      await calendarPanel.getByText('Solo se muestran bloques desde hoy según tu plan actual.').waitFor();
      const disabledPast = await calendarPanel.locator('button[aria-pressed][disabled]').count();
      assert.ok(disabledPast > 0, 'Past days must be disabled in WeekCalendar');
      await calendarPanel.getByRole('button', { name: 'Semana siguiente' }).click();
      await agendaPanel.waitFor();

      if (shotDir) {
        await page.screenshot({ path: path.join(shotDir, 'dashboard-1440-essential-light.png'), fullPage: false });
      }

      // Localized performance check on Dashboard (frame intervals during real interactions).
      const perf = await page.evaluate(async () => {
        const intervals = [];
        let last = performance.now();
        let running = true;
        function tick(now) {
          intervals.push(now - last);
          last = now;
          if (running) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
        const toggle = document.querySelector('button[aria-label*="panel de contexto"]');
        if (toggle) toggle.click();
        await new Promise(r => setTimeout(r, 220));
        const nextWeek = document.querySelector('button[aria-label="Semana siguiente"]');
        if (nextWeek) nextWeek.click();
        await new Promise(r => setTimeout(r, 220));
        const toggleAgain = document.querySelector('button[aria-label*="panel de contexto"]');
        if (toggleAgain) toggleAgain.click();
        await new Promise(r => setTimeout(r, 260));
        running = false;
        intervals.sort((a, b) => a - b);
        const median = intervals[Math.floor(intervals.length * 0.5)] || 0;
        const p95 = intervals[Math.floor(intervals.length * 0.95)] || 0;
        return { samples: intervals.length, medianMs: Number(median.toFixed(2)), p95Ms: Number(p95.toFixed(2)) };
      });
      if (shotDir) {
        await fs.writeFile(path.join(shotDir, 'dashboard-perf.json'), JSON.stringify(perf, null, 2));
      }
      assert.ok(perf.samples >= 10, 'Localized perf check must record frame samples');

      // Check Dark theme & Solid/Wallpaper materials + Detailed density screenshot.
      await page.evaluate(() => {
        localStorage.setItem('academic-autopilot-theme-v18', 'dark');
        const current = JSON.parse(localStorage.getItem('academic-autopilot-preferences') || '{}');
        localStorage.setItem('academic-autopilot-preferences', JSON.stringify({ ...current, density: 'detailed', interfaceStyle: 'solid' }));
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-dashboard-density="detailed"]').waitFor({ timeout: 20000 });
      await page.waitForTimeout(450);
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
      assert.equal(await page.locator('html').getAttribute('data-interface-style'), 'solid');
      if (shotDir) {
        await page.screenshot({ path: path.join(shotDir, 'dashboard-1440-detailed-dark.png'), fullPage: false });
      }

      assert.deepEqual(errors, [], 'Dashboard 1440px browser errors');
    } finally {
      await context.close();
    }
  }

  // 2. Responsive viewports: 1280, 1024, 390 + reduced motion check.
  for (const cfg of [
    { width: 1280, height: 840, density: 'detailed', reducedMotion: 'no-preference', shot: 'dashboard-1280-detailed-light.png' },
    { width: 1024, height: 840, density: 'detailed', reducedMotion: 'no-preference', shot: 'dashboard-1024-detailed-light.png' },
    { width: 390, height: 844, density: 'essential', reducedMotion: 'reduce', shot: 'dashboard-390-essential-light.png' },
  ]) {
    const context = await browser.newContext({
      viewport: { width: cfg.width, height: cfg.height },
      serviceWorkers: 'block',
      reducedMotion: cfg.reducedMotion,
    });
    try {
      await context.addInitScript(({ token, user, savedOldLayout, density }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        localStorage.setItem('layout_dashboard', savedOldLayout);
        localStorage.setItem('academic-autopilot-theme-v18', 'light');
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
        sessionStorage.setItem(`atlantium:cookie-welcome:${user.id}`, '1');
      }, { token, user, savedOldLayout, density: cfg.density });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
      await page.locator(`[data-dashboard-density="${cfg.density}"]`).waitFor({ timeout: 30000 });
      await page.getByText('Estudiar Revolución Industrial').waitFor({ timeout: 20000 });
      await page.waitForTimeout(450);

      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        `No horizontal scroll at ${cfg.width}px`,
      );
      assert.equal(await page.evaluate(() => localStorage.getItem('layout_dashboard')), savedOldLayout);

      const tasksBox = await page.locator('[data-panel-id="tasks"]').boundingBox();
      const calendarBox = await page.locator('[data-panel-id="calendar"]').boundingBox();
      assert.ok(tasksBox && calendarBox);
      if (cfg.width >= 1280) {
        assert.ok(tasksBox.x < calendarBox.x, `Two columns expected at ${cfg.width}px`);
      } else {
        assert.ok(calendarBox.y >= tasksBox.y + tasksBox.height - 4, `Stacked columns expected at ${cfg.width}px`);
      }

      if (cfg.reducedMotion === 'reduce') {
        assert.equal(await page.locator('html').getAttribute('data-system-reduced-motion'), 'true');
      }

      if (shotDir) {
        await page.screenshot({ path: path.join(shotDir, cfg.shot), fullPage: false });
      }
      assert.deepEqual(errors, [], `Dashboard ${cfg.width}px browser errors`);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyDashboard };
