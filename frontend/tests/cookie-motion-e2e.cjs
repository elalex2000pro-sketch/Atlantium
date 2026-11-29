const assert = require('node:assert/strict');
const path = require('node:path');

async function verifyCookieMotion(browser, { WEB, token, user, output }) {
  for (const { width, reduced } of [{ width: 1440, reduced: false }, { width: 390, reduced: false }, { width: 390, reduced: true }]) {
    const viewport = { width, height: width === 390 ? 680 : 900 };
    const capture = reduced ? `${width}-reducido` : width;
    const context = await browser.newContext({
      viewport, serviceWorkers: 'block', reducedMotion: reduced ? 'reduce' : 'no-preference',
    });
    try {
      await context.addInitScript(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        const xpKey = `autopilot:gamification:${user.id}`;
        if (!localStorage.getItem(xpKey)) localStorage.setItem(xpKey, JSON.stringify({ xp: 90 }));
      }, { token, user });
      const page = await context.newPage();
      await page.addInitScript(() => {
        const blink = new MutationObserver(() => {
          if (document.querySelector('[data-cookie-welcome] [data-cookie-blinking="true"]')) {
            document.documentElement.dataset.welcomeBlinkSeen = "true";
            blink.disconnect();
          }
        });
        blink.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-cookie-blinking'] });
      });
      await page.route('**/version.json?*', route => route.fulfill({
        json: width === 1440 ? { version: '990.0.0', enabled: true } : { enabled: false },
      }));
      await page.goto(WEB + '/planner');
      const welcome = page.locator('[data-cookie-welcome]');
      const launcher = page.locator('.cookie-launcher');
      if (width === 1440) {
        const update = page.getByRole('button', { name: 'Recordar más tarde', exact: true });
        await update.waitFor();
        assert.equal(await welcome.count(), 0, 'El saludo debe esperar a la actualización');
        await update.click();
      }
      await welcome.getByText('Hola, Usuario, ¿qué tal?', { exact: true }).waitFor();
      assert.equal(await welcome.getAttribute('data-cookie-welcome'), reduced ? 'corner' : 'center');
      const initialBounds = await launcher.boundingBox();
      assert.ok(initialBounds);
      if (!reduced) {
        const center = welcome.getByRole('button', { name: 'Saltar saludo de Cookie' });
        // El pop arranca con escala cero. Esperar a que el orbe tenga tamaño medible.
        await page.waitForFunction(() =>
          document.querySelector('[data-cookie-welcome="center"] button')?.getBoundingClientRect().width >= 48);
        const bounds = await center.boundingBox();
        assert.ok(bounds && Math.abs(bounds.x + bounds.width / 2 - width / 2) < 2, JSON.stringify(await center.evaluate(el => ({
          box: el.getBoundingClientRect().toJSON(),
          wrapper: el.parentElement.getBoundingClientRect().toJSON(),
          wrapperTransform: getComputedStyle(el.parentElement).transform,
          viewport: [innerWidth, innerHeight],
        }))));
        assert.ok(Math.abs(bounds.y + bounds.height / 2 - viewport.height / 2) < 2);
        await page.locator('html[data-welcome-blink-seen]').waitFor({ state: 'attached' });
        assert.equal(await page.locator('main').evaluate(el => {
          const { x, y } = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(x + 24, y + 30));
        }), true);
      } else {
        assert.ok(await launcher.isVisible());
        assert.equal(await welcome.getByRole('button').count(), 0);
      }
      await page.screenshot({ path: path.join(output, `cookie-r5e-welcome-${capture}.png`) });
      if (reduced) await page.keyboard.press('Escape');
      else if (width === 390) await welcome.getByRole('button', { name: 'Saltar saludo de Cookie' }).click();
      await welcome.waitFor({ state: 'detached' });
      const landing = await launcher.boundingBox();
      assert.deepEqual(landing, initialBounds);
      await page.reload();
      await page.locator('html[data-cookie-startup-ready]').waitFor({ state: 'attached' });
      assert.equal(await welcome.count(), 0, 'El saludo no se repite en la misma sesión');

      if (width === 1440) {
        const orb = launcher.locator('[data-cookie-orb]');
        const transform = () => orb.evaluate(el => getComputedStyle(el).transform);
        const waitForRest = () => page.waitForFunction(() =>
          getComputedStyle(document.querySelector('.cookie-launcher [data-cookie-orb]')).transform === 'none');
        await waitForRest();
        await launcher.hover();
        await page.waitForFunction(() =>
          getComputedStyle(document.querySelector('.cookie-launcher [data-cookie-orb]')).transform !== 'none');
        await waitForRest();
        const resumed = await orb.evaluate(el => new Promise(resolve => {
          const observer = new MutationObserver(() => {
            if (getComputedStyle(el).transform !== 'none') {
              observer.disconnect();
              clearTimeout(timer);
              resolve(true);
            }
          });
          observer.observe(el, { attributes: true, attributeFilter: ['style'] });
          const timer = setTimeout(() => { observer.disconnect(); resolve(false); }, 450);
        }));
        assert.equal(resumed, false, 'Mantener el puntero encima no vuelve a iniciar el vaivén');
        await page.mouse.move(8, 8);
        await launcher.focus();
        await page.waitForFunction(() =>
          getComputedStyle(document.querySelector('.cookie-launcher [data-cookie-orb]')).transform !== 'none');
        await waitForRest();
        assert.equal(await transform(), 'none');
      }

      await launcher.focus();
      await page.keyboard.press(reduced ? 'Space' : 'Enter');
      const dialog = page.getByRole('dialog', { name: 'Panel de IA', exact: true });
      await dialog.getByRole('textbox', { name: 'Mensaje para la IA' }).waitFor();
      assert.equal(await page.locator('[data-cookie-panel-flight]').count(), reduced ? 0 : 1);
      await page.waitForFunction(() => {
        const panel = document.querySelector('[data-cookie-ai-dialog]');
        if (!panel) return false;
        const { transform, opacity } = getComputedStyle(panel);
        return opacity === '1' && (transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)');
      });
      const panel = await dialog.boundingBox();
      assert.ok(panel.x >= 10 && panel.y >= 10 && width - panel.x - panel.width >= 10);
      assert.ok(viewport.height - panel.y - panel.height >= 10);
      assert.equal(await dialog.evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius)), 24);
      await page.screenshot({ path: path.join(output, `cookie-r5e-panel-${capture}.png`) });

      await dialog.getByText('Nivel 1 de Cookie', { exact: true }).waitFor();
      const progress = dialog.getByRole('progressbar', { name: 'Progreso de XP de Cookie' });
      assert.equal(await progress.getAttribute('value'), '90');
      await dialog.getByText('Recompensas', { exact: true }).click();
      const glasses = dialog.getByRole('list', { name: 'Recompensas de Cookie' })
        .getByRole('listitem').filter({ hasText: 'Gafas' });
      await glasses.getByText('Nivel 2', { exact: true }).waitFor();
      assert.equal(await glasses.getByRole('button').count(), 0, 'Un cosmético bloqueado no tiene botón');

      const levelUp = () => page.evaluate(userId => {
        localStorage.setItem(`autopilot:gamification:${userId}`, JSON.stringify({ xp: 105 }));
        window.dispatchEvent(new CustomEvent('autopilot:xp', {
          detail: { userId, previousLevel: 1, level: 2, xp: 105, amount: 15, leveledUp: true, unlocked: [] },
        }));
      }, user.id);
      await levelUp();
      await dialog.getByText('Nivel 2 de Cookie', { exact: true }).waitFor();
      assert.equal(await progress.getAttribute('value'), '5');
      await glasses.getByText('Desbloqueado', { exact: true }).waitFor();
      const notice = page.getByText('¡Subiste al nivel 2!', { exact: true });
      await notice.waitFor();
      await page.getByText('Cookie desbloqueó: Gafas', { exact: true }).waitFor();
      if (!reduced) await dialog.locator('header [data-cookie-expression="happy"]').waitFor();
      else assert.equal(await dialog.locator('header [data-cookie-orb]').getAttribute('data-cookie-expression'), 'neutral');

      const noticeNode = await notice.elementHandle();
      await levelUp();
      assert.equal(await noticeNode.evaluate(el => el.isConnected), true);
      assert.equal(await notice.count(), 1);
      const equipNotice = dialog.getByRole('button', { name: 'Equipar gafas en Cookie' });
      await equipNotice.focus();
      await page.keyboard.press('Shift+Tab');
      assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true, 'El foco queda dentro del panel');
      await equipNotice.focus();
      await page.keyboard.press('Enter');
      await dialog.locator('header [data-cookie-cosmetic="glasses"]').waitFor({ state: 'attached' });
      await glasses.getByRole('button', { name: 'Quitar gafas' }).waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      await page.locator('[data-cookie-panel-flight]').waitFor({ state: 'detached' });
      assert.equal(await launcher.evaluate(el => el === document.activeElement), true);
      await launcher.locator('[data-cookie-cosmetic="glasses"]').waitFor({ state: 'attached' });
      if (width === 1440) {
        await page.reload();
        await page.locator('html[data-cookie-startup-ready]').waitFor({ state: 'attached' });
        await launcher.click();
        await dialog.getByText('Nivel 2 de Cookie', { exact: true }).waitFor();
        await dialog.getByText('Recompensas', { exact: true }).click();
        await glasses.getByText('Equipado', { exact: true }).waitFor();
        assert.equal(await notice.count(), 0);
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
      }
      await page.evaluate(userId => {
        localStorage.setItem(`autopilot:gamification:${userId}`, JSON.stringify({ xp: 4500 }));
        window.dispatchEvent(new Event('autopilot:xp'));
      }, user.id);
      await launcher.click();
      await dialog.getByText('Nivel 10 de Cookie', { exact: true }).waitFor();
      await dialog.getByText('Recompensas', { exact: true }).click();
      for (const name of ['auriculares', 'gorro de graduación', 'bufanda']) {
        await dialog.getByRole('button', { name: `Equipar ${name}`, exact: true }).click();
      }
      const header = dialog.locator('header');
      await header.locator('[data-cookie-cosmetic="graduation-cap"]').waitFor({ state: 'attached' });
      await dialog.getByRole('button', { name: 'Equipar corona', exact: true }).click();
      await header.locator('[data-cookie-cosmetic="crown"]').waitFor({ state: 'attached' });
      assert.equal(await header.locator('[data-cookie-cosmetic="graduation-cap"]').count(), 0);
      assert.equal(await header.locator('[data-cookie-cosmetic]').count(), 4);
      assert.ok(await header.evaluate(el => [...el.querySelectorAll('[data-cookie-cosmetic]')].every(item => {
        const accessory = item.getBoundingClientRect();
        const headerBounds = el.getBoundingClientRect();
        const title = el.querySelector('h2').getBoundingClientRect();
        return accessory.top >= headerBounds.top && accessory.bottom <= headerBounds.bottom && accessory.right < title.left;
      })), 'Los accesorios quedan en la cabecera sin tapar el título');
      await dialog.getByRole('list', { name: 'Recompensas de Cookie' }).evaluate(el => { el.parentElement.scrollTop = 0; });
      await page.screenshot({ path: path.join(output, `cookie-r5c-panel-${capture}.png`) });
      await dialog.getByRole('button', { name: 'Quitar gafas', exact: true }).click();
      await header.locator('[data-cookie-cosmetic="glasses"]').waitFor({ state: 'detached' });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached' });
      await page.locator('[data-cookie-panel-flight]').waitFor({ state: 'detached' });
      assert.equal(await launcher.locator('[data-cookie-cosmetic]').count(), 3);
      await page.screenshot({ path: path.join(output, `cookie-r5c-flotante-${capture}.png`) });
      if (width === 1440) {
        await page.clock.install();
        await page.mouse.move(8, 8);
        await page.reload();
        await page.locator('html[data-cookie-startup-ready]').waitFor({ state: 'attached' });
        await launcher.locator('[data-cookie-expression="neutral"]').waitFor({ state: 'attached' });
        await page.clock.fastForward(61_000);
        await launcher.locator('[data-cookie-expression="sleeping"]').waitFor({ state: 'attached' });
        await page.screenshot({ path: path.join(output, 'cookie-reposo-dormida.png') });
        await launcher.focus();
        await launcher.locator('[data-cookie-expression="surprised"]').waitFor({ state: 'attached' });
        await launcher.locator('[data-cookie-expression="neutral"]').waitFor({ state: 'attached' });
        await page.getByRole('link', { name: 'Dashboard', exact: true }).first().click();
        await page.waitForURL(WEB + '/');
        assert.equal(await launcher.locator('[data-cookie-cosmetic]').count(), 3);
      }
      console.log(`PASS Cookie R5c ${capture}: equipar, quitar, hueco cabeza y aviso interactivo`);
      console.log(`PASS Cookie R5b ${capture}: progreso, recompensas y aviso de nivel`);
      console.log(`PASS Cookie R5e ${capture}: bienvenida, posición, panel flotante y teclado`);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyCookieMotion };
