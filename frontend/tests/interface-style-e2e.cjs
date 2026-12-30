const assert = require('node:assert/strict');

async function verifyInterfaceStyle(browser, { WEB, request }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `appearance-${Date.now()}@example.com`,
    password: 'AppearanceTest123',
    full_name: 'Prueba de apariencia',
  });
  const user = await request('/auth/me', token);
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce' });
  try {
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
    }, { token, user });
    const page = await context.newPage();
    const question = page.getByRole('dialog', { name: '¿Qué estilo prefieres?' });
    const picker = page.getByRole('group', { name: 'Estilo de interfaz' });
    const style = (name) => picker.getByRole('button', { name, exact: true });
    const applied = (value) => page.locator(`html[data-interface-style="${value}"] main`).first().waitFor();
    const appearance = page.getByRole('heading', { name: 'Apariencia', exact: true });
    const openAdvanced = () => page.getByText('Opciones avanzadas', { exact: true }).click();
    const openSettings = () => page.goto(WEB + '/settings', { waitUntil: 'domcontentloaded' });

    await openSettings();
    await question.waitFor();
    for (const selector of ['html', '.wallpaper-default', '.app-shell']) {
      assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).backgroundImage), 'none',
        `Fondo liso inicial en ${selector}`);
    }
    await question.getByText('Te sugerimos Sólido', { exact: false }).waitFor();
    assert.equal(await question.getByRole('button', { name: 'Cristal' }).getAttribute('aria-pressed'), 'true');
    await question.getByRole('button', { name: 'Omitir' }).click();
    await page.getByRole('dialog', { name: 'Planificador' }).waitFor();
    await page.reload({ waitUntil: 'domcontentloaded' });
    const tour = page.getByRole('dialog', { name: 'Planificador' });
    await tour.waitFor();
    assert.equal(await question.count(), 0);
    await tour.getByRole('button', { name: 'Saltar tour', exact: true }).last().click();
    await tour.waitFor({ state: 'hidden' });
    await appearance.waitFor();
    await openAdvanced();

    await style('Sólido').click();
    await applied('solid');
    assert.equal(await style('Sólido').getAttribute('aria-pressed'), 'true');
    const sidebar = page.getByRole('complementary', { name: 'Barra lateral' });
    assert.equal(await sidebar.evaluate((element) => getComputedStyle(element).backdropFilter), 'none');
    const library = sidebar.getByRole('link', { name: 'Biblioteca', exact: true });
    await library.waitFor();
    assert.equal(await library.getAttribute('href'), '/library');
    assert.equal(await sidebar.locator('a[href="/studio"]').count(), 0);
    await sidebar.getByRole('button', { name: 'Ocultar nombres de la barra' }).click();
    await sidebar.getByRole('button', { name: 'Mostrar nombres de la barra' }).waitFor();
    assert.equal(await library.getAttribute('href'), '/library');

    await style('Fondo').click();
    const wallpaper = page.getByRole('combobox', { name: 'Fondo de pantalla', exact: true });
    await wallpaper.click();
    await page.getByRole('listbox').getByRole('option', { name: 'Bosque', exact: true }).click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await applied('wallpaper');
    await openAdvanced();
    assert.match(await wallpaper.innerText(), /Bosque/);
    assert.equal(await style('Fondo').getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('html').evaluate((element) => getComputedStyle(element).backgroundImage), /linear-gradient/);
    assert.equal(await question.count(), 0);

    // La clave de tema de una instalación anterior basta para saltar la pregunta.
    await page.evaluate(() => {
      localStorage.removeItem('hasCompletedOnboarding_v1');
      localStorage.removeItem('academic-autopilot-preferences');
      localStorage.setItem('academic-autopilot-theme-v18', 'dark');
    });
    await openSettings();
    await tour.waitFor();
    assert.equal(await question.count(), 0);
    await applied('glass');

    await page.evaluate(() => localStorage.removeItem('academic-autopilot-theme-v18'));
    await openSettings();
    await question.waitFor();
    await question.getByRole('button', { name: 'Sólido' }).click();
    await question.getByRole('button', { name: 'Continuar' }).click();
    await tour.waitFor();
    await applied('solid');
    await page.keyboard.press('Escape');
    await tour.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 390, height: 844 });
    const navigation = page.locator('[data-mobile-nav]');
    await navigation.waitFor();
    assert.equal(await page.locator('header a[href="/studio"]').count(), 0);
    await navigation.getByRole('button', { name: 'Más secciones' }).click();
    await page.getByRole('dialog', { name: 'Más secciones' }).getByRole('link', { name: 'Biblioteca', exact: true }).click();
    await page.waitForURL((url) => url.pathname === '/library');
    assert.equal(await navigation.evaluate((element) => getComputedStyle(element).backgroundColor), 'rgb(244, 245, 247)');
    await page.evaluate(() => localStorage.setItem('academic-autopilot-theme-v18', 'dark'));
    await page.goto(WEB, { waitUntil: 'domcontentloaded' });
    const hero = page.locator('[data-dashboard-hero]');
    await hero.getByRole('link', { name: 'Abrir planificador' }).waitFor();
    await page.locator('html.dark[data-interface-style="solid"]').waitFor();
    assert.equal(await page.locator('.ws-surface').first().evaluate((element) => getComputedStyle(element).backdropFilter), 'none');
    assert.match(await hero.getByRole('heading').innerText(), /, Prueba\.?$/);
    assert.equal(await hero.getByRole('button', { name: 'Crear con IA' }).count(), 0);
    assert.equal(await page.getByRole('complementary', { name: 'Panel de contexto' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Mes anterior' }).count(), 0);
    const focusTimer = page.getByRole('region', { name: 'Enfoque' });
    await focusTimer.getByRole('button', { name: '5 min', exact: true }).click();
    await focusTimer.getByText('05:00', { exact: true }).waitFor();
    await navigation.waitFor();

    await page.evaluate(() => localStorage.setItem("academic-autopilot-preferences", JSON.stringify({
      animationLevel: "fluid", performanceProfile: "efficiency", interfaceStyle: "glass", gradients: "true",
      density: "invalida", typography: "invalida", textScale: 400, animationSpeed: -1, crystalIntensity: 84,
    })));
    await openSettings();
    const legacy = page.locator('html[data-animations="ultra"][data-performance-selected="efficiency"][data-density="detailed"][data-gradients="off"][data-typography="default"]');
    await legacy.waitFor();
    await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--user-crystal-scale") === "0.85");
    assert.equal(await legacy.evaluate(element => element.style.getPropertyValue("--user-text-scale")), "125%");
    assert.equal(await legacy.evaluate(element => element.style.getPropertyValue("--user-motion-scale")), "2");
    await page.evaluate(() => localStorage.setItem("academic-autopilot-preferences", JSON.stringify({
      interfaceStyle: "solid", density: "essential",
    })));
    await openSettings();
    await page.locator('html[data-interface-style="solid"][data-density="essential"][data-performance-selected="auto"]').waitFor();
  } finally {
    await context.close();
  }
}

module.exports = { verifyInterfaceStyle };
