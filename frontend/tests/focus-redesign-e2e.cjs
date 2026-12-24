const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function seedFocusUser(request) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `focus-redesign-${crypto.randomUUID()}@example.com`,
    password: 'FocusRedesign123',
    full_name: 'Estudiante Enfoque',
  });
  const user = await request('/auth/me', token);

  const course = await request('/courses', token, 'POST', {
    name: 'Matemáticas',
    color: '#2563eb',
    credits: 6,
  });

  const now = new Date();
  const due = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString();
  const task1 = await request('/tasks', token, 'POST', {
    title: 'Resolver ejercicios de derivadas',
    course_id: course.id,
    due_date: due,
    priority: 'urgent',
    estimated_minutes: 45,
  });
  const task2 = await request('/tasks', token, 'POST', {
    title: 'Repasar tema 4 de Historia',
    due_date: due,
    priority: 'short_task',
    estimated_minutes: 30,
  });

  const dayOfWeek = (now.getDay() + 6) % 7;
  await request('/schedule/blocks', token, 'POST', {
    day_of_week: dayOfWeek,
    start_time: '08:00',
    end_time: '23:30',
    label: 'Estudio',
    is_available: true,
  });

  await request('/focus/sessions', token, 'POST', { minutes: 25, mode: 'focus' });
  await request('/focus/sessions', token, 'POST', { minutes: 25, mode: 'focus' });

  return { token, user };
}

function audioTrackingInitScript() {
  return () => {
    window.__audioStats = { created: 0, closed: 0, active: 0 };
    const NativeAudioContext = window.AudioContext || window.webkitAudioContext;
    if (!NativeAudioContext) return;
    class TrackedAudioContext extends NativeAudioContext {
      constructor(...args) {
        super(...args);
        window.__audioStats.created += 1;
        window.__audioStats.active += 1;
      }
      close() {
        if (!this.__trackedClosed) {
          this.__trackedClosed = true;
          window.__audioStats.closed += 1;
          window.__audioStats.active = Math.max(0, window.__audioStats.active - 1);
        }
        return super.close();
      }
    }
    window.AudioContext = TrackedAudioContext;
    window.webkitAudioContext = TrackedAudioContext;
  };
}

async function verifyFocusRedesign(browser, { WEB, request, output } = {}) {
  const { token, user } = await seedFocusUser(request);

  // 1. Continuidad de temporizador + motor único de audio + persistencia por usuario + teclado + 7 días
  {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      serviceWorkers: 'block',
    });
    const pageErrors = [];
    try {
      await context.addInitScript(audioTrackingInitScript());
      await context.addInitScript(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      }, { token, user });

      const page = await context.newPage();
      await page.clock.install();
      page.on('pageerror', err => pageErrors.push(err.message));

      await page.goto(WEB + '/focus', { waitUntil: 'domcontentloaded' });
      await page.getByRole('heading', { name: 'Enfoque' }).waitFor();

      const main = page.getByRole('main');
      const timerKey = `autopilot:focus:timer:v1:${user.id}`;
      const prefsKey = `autopilot:focus:prefs:v1:${user.id}`;

      await main.getByText('Duraciones', { exact: true }).click();
      const focusMinutes = main.getByRole('spinbutton', { name: 'Concentración (min)' });
      const breakMinutes = main.getByRole('spinbutton', { name: 'Descanso (min)' });
      const saveDurations = main.getByRole('button', { name: 'Guardar', exact: true });
      await focusMinutes.fill('121');
      await breakMinutes.fill('60');
      await saveDurations.click();
      assert.equal(await focusMinutes.evaluate(input => input.validity.rangeOverflow), true);
      await main.getByText('25:00', { exact: true }).waitFor();
      await focusMinutes.fill('120');
      await breakMinutes.fill('5.5');
      await saveDurations.click();
      assert.equal(await breakMinutes.evaluate(input => input.validity.stepMismatch), true);
      await breakMinutes.fill('60');
      await saveDurations.click();
      await main.getByText('120:00', { exact: true }).waitFor();

      // Iniciar temporizador con la duración configurada
      await main.getByRole('button', { name: 'Empezar', exact: true }).click();
      await main.getByRole('button', { name: 'Pausar', exact: true }).waitFor();
      const startedSnapshot = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), timerKey);
      assert.equal(startedSnapshot.status, 'running');
      assert.equal(startedSnapshot.duration, 120 * 60);
      await page.clock.setSystemTime(startedSnapshot.endsAt - 90 * 60_000);
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

      // Abrir ambiente y reproducir audio
      const ambientToggle = main.getByRole('button', { name: /Ambiente de estudio/i });
      await ambientToggle.click();
      assert.equal(await ambientToggle.getAttribute('aria-expanded'), 'true');
      await main.getByRole('button', { name: 'Reproducir', exact: true }).click();
      await main.getByRole('button', { name: 'Pausar audio', exact: true }).waitFor();

      let audio = await page.evaluate(() => window.__audioStats);
      assert.equal(audio.created, 1, 'Solo debe existir un AmbientEngine');
      assert.equal(audio.active, 1, 'El motor de audio debe estar activo');
      assert.equal(audio.closed, 0);

      // Plegar ambiente: el audio sigue sonando sin cerrarse
      await ambientToggle.click();
      assert.equal(await ambientToggle.getAttribute('aria-expanded'), 'false');
      audio = await page.evaluate(() => window.__audioStats);
      assert.equal(audio.active, 1, 'Plegar el ambiente no debe detener el audio');
      assert.equal(audio.closed, 0);

      // Cambiar a Inmersivo: conserva temporizador y audio sin duplicar motor
      await main.getByRole('tab', { name: 'Inmersivo', exact: true }).click();
      await main.locator('[data-focus-view="immersive"]').waitFor();
      await main.getByRole('button', { name: 'Pausar', exact: true }).waitFor();
      // Una transformación residual en la entrada de ruta crea un bloque de
      // referencia para los descendientes fijos, incluso si mide cero de alto.
      const route = main.locator('[data-page-transition="/focus"]');
      await route.waitFor({ state: 'attached' });
      const residualTransform = await page.addStyleTag({
        content: '[data-page-transition="/focus"] { transform: translateY(-0.245px) !important; }',
      });
      try {
        const bounds = await main.locator('[data-focus-view="immersive"]').boundingBox();
        assert.ok(bounds && bounds.x === 0 && bounds.y === 0 && bounds.height === page.viewportSize().height,
          `Inmersivo debe ocupar el alto de la ventana aunque la ruta siga transformada: ${JSON.stringify(bounds)}`);
      } finally {
        await residualTransform.evaluate(el => el.remove());
      }
      const immersiveSnapshot = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), timerKey);
      assert.equal(immersiveSnapshot.id, startedSnapshot.id);
      assert.equal(immersiveSnapshot.status, 'running');
      audio = await page.evaluate(() => window.__audioStats);
      assert.equal(audio.created, 1, 'Cambiar a Inmersivo no debe duplicar AmbientEngine');
      assert.equal(audio.active, 1, 'Cambiar a Inmersivo no debe detener el audio');

      // Menú de opciones en Inmersivo + teclado (Escape cierra solo menú, mantiene Inmersivo)
      const optionsBtn = main.getByRole('button', { name: 'Opciones de enfoque', exact: true });
      await optionsBtn.focus();
      await page.keyboard.press('Enter');
      const options = page.getByRole('dialog', { name: 'Opciones de Modo Enfoque' });
      await options.waitFor();
      await main.getByRole('button', { name: 'Pausar audio', exact: true }).waitFor();
      audio = await page.evaluate(() => window.__audioStats);
      assert.equal(audio.created, 1);

      await options.getByRole('spinbutton', { name: 'Concentración (min)' }).fill('3');
      await options.getByRole('spinbutton', { name: 'Descanso (min)' }).fill('4');
      await options.getByRole('button', { name: 'Guardar' }).click();
      await options.getByRole('button', { name: 'Descanso 4 min' }).waitFor();
      await options.getByRole('button', { name: 'Enfoque 120 min' }).waitFor();
      const updatedSnapshot = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), timerKey);
      assert.equal(updatedSnapshot.id, startedSnapshot.id);
      assert.equal(updatedSnapshot.endsAt, startedSnapshot.endsAt);
      assert.equal(updatedSnapshot.duration, startedSnapshot.duration);
      const remainingRatio = await main.locator('svg circle[stroke-dashoffset]').evaluate(circle =>
        Number(circle.getAttribute('stroke-dashoffset')) / Number(circle.getAttribute('stroke-dasharray')));
      assert.ok(remainingRatio > 0.74 && remainingRatio <= 0.75, 'El anillo usa los 120 minutos de la sesión iniciada');

      await page.keyboard.press('Escape');
      await page.getByRole('dialog', { name: 'Opciones de Modo Enfoque' }).waitFor({ state: 'detached' });
      assert.equal(await main.locator('[data-focus-view="immersive"]').count(), 1, 'Escape en menú mantiene Inmersivo');

      // Cambiar densidad a Esencial desde menú de Inmersivo: guarda solo view en prefs de Enfoque y actualiza PreferencesProvider
      await optionsBtn.click();
      await page.getByRole('dialog', { name: 'Opciones de Modo Enfoque' }).getByRole('button', { name: 'Compacta', exact: true }).click();
      const storedPrefs = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), prefsKey);
      assert.equal(storedPrefs.view, 'immersive');
      assert.equal('density' in storedPrefs, false, 'No debe persistirse density en autopilot:focus:prefs');
      const globalPrefs = await page.evaluate(() => JSON.parse(localStorage.getItem('academic-autopilot-preferences')));
      assert.equal(globalPrefs.density, 'essential');

      await page.keyboard.press('Escape');
      await options.waitFor({ state: 'detached' });
      await main.getByRole('button', { name: 'Pausar', exact: true }).click();
      await main.getByRole('button', { name: 'Continuar', exact: true }).waitFor();
      const paused = await page.evaluate(k => JSON.parse(localStorage.getItem(k)), timerKey);

      // Inyectar una clave density antigua en prefs locales: debe ignorarse al recargar
      await page.evaluate(k => {
        const current = JSON.parse(localStorage.getItem(k) || '{}');
        localStorage.setItem(k, JSON.stringify({ ...current, density: 'detailed' }));
      }, prefsKey);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await main.locator('[data-focus-view="immersive"][data-focus-density="essential"]').waitFor();
      await main.getByRole('button', { name: 'Continuar', exact: true }).waitFor();
      assert.deepEqual(await page.evaluate(k => JSON.parse(localStorage.getItem(k)), timerKey), paused);
      assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), false);

      // Salir de Inmersivo a Habitual
      await main.getByRole('button', { name: 'Salir del modo inmersivo', exact: true }).click();
      await main.locator('[data-focus-view="habitual"][data-focus-density="essential"]').waitFor();
      await main.getByRole('button', { name: 'Reiniciar temporizador' }).click();
      await main.getByText('03:00', { exact: true }).waitFor();

      // Coherencia con Ajustes: Ajustes refleja Esencial, cambia a Detallada y Enfoque lo hereda
      await page.locator('aside[aria-label="Barra lateral"] button[aria-haspopup="menu"]').first().click();
      await page.getByRole('menuitem', { name: 'Ajustes', exact: true }).click();
      await page.waitForURL('**/settings');
      assert.equal(await page.evaluate(() => document.documentElement.dataset.density), 'essential');
      const settings = page.getByRole('tabpanel');
      await settings.getByText('Opciones avanzadas', { exact: true }).click();
      await settings.getByRole('tablist', { name: 'Densidad de interfaz' }).getByRole('tab', { name: 'Completa', exact: true }).click();
      assert.equal(await page.evaluate(() => document.documentElement.dataset.density), 'detailed');

      await page.locator('a[href="/focus"]:visible').first().click();
      await page.waitForURL('**/focus');
      await main.locator('[data-focus-view="habitual"][data-focus-density="detailed"]').waitFor();
      const historyBtn = main.getByRole('button', { name: /Últimos 7 días/i });
      await historyBtn.click();
      assert.equal(await historyBtn.getAttribute('aria-expanded'), 'true');
      await page.locator('#focus-history-panel').waitFor();

      // Reproducir audio y navegar fuera de /focus: el motor se detiene limpiamente
      await main.getByRole('button', { name: /Ambiente de estudio/i }).click();
      await main.getByRole('button', { name: 'Reproducir', exact: true }).click();
      await main.getByRole('button', { name: 'Pausar audio', exact: true }).waitFor();
      const beforeLeave = await page.evaluate(() => window.__audioStats);
      assert.equal(beforeLeave.active, 1);

      await page.locator('aside[aria-label="Barra lateral"] button[aria-haspopup="menu"]').first().click();
      await page.getByRole('menuitem', { name: 'Ajustes', exact: true }).click();
      await page.waitForURL('**/settings');
      await page.locator('[data-focus-view]').waitFor({ state: 'detached' });
      const afterLeave = await page.evaluate(() => window.__audioStats);
      assert.equal(afterLeave.active, 0, 'Al abandonar /focus el audio debe detenerse');
      assert.equal(afterLeave.closed, beforeLeave.created);
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  }

  // 2. Fullscreen API: independiente, Escape solo sale de fullscreen, botón Salir sale de ambos, rechazo y API ausente
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
    const pageErrors = [];
    try {
      await context.addInitScript(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');

        let fsEl = null;
        window.__fsCalls = { request: 0, exit: 0, shouldReject: false };
        Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => true });
        Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsEl });
        Element.prototype.requestFullscreen = async function () {
          window.__fsCalls.request += 1;
          if (window.__fsCalls.shouldReject) throw new Error('Fullscreen rejected');
          fsEl = document.documentElement;
          document.dispatchEvent(new Event('fullscreenchange'));
        };
        document.exitFullscreen = async function () {
          window.__fsCalls.exit += 1;
          fsEl = null;
          document.dispatchEvent(new Event('fullscreenchange'));
        };
        window.__simulateBrowserEscapeFullscreen = () => {
          fsEl = null;
          document.dispatchEvent(new Event('fullscreenchange'));
        };
        window.__simulateExternalFullscreen = () => {
          fsEl = document.documentElement;
          document.dispatchEvent(new Event('fullscreenchange'));
        };
      }, { token, user });

      const page = await context.newPage();
      page.on('pageerror', err => pageErrors.push(err.message));

      await page.goto(WEB + '/focus', { waitUntil: 'domcontentloaded' });
      const main = page.getByRole('main');
      await main.getByRole('tab', { name: 'Inmersivo', exact: true }).click();
      await main.locator('[data-focus-view="immersive"]').waitFor();
      assert.equal(await page.evaluate(() => window.__fsCalls.request), 0, 'Inmersivo no debe activar fullscreen automáticamente');

      // Activar pantalla completa manualmente
      await main.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
      assert.equal(await page.evaluate(() => window.__fsCalls.request), 1);
      await main.getByRole('button', { name: 'Salir de pantalla completa', exact: true }).waitFor();

      // Escape del navegador sale solo de fullscreen y mantiene Inmersivo
      await page.evaluate(() => window.__simulateBrowserEscapeFullscreen());
      await main.getByRole('button', { name: 'Pantalla completa', exact: true }).waitFor();
      assert.equal(await main.locator('[data-focus-view="immersive"]').count(), 1);

      // Re-entrar fullscreen y pulsar Salir: sale de Inmersivo y de fullscreen
      await main.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
      await main.getByRole('button', { name: 'Salir de pantalla completa', exact: true }).waitFor();
      await main.getByRole('button', { name: 'Salir del modo inmersivo', exact: true }).click();
      await main.locator('[data-focus-view="habitual"]').waitFor();
      assert.equal(await page.evaluate(() => window.__fsCalls.exit), 1);
      assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), false);

      // Rechazo de Fullscreen API: muestra aviso discreto, mantiene botón habilitado y permite reintentar
      await page.evaluate(() => { window.__fsCalls.shouldReject = true; });
      await main.getByRole('tab', { name: 'Inmersivo', exact: true }).click();
      const fsBtn = main.getByRole('button', { name: 'Pantalla completa', exact: true });
      await fsBtn.click();
      await main.getByText(/No se pudo activar la pantalla completa/i).waitFor();
      assert.equal(await fsBtn.isDisabled(), false, 'El botón no debe quedar bloqueado tras un rechazo');
      assert.equal(await main.locator('[data-focus-view="immersive"]').count(), 1);

      await page.evaluate(() => { window.__fsCalls.shouldReject = false; });
      await fsBtn.click();
      await main.getByRole('button', { name: 'Salir de pantalla completa', exact: true }).waitFor();

      // Salir de Inmersivo para probar navegación SPA desde Habitual con pantalla completa propia
      await main.getByRole('button', { name: 'Salir del modo inmersivo', exact: true }).click();
      await main.locator('[data-focus-view="habitual"]').waitFor();
      await main.getByRole('button', { name: 'Pantalla completa', exact: true }).click();
      await main.getByRole('button', { name: 'Salir de pantalla completa', exact: true }).waitFor();

      // Al abandonar /focus, cierra la pantalla completa iniciada por esta vista
      const exitsBeforeLeaveOwn = await page.evaluate(() => window.__fsCalls.exit);
      await page.locator('aside[aria-label="Barra lateral"] button[aria-haspopup="menu"]').first().click();
      await page.getByRole('menuitem', { name: 'Ajustes', exact: true }).click();
      await page.waitForURL('**/settings');
      await page.locator('[data-focus-view]').waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => window.__fsCalls.exit), exitsBeforeLeaveOwn + 1);
      assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), false);

      // Al abandonar /focus, NO cierra una pantalla completa iniciada externamente
      await page.locator('a[href="/focus"]:visible').first().click();
      await page.waitForURL('**/focus');
      await main.locator('[data-focus-view="habitual"]').waitFor();
      await page.evaluate(() => window.__simulateExternalFullscreen());
      const exitsBeforeLeaveExternal = await page.evaluate(() => window.__fsCalls.exit);
      await page.locator('aside[aria-label="Barra lateral"] button[aria-haspopup="menu"]').first().click();
      await page.getByRole('menuitem', { name: 'Ajustes', exact: true }).click();
      await page.waitForURL('**/settings');
      await page.locator('[data-focus-view]').waitFor({ state: 'detached' });
      assert.equal(await page.evaluate(() => window.__fsCalls.exit), exitsBeforeLeaveExternal);
      assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), true);
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  }

  // 3. Fullscreen API no disponible (ej. iPhone Safari) + movimiento reducido
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    const pageErrors = [];
    try {
      await context.addInitScript(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, get: () => false });
        Object.defineProperty(Element.prototype, 'requestFullscreen', { configurable: true, value: undefined });
      }, { token, user });

      const page = await context.newPage();
      page.on('pageerror', err => pageErrors.push(err.message));

      await page.goto(WEB + '/focus', { waitUntil: 'domcontentloaded' });
      const main = page.getByRole('main');
      await main.locator('[data-focus-view="habitual"]').waitFor();
      assert.equal(await main.getByRole('button', { name: /pantalla completa/i }).count(), 0);

      // Movimiento reducido desactiva transición del anillo
      const ringTransition = await main.locator('svg circle').nth(1).evaluate(el => el.style.transition);
      assert.equal(ringTransition, 'none');

      // Inmersivo sigue funcionando sin Fullscreen API
      await main.getByRole('tab', { name: 'Inmersivo', exact: true }).click();
      await main.locator('[data-focus-view="immersive"]').waitFor();
      assert.equal(await main.getByRole('button', { name: /pantalla completa/i }).count(), 0);
      assert.deepEqual(pageErrors, []);
    } finally {
      await context.close();
    }
  }

  // 4. Capturas comparables en ambos modos, temas, anchos móviles y perfiles.
  if (output) {
    const shotDir = path.join(output, 'focus-screenshots');
    await fs.mkdir(shotDir, { recursive: true });
    const viewports = [
      { label: '1920x1080', width: 1920, height: 1080 },
      { label: '2560x1440', width: 2560, height: 1440 },
      { label: '390px', width: 390, height: 844 },
      { label: '430px', width: 430, height: 932 },
    ];
    for (const theme of ['light', 'dark']) {
      const variants = [
        ...viewports,
        { label: '430px-ahorro', width: 430, height: 932, performance: 'efficiency' },
        { label: '430px-solido', width: 430, height: 932, style: 'solid' },
        { label: '1920x1080-fondo', width: 1920, height: 1080, style: 'wallpaper', reducedMotion: 'reduce' },
      ];
      for (const vp of variants) {
        const context = await browser.newContext({
          viewport: { width: vp.width, height: vp.height },
          colorScheme: theme,
          reducedMotion: vp.reducedMotion,
          serviceWorkers: 'block',
        });
        try {
          await context.addInitScript(({ token, user, theme, style, performance }) => {
            localStorage.setItem('autopilot_token', token);
            localStorage.setItem('autopilot_user', JSON.stringify(user));
            localStorage.setItem('hasCompletedOnboarding_v1', 'true');
            localStorage.setItem('theme', theme);
            localStorage.setItem('academic-autopilot-theme-v18', theme);
            localStorage.setItem('academic-autopilot-preferences', JSON.stringify({
              interfaceStyle: style,
              performanceProfile: performance,
              animationLevel: 'fluid',
            }));
            localStorage.setItem(
              `autopilot:focus:prefs:v1:${user.id}`,
              JSON.stringify({ view: 'habitual', density: 'detailed' }),
            );
          }, { token, user, theme, style: vp.style ?? 'glass', performance: vp.performance ?? 'auto' });

          const page = await context.newPage();
          await page.goto(WEB + '/focus', { waitUntil: 'domcontentloaded' });
          const habitual = page.locator('[data-focus-view="habitual"]');
          await habitual.waitFor();
          await page.waitForFunction(({ theme, style, performance }) => {
            const root = document.documentElement;
            return root.classList.contains('dark') === (theme === 'dark')
              && root.dataset.interfaceStyle === style
              && root.dataset.performanceSelected === performance;
          }, { theme, style: vp.style ?? 'glass', performance: vp.performance ?? 'auto' });
          await habitual.getByText('50 min', { exact: true }).first().waitFor();
          assert.ok(await habitual.evaluate(el => el.scrollWidth <= el.clientWidth + 1), vp.label);
          if (vp.performance === 'efficiency' || vp.reducedMotion === 'reduce') {
            assert.equal(await habitual.locator('svg circle[stroke-dashoffset]').evaluate(el => el.style.transition), 'none');
          }
          await page.screenshot({
            path: path.join(shotDir, `focus-habitual-${theme}-${vp.label}.png`),
            fullPage: true,
          });
          if (vp.label === '1920x1080') {
            await habitual.getByRole('button', { name: /Ambiente de estudio/i }).click();
            await habitual.getByRole('button', { name: /Últimos 7 días/i }).click();
            await habitual.getByRole('slider', { name: 'Volumen del ambiente' }).waitFor();
            await habitual.locator('#focus-history-panel').waitFor();
            await page.screenshot({
              path: path.join(shotDir, `focus-habitual-${theme}-1920x1080-paneles.png`),
              fullPage: true,
              animations: 'disabled',
            });
          }

          await page.getByRole('main').getByRole('tab', { name: 'Inmersivo', exact: true }).click();
          const immersive = page.locator('[data-focus-view="immersive"]');
          await immersive.waitFor();
          assert.ok(await immersive.evaluate(el => el.scrollWidth <= el.clientWidth + 1), vp.label);
          await page.screenshot({
            path: path.join(shotDir, `focus-immersive-${theme}-${vp.label}.png`),
            animations: 'disabled',
          });
          if (vp.width <= 430) {
            await immersive.getByRole('button', { name: 'Opciones de enfoque' }).click();
            const options = immersive.getByRole('dialog', { name: 'Opciones de Modo Enfoque' });
            await options.waitFor();
            await page.screenshot({
              path: path.join(shotDir, `focus-immersive-${theme}-${vp.label}-opciones.png`),
              animations: 'disabled',
            });
            const box = await options.boundingBox();
            assert.ok(box && box.x >= -1 && box.x + box.width <= vp.width + 1, `${vp.label} ${JSON.stringify(box)}`);
          }
        } finally {
          await context.close();
        }
      }
    }
  }
}

module.exports = { verifyFocusRedesign };
