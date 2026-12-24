const assert = require('node:assert/strict');

async function verifyFirstSession(browser, { WEB }) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    serviceWorkers: 'block',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const button = name => page.getByRole('button', { name, exact: true });
  const field = name => page.getByLabel(name, { exact: true });
  const tab = name => page.getByRole('tab', { name, exact: true });
  const email = `first-session-${Date.now()}@example.com`;
  const password = 'SyntheticStudent123!';
  try {
    await page.goto(WEB + '/login', { waitUntil: 'networkidle' });
    await field('Email').fill('sin-arroba');
    await button('Entrar').click();
    assert.match(await page.getByRole('alert').filter({ hasText: 'correo válido' }).innerText(), /correo válido/);
    assert.equal(await field('Email').getAttribute('aria-invalid'), 'true');
    await field('Email').fill(email);
    await field('Contraseña').fill(password);
    await tab('Entrar').press('ArrowRight');
    assert.equal(await tab('Crear cuenta').getAttribute('aria-selected'), 'true');
    assert.equal(await field('Email').inputValue(), email);
    assert.equal(await field('Contraseña').inputValue(), '', 'No arrastrar una contraseña entre formularios');
    await field('Nombre').fill('Lucía de prueba');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await field('Contraseña').fill(password);
    await button('Mostrar contraseña').click();
    assert.equal(await field('Contraseña').getAttribute('type'), 'text');
    await button('Ocultar contraseña').click();
    assert.equal(await field('Contraseña').getAttribute('type'), 'password');
    await field('Pregunta').fill('¿Qué palabra inventé?');
    assert.equal(await field('Respuesta').getAttribute('type'), 'password');
    await field('Respuesta').fill('Solo en pruebas');
    await button('Crear cuenta').click();
    const question = page.getByRole('dialog', { name: '¿Qué estilo prefieres?' });
    await question.waitFor();
    const original = await page.locator('html').getAttribute('data-density');
    await question.getByRole('tab', { name: original === 'detailed' ? 'Compacta' : 'Completa' }).click();
    await button('Omitir').click();
    const tour = page.getByRole('dialog', { name: 'Planificador' });
    await tour.waitFor();
    const planner = page.getByRole('link', { name: 'Abrir planificador' }).first();
    // Los enlaces pueden seguir en el DOM. Ni el teclado ni un foco programático
    // deben poder sacar al alumno del diálogo antes de cerrarlo.
    await page.locator('.app-shell a[href="/planner"]').first().focus();
    assert.ok(await tour.evaluate(el => el.contains(document.activeElement)));
    await page.keyboard.press('Tab');
    assert.ok(await tour.evaluate(el => el.contains(document.activeElement)));
    assert.equal(await page.locator('html').getAttribute('data-density'), original);
    await page.setViewportSize({ width: 320, height: 640 });
    assert.ok(await tour.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await button('Siguiente').click();
    await page.getByRole('dialog', { name: 'Académico' }).waitFor();
    await page.keyboard.press('ArrowRight');
    const last = page.getByRole('dialog', { name: 'Ajustes' });
    await last.waitFor();
    await last.getByRole('button', { name: 'Empezar', exact: true }).click();
    await page.locator('[data-onboarding]').waitFor({ state: 'hidden' });
    await planner.focus();
    assert.ok(await planner.evaluate(el => el === document.activeElement));
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-dashboard-density]').waitFor();
    assert.equal(await page.locator('[data-onboarding]').count(), 0);

    // Recuperación real con la cuenta temporal y la API aislada del smoke.
    await page.setViewportSize({ width: 1366, height: 800 });
    await require('./e2e-logout.cjs').logoutViaSidebarMenu(page);
    await field('Email').fill(email);
    await button('¿Has olvidado tu contraseña?').click();
    await button('Buscar mi cuenta').click();
    await field('Tu respuesta').waitFor();
    assert.equal(await field('Tu respuesta').getAttribute('type'), 'password');
    await field('Tu respuesta').fill('Solo en pruebas');
    await field('Contraseña nueva').fill('SyntheticReplacement456!');
    await field('Repite la contraseña').fill('SyntheticReplacement456!');
    await button('Restablecer contraseña').click();
    await page.locator('[data-dashboard-density]').waitFor();
    assert.equal(await page.locator('[data-onboarding]').count(), 0);
  } finally {
    await context.close();
  }
}

module.exports = { verifyFirstSession };
