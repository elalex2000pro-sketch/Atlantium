const assert = require('node:assert/strict');

async function createFocusAccount(request) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `shared-focus-${crypto.randomUUID()}@example.com`,
    password: 'SharedFocusTest123',
    full_name: 'Usuario de enfoque',
  });
  const user = await request('/auth/me', token);
  return { token, user };
}

const button = (view, name) => view.getByRole('button', { name, exact: true });

async function expireInTabs(deadline, ...pages) {
  await Promise.all(pages.map(page => page.clock.setSystemTime(deadline + 1000)));
  await Promise.all(pages.map(page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))));
}

async function verifyGamificationNotices(browser, { WEB, request }) {
  const { token, user } = await createFocusAccount(request);
  const task = await request('/tasks', token, 'POST', {
    title: 'Tarea de práctica', priority: 'urgent', estimated_minutes: 25,
  });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1000 }, serviceWorkers: 'block', reducedMotion: 'reduce',
  });
  try {
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      const xpKey = `autopilot:gamification:${user.id}`;
      if (!localStorage.getItem(xpKey)) localStorage.setItem(xpKey, JSON.stringify({ xp: 70 }));
      localStorage.setItem(`autopilot:cookie-notified-level:${user.id}`, '2');
    }, { token, user });
    const page = await context.newPage();
    await page.clock.install({ time: new Date().setHours(12, 0, 0, 0) });
    await page.goto(WEB, { waitUntil: 'domcontentloaded' });
    await button(page.getByRole('main'), `Completar ${task.title}`).click();
    await page.getByText('+15 EXP', { exact: true }).waitFor();
    await page.getByText('Faltan 15 XP para el nivel 2', { exact: true }).waitFor();
    await page.getByText('1 de 3 días de estudio esta semana', { exact: true }).waitFor();

    await page.goto(WEB + '/focus', { waitUntil: 'domcontentloaded' });
    const main = page.getByRole('main');
    await button(main, 'Empezar').click();
    await button(main, 'Pausar').waitFor();
    const { id, endsAt } = await page.evaluate(userId =>
      JSON.parse(localStorage.getItem(`autopilot:focus:timer:v1:${userId}`)), user.id);
    await expireInTabs(endsAt, page);
    const levelNotice = page.getByRole('status').filter({ hasText: '¡Subiste al nivel 2!' });
    await levelNotice.getByText('Desbloqueado: Explorador', { exact: true }).waitFor();
    assert.equal(await levelNotice.getByText('Cookie desbloqueó:', { exact: false }).count(), 0);
    const { studyDays, ...progress } = await page.evaluate(userId =>
      JSON.parse(localStorage.getItem(`autopilot:gamification:${userId}`)), user.id);
    assert.equal(studyDays.length, 1, 'Completar una tarea y una sesión el mismo día cuenta una sola vez');
    assert.deepEqual(progress, {
      xp: 110, awardedTasks: [task.id], awardedFocusSessions: [id], equippedBadge: null, equippedTheme: null,
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(WEB, { waitUntil: 'domcontentloaded' });
    const card = page.getByRole('region', { name: /Nivel 2, Explorador, 110 EXP/ });
    await card.getByRole('button', { name: /^Logros/ }).click();
    const achievements = card.getByRole('region', { name: 'Logros de estudio' });
    await achievements.getByText('1/5', { exact: true }).waitFor();
    await achievements.getByText('1/3', { exact: true }).waitFor();
    await card.getByText('1 día de estudio', { exact: true }).waitFor();
    await card.getByRole('button', { name: 'Equipar insignia Explorador' }).click();
    await card.getByRole('button', { name: 'Equipar insignia Explorador', pressed: true }).waitFor();
    assert.ok(await card.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'Los logros caben en móvil');
  } finally {
    await context.close();
  }
}

async function verifySharedFocusTimer(browser, { WEB, request }) {
  const { token, user } = await createFocusAccount(request);
  const context = await browser.newContext({ viewport: { width: 1920, height: 1000 }, serviceWorkers: 'block' });
  const notices = [];
  try {
    await context.exposeBinding('recordFocusNotice', (_source, notice) => {
      notices.push(notice);
      return { ok: true };
    });
    await context.addInitScript(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      window.autopilotDesktop = { notify: notice => window.recordFocusNotice(notice) };
    }, { token, user });
    const page = await context.newPage();
    const posts = [];
    context.on('request', req => {
      if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/v1/focus/sessions') {
        posts.push(req.postDataJSON());
      }
    });
    await page.clock.install();
    const panel = page.getByRole('complementary', { name: 'Panel de contexto' });
    const clock = view => view.getByText(/^\d{1,3}:\d{2}$/, { exact: true });
    const key = 'autopilot:focus:timer:v1:' + user.id;
    const snapshot = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);

    await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Mostrar panel contextual', exact: true }).click();
    await button(panel, 'Empezar').click();
    await button(panel, 'Pausar').waitFor();
    const first = await snapshot();
    await page.clock.runFor(2500);
    assert.notEqual(await clock(panel).innerText(), '25:00');
    assert.deepEqual(await snapshot(), first, 'El reloj avanza sin escribir el estado');

    const focusPage = await context.newPage();
    await focusPage.clock.install();
    await focusPage.goto(WEB + '/focus', { waitUntil: 'domcontentloaded' });
    const focusMain = focusPage.getByRole('main');
    assert.equal(await focusPage.getByRole('complementary', { name: 'Panel de contexto' }).count(), 0);
    await button(focusMain, 'Pausar').click();
    await button(panel, 'Continuar').waitFor();
    assert.equal((await snapshot()).id, first.id);
    assert.equal(await clock(panel).innerText(), await clock(focusMain).innerText());
    await button(panel, 'Reiniciar temporizador').click();
    await button(focusMain, 'Empezar').waitFor();
    await button(panel, '5 min').click();
    await focusMain.getByText('05:00', { exact: true }).waitFor();
    await button(panel, '25 min').click();
    await focusMain.getByText('25:00', { exact: true }).waitFor();

    await button(focusMain, 'Empezar').click();
    await button(panel, 'Pausar').waitFor();
    const active = await snapshot();
    assert.notEqual(active.id, first.id);
    await page.clock.runFor(2500);
    await focusPage.clock.runFor(2500);
    await button(panel, 'Pausar').click();
    await button(focusMain, 'Continuar').waitFor();
    assert.equal(await clock(panel).innerText(), await clock(focusMain).innerText());
    await button(focusMain, 'Continuar').click();
    await button(panel, 'Pausar').waitFor();

    const other = await context.newPage();
    await other.clock.install();
    await other.goto(WEB + '/focus', { waitUntil: 'domcontentloaded' });
    await button(other.getByRole('main'), 'Pausar').waitFor();
    await expireInTabs((await snapshot()).endsAt, page, focusPage, other);
    await panel.getByText('1 sesión completada', { exact: true }).waitFor();
    assert.deepEqual(posts, [{ minutes: 25, kind: 'focus', client_session_id: active.id }]);
    assert.equal((await request('/focus/sessions', token)).length, 1);
    assert.equal(await page.evaluate(id => JSON.parse(localStorage.getItem('autopilot:gamification:' + id)).xp, user.id), 25);
    assert.equal(notices.filter(notice => notice.title === 'Sesión completada').length, 1);
  } finally {
    await context.close();
  }
  await verifyPendingFocusSaves(browser, { WEB, request });
  await verifyGamificationNotices(browser, { WEB, request });
}

async function verifyPendingFocusSaves(browser, { WEB, request }) {
  const account = await createFocusAccount(request);
  const secondAccount = await createFocusAccount(request);
  const { token, user } = account;
  const key = 'autopilot:focus:timer:v1:' + user.id;
  const context = await browser.newContext({ viewport: { width: 1920, height: 1000 }, serviceWorkers: 'block' });
  const posts = [];
  const notices = [];
  try {
    await context.exposeBinding('recordFocusNotice', (_source, notice) => {
      notices.push(notice);
      return { ok: true };
    });
    await context.addInitScript(({ token, user }) => {
      // Run the two-tab claims through the IndexedDB alternative.
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
      if (!localStorage.getItem('autopilot_token')) {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
      }
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      window.autopilotDesktop = { notify: notice => window.recordFocusNotice(notice) };
    }, account);
    await context.route('**/api/v1/focus/sessions', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const body = route.request().postDataJSON();
      const reply = await route.fetch();
      posts.push({ body, status: reply.status() });
      // The database commits before the first browser response is lost.
      if (posts.length === 1) return route.abort('connectionreset');
      return route.fulfill({ response: reply });
    });

    async function openFocus() {
      const page = await context.newPage();
      await page.clock.install();
      await page.goto(WEB + '/focus', { waitUntil: 'domcontentloaded' });
      return page;
    }

    const snapshot = page => page.evaluate(k => JSON.parse(localStorage.getItem(k)), key);
    const xp = page => page.evaluate(id => JSON.parse(localStorage.getItem('autopilot:gamification:' + id))?.xp ?? 0, user.id);
    const main = page => page.getByRole('main');
    let page = await openFocus();
    let other = await context.newPage();
    await other.clock.install();
    await other.goto(WEB, { waitUntil: 'domcontentloaded' });
    const dashboard = other.getByRole('region', { name: 'Enfoque' });
    await dashboard.getByText('25:00', { exact: true }).waitFor();

    await main(page).getByText('Duraciones', { exact: true }).click();
    await main(page).getByRole('spinbutton', { name: 'Concentración (min)' }).fill('2');
    await main(page).getByRole('spinbutton', { name: 'Descanso (min)' }).fill('7');
    await button(main(page), 'Guardar').click();
    await dashboard.getByText('02:00', { exact: true }).waitFor();
    await button(dashboard, '7 min').click();
    await main(page).getByText('07:00', { exact: true }).waitFor();
    await button(main(page), 'Enfoque 2 min').click();
    await dashboard.getByText('02:00', { exact: true }).waitFor();
    await button(dashboard, 'Empezar').click();
    await button(main(page), 'Pausar').waitFor();
    const active = await snapshot(page);
    assert.equal(active.duration, 120);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button(main(page), 'Pausar').waitFor();
    assert.equal((await snapshot(page)).endsAt, active.endsAt);
    await expireInTabs(active.endsAt, page, other);
    await main(page).getByText('Guardado sin confirmar', { exact: true }).waitFor();
    assert.deepEqual(posts, [{ body: { minutes: 2, kind: 'focus', client_session_id: active.id }, status: 201 }]);
    assert.equal((await request('/focus/sessions', token)).length, 1);
    assert.equal(await xp(page), 0);
    assert.equal(notices.length, 1);
    assert.match(notices[0].body, /2 minutos.*7 minutos/);

    // Reset and reopen both tabs. The pending save survives without restarting it.
    await button(main(page), 'Reiniciar temporizador').click();
    await main(page).getByText('02:00', { exact: true }).waitFor();
    await page.close();
    await other.close();
    page = await openFocus();
    await main(page).getByText('02:00', { exact: true }).waitFor();
    await button(main(page), 'Reintentar guardado').waitFor();
    assert.equal(posts.length, 1);

    async function switchAccount({ token, user }) {
      await page.evaluate(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
      }, { token, user });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await button(main(page), 'Empezar').waitFor();
    }
    await switchAccount(secondAccount);
    await main(page).getByText('25:00', { exact: true }).waitFor();
    assert.equal(await button(main(page), 'Reintentar guardado').count(), 0);
    await switchAccount(account);
    other = await openFocus();
    await Promise.all([page, other].map(tab => button(main(tab), 'Reintentar guardado').waitFor()));
    await Promise.all([page, other].map(tab => tab.evaluate(() => {
      const retry = Array.from(document.querySelectorAll('main button'))
        .find(button => button.textContent.trim() === 'Reintentar guardado');
      retry?.click();
    })));
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)).confirmedFocusCount === 1, key);
    assert.deepEqual(posts, [posts[0], posts[0]]);
    assert.equal((await request('/focus/sessions', token)).length, 1);
    assert.equal(await xp(page), 25);
    assert.equal(notices.length, 1);

    // Exercise both definitive errors against real receipts in the isolated API.
    for (const status of [409, 410]) {
      await button(main(page), 'Empezar').click();
      await button(main(page), 'Pausar').waitFor();
      const { id, endsAt } = await snapshot(page);
      const seeded = await request('/focus/sessions', token, 'POST', {
        minutes: status === 409 ? 1 : 2,
        kind: 'focus',
        client_session_id: id,
      });
      if (status === 410) await request('/focus/sessions/' + seeded.id, token, 'DELETE');
      await expireInTabs(endsAt, page, other);
      await page.waitForFunction(({ key, id }) => {
        const timer = JSON.parse(localStorage.getItem(key));
        return timer.id === id && timer.status === 'rejected';
      }, { key, id });
      await main(page).getByText('El servidor rechazó el guardado de esta sesión.', { exact: true }).waitFor();
      assert.equal(posts.at(-1).status, status);
      assert.equal(posts.at(-1).body.client_session_id, id);
      assert.equal((await snapshot(page)).pending.length, 0);
      assert.equal(await button(main(page), 'Reintentar guardado').count(), 0);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await main(page).getByText('El servidor rechazó el guardado de esta sesión.', { exact: true }).waitFor();
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
    }
    assert.equal(posts.length, 4);
    assert.equal(await xp(page), 25);
    assert.equal(notices.length, 3);
    assert.equal((await request('/focus/sessions', secondAccount.token)).length, 0);

    await other.close();
    await button(main(page), 'Descanso 7 min').click();
    await main(page).getByText('07:00', { exact: true }).waitFor();
    await button(main(page), 'Empezar').click();
    await button(main(page), 'Pausar').waitFor();
    const rest = await snapshot(page);
    await page.close();
    page = await openFocus();
    await button(main(page), 'Pausar').waitFor();
    assert.equal((await snapshot(page)).id, rest.id);
    await expireInTabs(rest.endsAt, page);
    await main(page).getByText('Descanso terminado', { exact: true }).first().waitFor();
    assert.deepEqual(posts.at(-1), { body: { minutes: 7, kind: 'break', client_session_id: rest.id }, status: 201 });
    assert.equal(notices.at(-1).title, 'Descanso terminado');
    assert.match(notices.at(-1).body, /7 minutos/);
    assert.equal(posts.length, 5);
    assert.equal(await xp(page), 25);
  } finally {
    await context.close();
  }
}

module.exports = { verifySharedFocusTimer };
