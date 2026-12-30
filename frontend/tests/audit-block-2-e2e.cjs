const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');

const TASK = 'Entrega de laboratorio';
const NOTEBOOK = 'Apuntes de laboratorio';
const NOTE = 'Resultados del laboratorio';
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 667, height: 375 },
  { width: 844, height: 390 },
  { width: 1440, height: 900 },
];
const EXPORTS = [
  { label: 'Exportar datos de estudio (JSON)', filename: 'atlantium-mis-datos.json', feedback: /Datos de estudio descargados/ },
  { label: 'Tareas (.xlsx)', filename: 'tareas-atlantium.xlsx', feedback: /Tareas exportadas/, content: TASK },
  { label: 'Cuadernos (.xlsx)', filename: 'cuadernos-atlantium.xlsx', feedback: /Cuadernos exportados/, content: NOTE },
];

async function assertReachable(locator) {
  assert.ok(await locator.evaluate((element) => {
    const { top, bottom, left, right, width, height } = element.getBoundingClientRect();
    const underneath = document.elementFromPoint(left + width / 2, top + height / 2);
    return top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth &&
      element.contains(underneath);
  }), 'El control debe estar en pantalla y se debe poder pulsar');
}

async function verifyAgenda(page, tap, WEB, output, label, date) {
  await page.goto(WEB + '/planner');
  const calendar = page.locator('#planner-calendar');
  const today = calendar.locator(`[data-week-day="${date}"] button[aria-current="date"]`);
  await calendar.getByText(TASK, { exact: true }).waitFor();
  assert.equal(await today.getAttribute('aria-pressed'), 'true');
  const trigger = calendar.getByRole('button', { name: 'Agenda', exact: true });
  await (tap ? trigger.tap() : trigger.press('Enter'));

  const agenda = page.getByRole('complementary', { name: 'Agenda lateral' });
  const task = agenda.getByRole('button', { name: new RegExp(TASK) });
  await task.waitFor();
  assert.equal(await agenda.evaluate((element) => element === document.activeElement), true);
  await assertReachable(task);
  if (output) await page.screenshot({ path: path.join(output, `agenda-${label}.png`), animations: 'disabled' });

  const close = agenda.getByRole('button', { name: 'Cerrar agenda' });
  await (tap ? close.tap() : close.press('Enter'));
  await agenda.waitFor({ state: 'hidden' });
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(await trigger.evaluate((element) => element === document.activeElement), true);
  assert.equal(await today.getAttribute('aria-pressed'), 'true');
  await assertReachable(trigger);
}

async function assertExportLayout(row, narrow) {
  const size = await row.evaluate((element) => {
    const text = element.querySelector('.settings-row-description');
    const buttons = [...element.querySelectorAll('button')];
    const rowBox = element.getBoundingClientRect();
    const textBox = text.getBoundingClientRect();
    return {
      rowWidth: rowBox.width,
      textWidth: textBox.width,
      textHeight: textBox.height,
      textBottom: textBox.bottom,
      buttons: buttons.map((button) => {
        const { left, right, height, top } = button.getBoundingClientRect();
        return {
          height,
          top,
          fits: left >= rowBox.left && right <= rowBox.right && button.scrollWidth <= button.clientWidth,
        };
      }),
      pageFits: document.documentElement.scrollWidth <= innerWidth + 1,
    };
  });

  assert.ok(size.pageFits, 'Ajustes no debe desbordar horizontalmente');
  assert.ok(size.textHeight > 0 && size.textHeight < 150 && size.textWidth >= 200, JSON.stringify(size));
  assert.ok(size.buttons.every(({ height, fits }) => height >= 44 && fits), JSON.stringify(size));
  if (narrow) {
    assert.ok(size.textWidth >= size.rowWidth * 0.8, JSON.stringify(size));
    assert.ok(size.buttons.every(({ top }) => top >= size.textBottom), JSON.stringify(size));
  }
}

async function verifyExports(page, tap, WEB, output, label) {
  await page.goto(WEB + '/settings?tab=account');
  const card = page.locator('#setting-data-center');
  await card.locator('[data-data-center-summary]').waitFor();
  const row = card.locator('#setting-export');
  await row.getByText(/El JSON no guarda el contenido de archivos ni de Office/).waitFor();
  assert.doesNotMatch(await row.innerText(), /copia completa/i);
  await assertExportLayout(row, await page.evaluate(() => innerWidth <= 480));
  if (output) {
    await row.evaluate((element) => {
      element.scrollIntoView({ block: 'start' });
      window.scrollBy(0, -60);
    });
    await page.screenshot({ path: path.join(output, `exportacion-${label}.png`), animations: 'disabled' });
  }

  for (const { label: buttonName, filename, feedback, content } of EXPORTS) {
    const button = row.getByRole('button', { name: buttonName, exact: true });
    await button.evaluate((element) => element.scrollIntoView({ block: 'center' }));
    await assertReachable(button);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      tap ? button.tap() : button.press('Enter'),
    ]);
    assert.equal(download.suggestedFilename(), filename);
    const bytes = await fs.readFile(await download.path());
    if (content) {
      const workbook = await JSZip.loadAsync(bytes);
      assert.ok(workbook.file('xl/workbook.xml'));
      const sheet = await workbook.file('xl/worksheets/sheet1.xml').async('string');
      assert.ok(sheet.includes(content), filename);
    } else {
      const data = JSON.parse(bytes.toString('utf8'));
      assert.ok(data.tasks.some(({ title }) => title === TASK));
      assert.ok(data.notebooks.some(({ content }) => content === NOTE));
      const office = data.office_documents.find(doc => doc.title === 'Informe de laboratorio');
      assert.ok(office && !('content' in office));
      assert.ok(!bytes.toString('utf8').includes('Texto reservado del informe'));
    }
    await card.getByRole('status').filter({ hasText: feedback }).waitFor();
  }
}

async function verifyAuditBlock2(browser, { WEB, request, output }) {
  // El siguiente viernes permite reproducir el final de la semana sin tareas vencidas.
  const friday = new Date();
  friday.setUTCDate(friday.getUTCDate() + ((5 - friday.getUTCDay() + 7) % 7) + 7);
  friday.setUTCHours(12, 0, 0, 0);
  const date = friday.toISOString().slice(0, 10);
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `audit-block-2-${Date.now()}@example.com`,
    password: 'AuditBlockTwo123',
    full_name: 'Estudiante de prueba',
  });
  const user = await request('/auth/me', token);
  await request('/tasks', token, 'POST', { title: TASK, due_at: date + 'T18:00:00', estimated_minutes: 60 });
  await request('/notebooks', token, 'POST', { title: NOTEBOOK, content: NOTE });
  await request('/office/documents', token, 'POST', {
    title: 'Informe de laboratorio', content: '<p>Texto reservado del informe</p>',
  });
  if (output) await fs.mkdir(output, { recursive: true });

  for (const viewport of VIEWPORTS) {
    const mobile = viewport.width < 1000;
    for (const theme of ['light', 'dark']) {
      const context = await browser.newContext({
        viewport,
        isMobile: mobile,
        hasTouch: mobile,
        colorScheme: theme,
        reducedMotion: theme === 'light' ? 'reduce' : 'no-preference',
        serviceWorkers: 'block',
        timezoneId: 'UTC',
      });
      try {
        await context.addInitScript(({ token, user, theme }) => {
          localStorage.setItem('autopilot_token', token);
          localStorage.setItem('autopilot_user', JSON.stringify(user));
          localStorage.setItem('hasCompletedOnboarding_v1', 'true');
          localStorage.setItem('academic-autopilot-theme-v18', theme);
        }, { token, user, theme });
        const page = await context.newPage();
        await page.clock.setFixedTime(friday);
        const label = `${viewport.width}x${viewport.height}-${theme}`;
        await verifyAgenda(page, mobile, WEB, output, label, date);
        await verifyExports(page, mobile, WEB, output, label);

        if (viewport.width === 390) {
          const exportRow = page.locator('#setting-export');
          for (const textScale of [100, 125]) {
            if (textScale === 125) {
              await page.evaluate(() => {
                const key = 'academic-autopilot-preferences';
                const preferences = JSON.parse(localStorage.getItem(key) || '{}');
                localStorage.setItem(key, JSON.stringify({ ...preferences, textScale: 125 }));
              });
              await page.reload();
              await exportRow.waitFor();
              assert.equal(await page.locator('html').evaluate((element) => getComputedStyle(element).fontSize), '20px');
            }
            for (const width of [320, 360, 390, 430, 480]) {
              await page.setViewportSize({ width, height: 844 });
              await assertExportLayout(exportRow, true);
            }
          }
        }
        console.log('PASS Agenda y exportación · ' + label);
      } finally {
        await context.close();
      }
    }
  }
}

module.exports = { verifyAuditBlock2 };
