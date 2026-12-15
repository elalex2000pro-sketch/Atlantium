const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const categories = [
  ['general', 'General y apariencia'],
  ['performance', 'Rendimiento y animaciones'],
  ['integrations', 'Integraciones y herramientas'],
  ['desktop', 'Aplicación'],
  ['account', 'Sincronización y cuenta'],
];

async function verifyDesktopFrames(browser, WEB, token, user) {
  for (const custom of [true, false]) {
    const context = await browser.newContext({
      viewport: { width: 700, height: 1000 }, serviceWorkers: 'block', reducedMotion: 'reduce',
    });
    try {
      await context.addInitScript(({ token, user, custom }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        window.actions = [];
        window.autopilotDesktop = {
          async getWindowPreferences() {
            return {
              useCustomTitlebar: custom, effectiveCustomTitlebar: custom,
              preferredCustomTitlebar: !custom, requiresNativeFrame: false,
            };
          },
          minimize: () => window.actions.push('minimize'),
          toggleMaximize: () => window.actions.push('maximize'),
          close: () => window.actions.push('close'),
        };
      }, { token, user, custom });
      const page = await context.newPage();
      await page.goto(WEB + '/settings', { waitUntil: 'domcontentloaded' });
      await page.getByRole('tab', { name: /Aplicación/ }).click();
      await page.getByText('Marco actual · ' + (custom ? 'Personalizado' : 'Nativo')).waitFor();
      const controls = page.getByRole('group', { name: 'Controles de ventana' });
      for (const [width, height] of [[700, 1000], [480, 440], [768, 600], [767, 600]]) {
        await page.setViewportSize({ width, height });
        assert.equal(await controls.count(), custom ? 1 : 0, 'controles visibles a ' + width);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (custom) {
          assert.ok(await controls.evaluate(el => el.closest('.app-drag') && el.classList.contains('app-no-drag')));
          for (const name of ['Minimizar ventana', 'Maximizar o restaurar ventana', 'Cerrar ventana']) {
            await controls.getByRole('button', { name, exact: true }).click();
          }
          assert.deepEqual(await page.evaluate(() => window.actions.splice(0)), ['minimize', 'maximize', 'close']);
        }
      }
    } finally {
      await context.close();
    }
  }
}

async function verifySettings(browser, { WEB, request, output }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `settings-${Date.now()}@example.com`,
    password: 'SettingsBrowserTest123',
    full_name: 'Cuenta de prueba',
  });
  const user = await request('/auth/me', token);
  await verifyDesktopFrames(browser, WEB, token, user);

  for (const viewport of [
    { width: 1920, height: 1080 }, { width: 2560, height: 1440 },
    { width: 1366, height: 768 }, { width: 390, height: 844 }, { width: 320, height: 640 },
  ]) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', reducedMotion: 'no-preference' });
    try {
      const retiredRequests = [];
      await context.route(
        url => /^\/api\/v1\/reminders(?:\/|$)/.test(url.pathname) ||
          ['api.telegram.org', 't.me'].includes(url.hostname) ||
          /^\/api\/v1\/assistant\/(?:profile(?:\/|$)|status$)/.test(url.pathname),
        route => {
          retiredRequests.push(new URL(route.request().url()).pathname);
          return route.abort();
        },
      );
      await context.addInitScript(({ token, user }) => {
        const battery = new EventTarget();
        battery.charging = true;
        Object.defineProperty(navigator, "getBattery", { value: () => Promise.resolve(battery) });
        window.setChargingFixture = (value) => {
          battery.charging = value;
          battery.dispatchEvent(new Event("chargingchange"));
        };
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      }, { token, user });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(WEB + '/settings', { waitUntil: 'domcontentloaded' });
      const layout = page.locator('.settings-layout');
      const tabs = layout.getByRole('tablist');
      const panel = page.getByRole('tabpanel');
      const search = page.getByRole('searchbox', { name: 'Buscar ajustes' });
      const heading = name => page.getByRole('heading', { name, exact: true });
      const tab = name => page.getByRole('tab', { name, exact: true });
      const motionLevel = panel.getByRole('combobox', { name: 'Nivel de animaciones' });
      const profile = panel.getByRole('combobox', { name: 'Perfil de rendimiento' });
      const uiStyle = name => panel.getByRole('group', { name: 'Estilo de interfaz' }).getByRole('button', { name, exact: true });
      const theme = name => panel.getByRole('group', { name: 'Tema de la aplicación' }).getByRole('button', { name, exact: true });

      async function expectFocus(id) {
        await page.waitForFunction(id => document.activeElement?.id === id, id);
      }

      async function findSetting(terms, id) {
        await search.fill(terms);
        await search.press('Enter');
        await expectFocus(id);
      }

      await heading('General y apariencia').waitFor();
      assert.equal(await page.locator('.cookie-launcher, [data-cookie-welcome]').count(), 0);
      assert.equal(await page.getByRole('button', { name: /Cookie/ }).count(), 0);
      assert.equal(await page.locator('[data-mobile-nav]').isVisible(), viewport.width <= 390);
      assert.equal(await tabs.count(), 1);
      assert.equal(await page.getByRole('tab').count(), categories.length);

      await theme('Claro').click();
      await tab('Rendimiento y animaciones').click();
      assert.equal(await profile.inputValue(), 'auto');
      await profile.selectOption('quality');
      for (const [id, name] of categories) {
        await tab(name).click();
        await heading(name).waitFor();
        assert.equal(await tab(name).getAttribute('aria-selected'), 'true');
        assert.equal(await panel.locator('.settings-advanced[open]').count(), 0);
        assert.equal(await layout.evaluate(element => element.scrollWidth <= element.clientWidth), true, `Ajustes desborda en ${viewport.width}px: ${id}`);
        if (output) {
          await page.evaluate(async () => { await document.fonts.ready; });
          await page.waitForFunction(() => document.querySelector(".settings-layout").getAnimations({ subtree: true }).length === 0);
          await page.locator(".settings-tab-selection").evaluate(element => {
            const parent = element.parentElement.getBoundingClientRect();
            const selection = element.getBoundingClientRect();
            if (Math.abs(parent.y - selection.y) > 1) throw Error("Indicador de categoría fuera de su fila");
          });
          await page.screenshot({ path: path.join(output, `ajustes-${viewport.width}-${id}.png`), fullPage: true, animations: 'disabled' });
        }
      }

      if (viewport.width === 1920) {
        for (const themeName of ["Claro", "Oscuro"]) {
          for (const style of ["Cristal", "Pure Glass", "Sólido", "Fondo"]) {
            await tab("General y apariencia").click();
            await theme(themeName).click();
            await uiStyle(style === "Pure Glass" ? "Cristal" : style).click();
            if (style === "Cristal" || style === "Pure Glass") {
              await findSetting("estilo de cristal", "setting-glass");
              await panel.getByRole("radio", { name: style === "Pure Glass" ? /Pure Glass/ : /Liquid Glass/ }).click();
            }
            const glass = style === "Pure Glass" ? "pure" : "standard";
            const ui = style === "Sólido" ? "solid" : style === "Fondo" ? "wallpaper" : "glass";
            await page.locator(`html[data-theme="${themeName === "Oscuro" ? "dark" : "light"}"][data-glass="${glass}"][data-interface-style="${ui}"]`).waitFor();
            const material = () => panel.locator(".settings-group.app-glass-soft").first().evaluate((element) => getComputedStyle(element).backgroundColor);
            async function checkCard(id) {
              const summary = panel.locator(id);
              const surface = () => summary.evaluate((element) => {
                const css = getComputedStyle(element.parentElement);
                return { background: css.backgroundColor, border: css.borderTopStyle, width: css.borderTopWidth, open: element.parentElement.open };
              });
              const expected = await material();
              assert.notEqual(expected, "rgba(0, 0, 0, 0)");
              assert.deepEqual(await surface(), { background: expected, border: "solid", width: "1px", open: false });
              await summary.click();
              assert.deepEqual(await surface(), { background: expected, border: "solid", width: "1px", open: true });
              await summary.click();
            }
            await checkCard("#setting-notifications");
            await tab("Integraciones y herramientas").click();
            await checkCard(".settings-advanced > summary");
          }
        }
      }

      await tab("Sincronización y cuenta").click();
      await tab('Sincronización y cuenta').press('Home');
      await expectFocus('settings-tab-general');
      await page.keyboard.press('ArrowDown');
      await expectFocus('settings-tab-performance');
      await page.keyboard.press('End');
      await expectFocus('settings-tab-account');
      assert.equal(await tab('Sincronización y cuenta').evaluate(element => getComputedStyle(element).outlineStyle), 'solid');

      await search.fill('nada coincide en ajustes');
      await page.getByText('No se encontraron ajustes.').waitFor();
      await search.press('Escape');
      assert.equal(await search.inputValue(), '');
      await expectFocus('settings-search');

      await findSetting('marco transparente', 'setting-window');
      await panel.getByRole('switch', { name: 'Barra de título personalizada' }).waitFor();
      await search.fill('LIBREOFFICE!');
      await search.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expectFocus('setting-libreoffice');
      assert.equal(await panel.locator('#setting-libreoffice').count(), 1);
      await tab('General y apariencia').click();

      await uiStyle('Cristal').click();
      await findSetting('estilo de cristal', 'setting-glass');
      await panel.getByRole('radiogroup', { name: 'Estilo de cristal' }).waitFor();
      const previewButton = panel.getByRole('button', { name: 'Ampliar vista previa de apariencia' });
      await previewButton.click();
      const preview = page.getByRole('dialog', { name: 'Vista previa de apariencia' });
      await preview.waitFor();
      await page.keyboard.press('Escape');
      await preview.waitFor({ state: 'hidden' });
      assert.equal(await previewButton.evaluate(element => element === document.activeElement), true);

      await search.fill('Cookie');
      await search.press('Enter');
      await page.getByText('No se encontraron ajustes', { exact: false }).waitFor();
      assert.equal(await panel.locator('#setting-cookie-appearance').count(), 0);
      await search.press('Escape');
      await findSetting("densidad de interfaz", "setting-density");
      await panel.getByRole("button", { name: "Esencial", exact: true }).click();
      await page.locator('html[data-density="essential"]').waitFor();
      assert.equal(await panel.locator("#setting-theme .settings-row-description").isVisible(), false);
      await panel.getByRole("switch", { name: "Degradados" }).check();
      await panel.getByRole("combobox", { name: "Tipografía" }).selectOption("serif");
      await panel.getByRole("slider", { name: "Tamaño del texto", exact: true }).press("ArrowRight");
      await panel.getByLabel("Color de acento").fill("#c73a6b");
      await page.reload({ waitUntil: "domcontentloaded" });
      await page.locator('html[data-density="essential"][data-gradients="on"][data-typography="serif"]').waitFor();
      assert.equal(await panel.getByRole("slider", { name: "Tamaño del texto", exact: true }).inputValue(), "105");
      assert.equal(await panel.getByLabel("Color de acento").inputValue(), "#c73a6b");
      assert.match(await page.locator(".app-shell").evaluate(element => getComputedStyle(element).backgroundImage), /linear-gradient/);
      await panel.getByRole("button", { name: "Detallada", exact: true }).click();
      await panel.getByRole("switch", { name: "Degradados" }).uncheck();
      await panel.getByRole("combobox", { name: "Tipografía" }).selectOption("default");
      await panel.getByRole("slider", { name: "Tamaño del texto", exact: true }).press("ArrowLeft");
      await panel.getByRole("button", { name: "Restablecer color" }).click();

      // Apartado Dashboard: búsqueda, controles, vista previa, persistencia y restablecimiento independiente.
      await panel.getByRole("switch", { name: "Degradados" }).check();
      await findSetting("margen lateral del dashboard", "setting-dashboard-margin");
      const dashboardMarginSlider = panel.getByRole("slider", { name: "Margen lateral del Dashboard" });
      const dashboardRatioSlider = panel.getByRole("slider", { name: "Proporción entre columnas del Dashboard" });
      const dashboardMaxWidthGroup = panel.getByRole("group", { name: "Anchura máxima del Dashboard" });
      assert.equal(await dashboardMarginSlider.inputValue(), "32");
      assert.equal(await dashboardRatioSlider.inputValue(), "60");
      assert.equal(await dashboardMaxWidthGroup.getByRole("button", { name: "Completa", exact: true }).getAttribute("aria-pressed"), "true");
      await dashboardMarginSlider.press("ArrowRight");
      await dashboardRatioSlider.press("ArrowRight");
      await dashboardMaxWidthGroup.getByRole("button", { name: "1400 px", exact: true }).click();
      await page.locator('[data-dashboard-preview][data-preview-margin="36"][data-preview-ratio="65/35"][data-preview-max-width="1400"]').waitFor();
      await page.reload({ waitUntil: "domcontentloaded" });
      await findSetting("proporcion entre columnas", "setting-dashboard-ratio");
      assert.equal(await panel.getByRole("slider", { name: "Margen lateral del Dashboard" }).inputValue(), "36");
      assert.equal(await panel.getByRole("slider", { name: "Proporción entre columnas del Dashboard" }).inputValue(), "65");
      assert.equal(await panel.getByRole("group", { name: "Anchura máxima del Dashboard" }).getByRole("button", { name: "1400 px", exact: true }).getAttribute("aria-pressed"), "true");
      await findSetting("restablecer dashboard", "setting-dashboard-reset");
      await page.keyboard.press("Enter");
      await page.locator('[data-dashboard-preview][data-preview-margin="32"][data-preview-ratio="60/40"][data-preview-max-width="full"]').waitFor();
      assert.equal(await page.locator("html").getAttribute("data-gradients"), "on");
      await panel.getByRole("switch", { name: "Degradados" }).uncheck();

      await theme('Oscuro').click();
      await uiStyle('Sólido').click();
      await page.locator('html.dark[data-interface-style="solid"]').waitFor();
      await findSetting('fondo de pantalla', 'setting-interface');
      await uiStyle('Fondo').click();
      await findSetting('fondo de pantalla', 'setting-wallpaper');
      await panel.getByRole('combobox', { name: 'Fondo de pantalla' }).selectOption('forest');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('html.dark[data-interface-style="wallpaper"][data-wallpaper-preset="forest"]').waitFor();
      assert.equal(await panel.getByRole('combobox', { name: 'Fondo de pantalla' }).inputValue(), 'forest');
      await theme('Sistema').click();
      assert.equal(await theme('Sistema').getAttribute('aria-pressed'), 'true');
      await uiStyle('Cristal').click();

      await findSetting('perfil de rendimiento', 'setting-performance');
      await profile.selectOption('efficiency');
      await motionLevel.selectOption('ultra');
      await page.locator('html[data-performance="efficiency"][data-animations="ultra"]').waitFor();
      assert.equal(await layout.getAttribute('data-motion'), 'off');
      assert.equal(await layout.locator('.settings-sidebar').evaluate(element => getComputedStyle(element).backdropFilter), 'none');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('html[data-performance="efficiency"][data-animations="ultra"]').waitFor();
      assert.equal(await profile.inputValue(), 'efficiency');
      assert.equal(await motionLevel.inputValue(), 'ultra');

      await profile.selectOption('quality');
      await page.locator('.settings-layout[data-motion="on"]').waitFor();
      await motionLevel.selectOption('reduced');
      await page.locator('html[data-animations="reduced"] .settings-layout[data-motion="off"]').waitFor();
      await findSetting("velocidad de animación", "setting-motion-speed");
      await panel.getByRole("slider", { name: "Velocidad de animación" }).press("ArrowRight");
      assert.equal(await page.locator("html").evaluate(element => element.style.getPropertyValue("--user-motion-scale")), "0.8");
      await profile.selectOption("quality");
      const blur = () => panel.locator(".settings-group.app-glass-soft").first().evaluate(element => getComputedStyle(element).backdropFilter);
      const originalBlur = await blur();
      await panel.getByRole("slider", { name: "Intensidad del cristal" }).press("ArrowLeft");
      assert.notEqual(await blur(), originalBlur);
      await profile.selectOption("balanced");
      const balancedBlur = await blur();
      assert.notEqual(balancedBlur, originalBlur);
      assert.equal(await page.locator("html").getAttribute("data-performance"), "quality");
      await profile.selectOption("efficiency");
      assert.equal(await blur(), "none");
      await profile.selectOption("quality");
      await panel.getByRole("switch", { name: "Animar navegación" }).uncheck();
      await panel.getByRole("switch", { name: "Animar paneles de Ajustes" }).uncheck();
      await panel.getByRole("switch", { name: "Animar vistas previas de Ajustes" }).uncheck();
      await panel.getByRole("switch", { name: "Reducir efectos en segundo plano" }).uncheck();
      await page.reload({ waitUntil: "domcontentloaded" });
      await findSetting("velocidad de animación", "setting-motion-speed");
      assert.equal(await panel.getByRole("slider", { name: "Velocidad de animación" }).inputValue(), "125");
      assert.equal(await panel.getByRole("slider", { name: "Intensidad del cristal" }).inputValue(), "95");
      assert.equal(await layout.getAttribute("data-motion-navigation"), "off");
      assert.equal(await layout.getAttribute("data-motion-panels"), "off");
      assert.equal(await layout.getAttribute("data-motion-preview"), "off");
      assert.equal(await page.locator("html").getAttribute("data-background-effects"), "full");
      await findSetting("diagnóstico de rendimiento", "setting-diagnostics");
      await panel.getByText(/Cadencia de callbacks del navegador/).scrollIntoViewIfNeeded();
      await panel.getByText(/callbacks por segundo/).waitFor();
      await findSetting('valores recomendados', 'setting-performance-reset');
      await page.keyboard.press('Enter');
      await page.locator('html[data-performance-selected="auto"][data-animations="standard"]').waitFor();
      await profile.selectOption('quality');

      await panel.getByRole("switch", { name: "Ahorro de batería" }).check();
      await page.evaluate(() => window.setChargingFixture(false));
      await page.locator('html[data-performance-selected="quality"][data-performance="efficiency"]').waitFor();
      await page.evaluate(() => window.setChargingFixture(true));
      await page.locator('html[data-performance-selected="quality"][data-performance="quality"]').waitFor();
      await page.reload({ waitUntil: "domcontentloaded" });
      assert.equal(await panel.getByRole("switch", { name: "Ahorro de batería" }).getAttribute("aria-checked"), "true");
      await panel.getByRole("switch", { name: "Ahorro de batería" }).uncheck();

      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.locator('.settings-layout[data-motion="off"]').waitFor();
      assert.equal(await panel.evaluate(element => getComputedStyle(element).animationName), 'none');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.locator('.settings-layout[data-motion="on"]').waitFor();

      const syncStatusRoute = '**/api/v1/sync/status';
      await page.route(syncStatusRoute, (route) => route.fulfill({ json: [
        {
          id: "moodle-fixture", provider: "moodle", status: "error",
          started_at: "2026-11-29T15:12:00Z", finished_at: "2026-11-29T15:12:01Z",
          created: 0, updated: 0, removed: 0, message: null, errors: [],
        },
      ] }));
      await search.fill('Moodle');
      await page.getByRole('button', { name: /^Moodle Integraciones/ }).click();
      await expectFocus('setting-moodle');
      await panel.getByText(/Último intento: error/).waitFor();
      await page.unroute(syncStatusRoute);
      await panel.getByRole('button', { name: 'Guardar Moodle' }).waitFor();
      await findSetting('Google Classroom', 'setting-google');
      assert.equal(await page.locator('#setting-google').getAttribute('aria-expanded'), 'true');
      await panel.getByRole('button', { name: 'Autorizar con Google' }).waitFor();
      await panel.getByRole('button', { name: 'Guardar Moodle' }).waitFor({ state: 'hidden' });
      assert.equal(await panel.locator('#setting-ai, #setting-gemini-keys').count(), 0);
      for (const term of ['proveedor de IA', 'claves Gemini', 'modelo de IA', 'clave de API', 'URL de la API']) {
        await search.fill(term);
        await page.getByText('No se encontraron ajustes.').waitFor();
      }
      await search.press('Escape');

      await search.fill('Telegram');
      await page.getByText('No se encontraron ajustes.').waitFor();
      await search.press('Escape');
      await findSetting('notificaciones', 'setting-notifications');
      await page.evaluate(() => {
        window.autopilotDesktop = {
          notify({ tag }) {
            window.lastNotificationTag = tag;
            return { ok: true };
          },
        };
      });
      await panel.getByRole('button', { name: 'Probar aviso' }).click();
      await page.getByText(/Aviso enviado al sistema/).waitFor();
      assert.equal(await page.evaluate(() => {
        delete window.autopilotDesktop;
        return window.lastNotificationTag;
      }), 'chat-test');
      await findSetting("importar horario", "setting-import-timetable");
      assert.equal(await panel.getByRole("link", { name: "Abrir importador de horario" }).getAttribute("href"), "/schedule");
      await findSetting('disponibilidad semanal', 'setting-availability');
      await panel.getByRole('button', { name: 'Añadir', exact: true }).waitFor();

      await findSetting('correo educativo', 'setting-verification');
      await panel.getByLabel('Correo institucional').waitFor();
      await panel.getByRole('button', { name: 'Sincronizar ahora' }).waitFor();
      await findSetting("centro de datos", "setting-data-center");
      await panel.locator('[data-data-center-summary="true"]').waitFor();
      const jsonExportResponse = page.waitForResponse(
        (response) => response.url().endsWith("/api/v1/exports/account.json") && response.request().method() === "GET",
      );
      await panel.getByRole("button", { name: "Copia completa (JSON)" }).click();
      assert.equal((await jsonExportResponse).ok(), true);
      await panel.getByRole('button', { name: 'Tareas', exact: true }).waitFor();
      await panel.getByRole('button', { name: 'Cuadernos', exact: true }).waitFor();
      await findSetting('instalador', 'setting-install');
      await panel.getByRole('button', { name: /Buscar actualizaciones/ }).waitFor();
      await findSetting("almacenamiento local", "setting-local-storage");
      await panel.getByText("Uso estimado del sitio").waitFor();
      await findSetting("editar perfil", "setting-edit-profile");
      await panel.getByLabel("Nombre visible").fill("Perfil de prueba actualizado");
      await panel.getByRole("textbox", { name: "Zona horaria" }).fill("Europe/Madrid");
      await panel.getByRole("button", { name: "Guardar perfil" }).click();
      await panel.getByText("Perfil guardado.").waitFor();
      await findSetting("cambiar contraseña", "setting-change-password");
      await panel.getByLabel("Contraseña actual").waitFor();
      await findSetting('recuperacion de contrasena', 'setting-recovery');
      const question = '¿Cuál es el color de prueba?';
      await panel.getByLabel('Pregunta', { exact: true }).fill(question);
      const newAnswer = panel.getByLabel('Respuesta nueva');
      assert.equal(await newAnswer.getAttribute('type'), 'password');
      await newAnswer.fill('azul de prueba');
      const save = page.waitForResponse(response => response.url().endsWith('/auth/recovery') && response.request().method() === 'PUT');
      await panel.getByRole('button', { name: 'Guardar pregunta' }).click();
      assert.equal((await save).ok(), true);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await findSetting('recuperacion de contrasena', 'setting-recovery');
      await page.waitForFunction(question => document.getElementById('accountRecoveryQuestion')?.value === question, question);
      await findSetting("editar perfil", "setting-edit-profile");
      assert.equal(await panel.getByLabel("Nombre visible").inputValue(), "Perfil de prueba actualizado");
      assert.equal(await panel.getByRole("textbox", { name: "Zona horaria" }).inputValue(), "Europe/Madrid");

      if (output) {
        const expandedTargets = {
          general: ["notificaciones", "setting-notifications", "estilo de cristal", "setting-glass"],
          performance: ["velocidad de animación", "setting-motion-speed", "diagnóstico de rendimiento", "setting-diagnostics"],
          integrations: ["Moodle", "setting-moodle", "importar horario", "setting-import-timetable"],
          desktop: ["marco transparente", "setting-window", "LibreOffice", "setting-libreoffice"],
          account: ["recuperación de contraseña", "setting-recovery", "verificación institucional", "setting-verification"],
        };
        for (const [id] of categories) {
          const [first, firstId, second, secondId] = expandedTargets[id];
          await findSetting(first, firstId);
          await findSetting(second, secondId);
          if (id === "performance") {
            await panel.getByText(/Cadencia de callbacks del navegador/).scrollIntoViewIfNeeded();
            await panel.getByText(/callbacks por segundo/).waitFor();
          }
          if (id === "account") {
            await findSetting("almacenamiento local", "setting-local-storage");
            await panel.getByText("Uso estimado del sitio").waitFor();
          }
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
          await page.screenshot({ path: path.join(output, `ajustes-${viewport.width}-${id}-desplegado.png`), fullPage: true, animations: "disabled" });
        }
      }

      if (viewport.width === 1920 && output) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Performance.enable');
        async function measure(profileName) {
          await tab('Rendimiento y animaciones').click();
          await profile.selectOption(profileName);
          await tab('General y apariencia').click();
          const before = await cdp.send('Performance.getMetrics');
          for (const [, name] of categories) {
            await tab(name).click();
            await heading(name).waitFor();
          }
          await page.waitForFunction(() => document.querySelector('.settings-layout').getAnimations({ subtree: true }).length === 0);
          const after = await cdp.send('Performance.getMetrics');
          const measureDelta = name => after.metrics.find(metric => metric.name === name).value -
            before.metrics.find(metric => metric.name === name).value;
          return { layouts: measureDelta('LayoutCount'), taskMs: Math.round(1000 * measureDelta('TaskDuration')), activeSettingsAnimationsAtEnd: 0 };
        }
        const quality = await measure('quality');
        const efficiency = await measure('efficiency');
        await fs.writeFile(path.join(output, 'ajustes-rendimiento.json'), JSON.stringify({
          browser: browser.version(), viewport, scope: 'Cambio de categorías en Chrome local con servidor de pruebas', quality, efficiency,
        }, null, 2));
      }
      assert.deepEqual(retiredRequests, []);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifySettings };
