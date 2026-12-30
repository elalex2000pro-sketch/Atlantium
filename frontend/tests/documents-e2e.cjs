const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 2, `${label}: horizontal overflow ${overflow}px`);
}

async function switchOfficeAccount(page, WEB, email, password) {
  await require('./e2e-logout.cjs').logoutViaSidebarMenu(page);
  await page.waitForURL('**/login');
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Entrar', exact: true }).click();
  await page.waitForURL(`${WEB}/`);
  await page.goto(WEB + '/office', { waitUntil: 'domcontentloaded' });
}

async function verifyDocuments(browser, { WEB, request, output } = {}) {
  const password = 'DocumentsTest123';
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `documents-e2e-${Date.now()}@example.com`,
    password,
    full_name: 'Estudiante Documentos',
  });
  const user = await request('/auth/me', token);

  // Seed real notebook + real Office docs (text + sheet) so explorer, recents, and folders have real data.
  await request('/notebooks', token, 'POST', { title: 'Cuaderno de Biología' });
  const seededDoc = await request('/office/documents', token, 'POST', {
    title: 'Memoria de Laboratorio',
    kind: 'document',
    content: '<h1>Memoria</h1><p>Resultados experimentales</p>',
    folder: 'Biología',
  });
  await request('/office/documents', token, 'POST', {
    title: 'Calificaciones Trimestre',
    kind: 'sheet',
    content: JSON.stringify({ A1: 'Asignatura', B1: 'Nota', A2: 'Física', B2: '9' }),
    folder: 'Notas',
  });

  const savedOldLayout = JSON.stringify({ editor: { x: 0, y: 0, w: 12, h: 10 } });
  const shotDir = output ? path.join(output, 'documentos-2-7') : null;
  if (shotDir) await fs.mkdir(shotDir, { recursive: true });

  // 1. 1920x1080 flow: explorer, no fake presentations, keyboard, calculator,
  //    collapsible workspace/editor toolbars WITHOUT remounting CKEditor or losing content,
  //    densities, draft recovery, folders, duplication, history, export, /office routes, and screenshots.
  {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      serviceWorkers: 'block',
      reducedMotion: 'no-preference',
      acceptDownloads: true,
    });
    try {
      await context.addInitScript(({ token, user, savedOldLayout }) => {
        if (!sessionStorage.getItem('documents-e2e-session-seeded')) {
          localStorage.setItem('autopilot_token', token);
          localStorage.setItem('autopilot_user', JSON.stringify(user));
          sessionStorage.setItem('documents-e2e-session-seeded', '1');
        }
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        if (!localStorage.getItem('layout_documents')) {
          localStorage.setItem('layout_documents', savedOldLayout);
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
      }, { token, user, savedOldLayout });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      await page.goto(WEB + '/documents', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-documents-view]').waitFor({ timeout: 30000 });
      assert.equal(
        await page.evaluate(() => localStorage.getItem('layout_documents')),
        savedOldLayout,
        'layout_documents persistent key must be preserved',
      );

      // Verify "+ Nuevo" dialog has real 4 choices and NO fake Presentations button; Escape closes it.
      await page.getByRole('button', { name: 'Nuevo', exact: true }).click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ timeout: 5000 });
      assert.equal(
        await dialog.getByRole('button', { name: /Presentaci/i }).count(),
        0,
        'Must not include fake presentation buttons',
      );
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached', timeout: 5000 });

      // Calculator preserved and toggleable.
      await page.getByRole('button', { name: 'Herramientas', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Calculadora', exact: true }).click();
      await page.getByRole('button', { name: 'Herramientas', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Ocultar calculadora', exact: true }).click();

      // Switch to Documentos y hojas tab via keyboard (ArrowRight).
      const notesTab = page.getByRole('tab', { name: /Cuadernos/ });
      await notesTab.focus();
      await page.keyboard.press('ArrowRight');
      const formalTab = page.getByRole('tab', { name: /Documentos y hojas/ });
      assert.equal(await formalTab.getAttribute('aria-selected'), 'true');
      await page.locator('[data-office-library]').waitFor({ timeout: 20000 });
      await page.getByText('Memoria de Laboratorio').first().waitFor({ timeout: 20000 });

      // Capture 1920x1080 Light & Dark of the unified Documentos explorer.
      await assertNoHorizontalOverflow(page, '1920 light documents');
      if (shotDir) {
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotDir, 'documentos-1920-light.png') });
      }
      await page.evaluate(() => {
        localStorage.setItem('academic-autopilot-theme-v18', 'dark');
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-documents-view]').waitFor({ timeout: 30000 });
      await page.getByRole('tab', { name: /Documentos y hojas/ }).click();
      await page.locator('[data-office-library]').waitFor({ timeout: 20000 });
      await page.getByText('Memoria de Laboratorio').first().waitFor({ timeout: 20000 });
      await assertNoHorizontalOverflow(page, '1920 dark documents');
      if (shotDir) {
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotDir, 'documentos-1920-dark.png') });
      }

      // Verify recents collapse & grid/list view mode persist per user.
      await page.getByRole('button', { name: 'Lista', exact: true }).click();
      const listView = page.locator('[data-office-list][data-view-mode="list"]');
      await listView.waitFor({ timeout: 5000 });
      const viewModeKey = `atlantium:office:view-mode:${user.id}`;
      assert.equal(await page.evaluate(key => localStorage.getItem(key), viewModeKey), 'list');
      await page.getByRole('button', { name: 'Ocultar recientes' }).click();
      await page.getByRole('button', { name: 'Mostrar recientes' }).waitFor({ timeout: 5000 });

      // Folder filter + type filter.
      const selectMenuOption = async (label, optionName) => {
        await page.getByRole('combobox', { name: label, exact: true }).click();
        await page.getByRole('listbox').getByRole('option', { name: optionName, exact: true }).click();
      };
      await selectMenuOption('Carpeta', 'Biología');
      await page.waitForFunction(() => document.querySelectorAll('[data-office-list] article').length === 1, { timeout: 5000 });
      await selectMenuOption('Carpeta', 'Todas las carpetas');
      await selectMenuOption('Filtrar por tipo', 'Hojas');
      await page.waitForFunction(() => document.querySelectorAll('[data-office-list] article').length === 1, { timeout: 5000 });
      await selectMenuOption('Filtrar por tipo', 'Todos los tipos');
      await page.waitForFunction(() => document.querySelectorAll('[data-office-list] article').length === 2, { timeout: 5000 });

      // Expand Recientes again and verify opening from Recientes in /documents opens the editor directly.
      await page.getByRole('button', { name: 'Mostrar recientes' }).click();
      await page.locator('[data-office-recents] button').filter({ hasText: 'Memoria de Laboratorio' }).first().click();
      await page.locator('.ck-editor__editable[contenteditable=true]').waitFor({ timeout: 60000 });
      assert.equal(await page.locator('[data-office-library]').count(), 0, 'Opening from Recientes must show editor');
      await page.getByRole('button', { name: 'Mis documentos', exact: true }).click();
      await page.locator('[data-office-library]').waitFor({ timeout: 20000 });

      // Verify creating a sheet via "+ Nuevo", switching to another tab and returning does NOT create extra records.
      const beforeCreateCount = (await request('/office/documents', token)).length;
      await page.getByRole('button', { name: 'Nuevo', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: /Hoja de cálculo/ }).click();
      await page.getByRole('status').filter({ hasText: /Guardado|Sin guardar/ }).first().waitFor({ timeout: 10000 });
      await page.waitForFunction(
        async ({ expected, token }) => {
          const res = await fetch('/api/v1/office/documents', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!res.ok) return false;
          const items = await res.json();
          return items.length === expected;
        },
        { expected: beforeCreateCount + 1, token },
        { timeout: 15000 },
      );

      // Switch away to Cuadernos and back to Documentos y hojas: count must remain beforeCreateCount + 1!
      await page.getByRole('tab', { name: /Cuadernos/ }).click();
      await page.getByRole('tab', { name: /Documentos y hojas/ }).click();
      await page.locator('[data-office-library]').waitFor({ timeout: 20000 });
      await page.waitForTimeout(400);
      const afterRemountCount = (await request('/office/documents', token)).length;
      assert.equal(
        afterRemountCount,
        beforeCreateCount + 1,
        'Remounting AcademicOfficeView after tab switch must NOT create duplicate records',
      );

      // Open document via Acciones -> Abrir and verify editor opens, then test toolbar collapse.
      const openCard = page
        .locator('[data-office-list] article')
        .filter({ has: page.locator('strong', { hasText: 'Memoria de Laboratorio' }) })
        .first();
      await openCard.locator('summary').click();
      await openCard.getByRole('button', { name: 'Abrir', exact: true }).click();
      const editable = page.locator('.ck-editor__editable[contenteditable=true]');
      await editable.waitFor({ timeout: 60000 });
      await editable.fill('Texto activo protegido en memoria');
      await page.evaluate(() => {
        window.__ckNode = document.querySelector('.ck-editor__editable');
      });

      // Collapse Office toolbar while editing.
      await page.getByRole('button', { name: 'Plegar barra de herramientas' }).click();
      const preservedEditor = await page.evaluate(() => ({
        sameNode: window.__ckNode === document.querySelector('.ck-editor__editable'),
        text: document.querySelector('.ck-editor__editable')?.textContent || '',
      }));
      assert.equal(preservedEditor.sameNode, true, 'Collapsing toolbars must NOT remount WriterEditor');
      assert.ok(
        preservedEditor.text.includes('Texto activo protegido en memoria'),
        'Collapsing toolbars must preserve typed editor content',
      );

      // Restore bar and verify content + editor instance still intact.
      await page.getByRole('button', { name: 'Mostrar barra de herramientas' }).click();
      assert.equal(
        await page.evaluate(() => window.__ckNode === document.querySelector('.ck-editor__editable')),
        true,
        'Expanding toolbars must NOT remount WriterEditor',
      );

      // Wait for autosave, then verify /office/[id] direct link still works and preserves saved content.
      await page.getByRole('status').filter({ hasText: 'Guardado' }).first().waitFor({ timeout: 15000 });
      await page.goto(`${WEB}/office/${seededDoc.id}`, { waitUntil: 'domcontentloaded' });
      await editable.waitFor({ timeout: 60000 });
      await page.waitForFunction(() =>
        (document.querySelector('.ck-editor__editable')?.textContent || '').includes(
          'Texto activo protegido en memoria',
        ),
      );

      // Export HTML download check from WriterEditor Archivo menu.
      await page.getByRole('button', { name: 'Archivo', exact: true }).click();
      const downloadPromise = page.waitForEvent('download');
      await page.getByText('Guardar en el PC (.html)', { exact: true }).click();
      const download = await downloadPromise;
      assert.ok(download.suggestedFilename().endsWith('.html'));

      // Return to /office and verify draft recovery, duplicate, and history.
      await page.getByRole('button', { name: 'Volver a Office', exact: true }).click();
      await page.waitForURL('**/office');
      // Office reads the saved mode after mount. The outgoing grid stays during its exit animation.
      assert.equal(await page.evaluate(key => localStorage.getItem(key), viewModeKey), 'list');
      await listView.waitFor({ timeout: 20000 });

      // Seed local legacy draft and recover it.
      await page.evaluate(() => {
        localStorage.setItem(
          'academic-office-document-v1',
          JSON.stringify({ name: 'Borrador recuperable', html: '<p>Contenido recuperado</p>' }),
        );
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await listView.waitFor({ timeout: 20000 });
      await page.getByRole('button', { name: 'Guardar en la app', exact: true }).click();
      await page.waitForURL(/\/office\/[a-f0-9-]+$/);
      assert.equal(await page.evaluate(() => localStorage.getItem('academic-office-document-v1')), null);

      // Go back to /office, test Duplicate & History on Memoria de Laboratorio.
      await page.goto(WEB + '/office', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-office-library]').waitFor({ timeout: 20000 });
      const row = page
        .locator('[data-office-list] article')
        .filter({ has: page.locator('strong', { hasText: 'Memoria de Laboratorio' }) })
        .first();
      await row.locator('summary').click();
      await row.getByRole('button', { name: 'Duplicar', exact: true }).click();
      await page.locator('[data-office-list] article strong').filter({ hasText: '(copia)' }).first().waitFor({ timeout: 10000 });

      const otherEmail = `documents-other-${Date.now()}@example.com`;
      const { access_token: otherToken } = await request('/auth/register', null, 'POST', {
        email: otherEmail,
        password,
        full_name: 'Segunda cuenta Documentos',
      });
      const otherUser = await request('/auth/me', otherToken);
      const otherDoc = await request('/office/documents', otherToken, 'POST', {
        title: 'Documento de la segunda cuenta',
        kind: 'document',
        content: '<p>Contenido de prueba</p>',
      });
      await switchOfficeAccount(page, WEB, otherEmail, password);
      const gridView = page.locator('[data-office-list][data-view-mode="grid"]');
      const otherGridCard = gridView.getByText(otherDoc.title, { exact: true });
      await otherGridCard.waitFor({ timeout: 20000 });
      await page.getByRole('button', { name: 'Lista', exact: true }).click();
      await listView.getByText(otherDoc.title, { exact: true }).waitFor({ timeout: 5000 });
      await page.getByRole('button', { name: 'Cuadrícula', exact: true }).click();
      await otherGridCard.waitFor({ timeout: 5000 });
      const otherViewModeKey = `atlantium:office:view-mode:${otherUser.id}`;
      assert.equal(await page.evaluate(key => localStorage.getItem(key), otherViewModeKey), 'grid');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await otherGridCard.waitFor({ timeout: 20000 });
      // Volver antes de recibir el documento no debe guardar el editor vacío.
      await page.evaluate(id => {
        const original = window.fetch;
        window.fetch = async (input, init) => {
          const url = input instanceof Request ? input.url : String(input);
          if (new URL(url, location.href).pathname === '/api/v1/office/documents/' + id && init?.method === 'GET') {
            window.fetch = original;
            return new Promise((_, reject) => {
              init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
            });
          }
          return original(input, init);
        };
      }, otherDoc.id);
      await otherGridCard.click();
      await page.waitForURL(`**/office/${otherDoc.id}`);
      await page.getByText('Cargando documento…', { exact: true }).waitFor();
      await page.getByRole('button', { name: 'Volver a Office', exact: true }).click();
      await page.waitForURL('**/office');
      await otherGridCard.waitFor({ timeout: 20000 });
      const remainingDocs = await request('/office/documents', otherToken);
      assert.deepEqual(remainingDocs.map(doc => doc.id), [otherDoc.id], 'Volver durante la carga no debe crear otro documento');

      await switchOfficeAccount(page, WEB, user.email, password);
      await listView.getByText(seededDoc.title, { exact: true }).waitFor({ timeout: 20000 });

      // Switch to Essential density on /documents and verify no overflow and actions intact.
      await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('academic-autopilot-preferences') || '{}');
        localStorage.setItem('academic-autopilot-preferences', JSON.stringify({ ...raw, density: 'essential' }));
      });
      await page.goto(WEB + '/documents', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-documents-view][data-density="essential"]').waitFor({ timeout: 30000 });
      await assertNoHorizontalOverflow(page, '1920 dark essential documents');

      assert.deepEqual(errors, [], 'Unexpected page errors in 1920 documents flow');
    } finally {
      await context.close();
    }
  }

  // 2. 2560x1440 (2K) & 390x844 (mobile, reduced motion) Light & Dark screenshots + no overflow.
  for (const vp of [
    { width: 2560, height: 1440, tag: '2560', reducedMotion: 'no-preference' },
    { width: 390, height: 844, tag: '390', reducedMotion: 'reduce' },
  ]) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      serviceWorkers: 'block',
      reducedMotion: vp.reducedMotion,
    });
    try {
      await context.addInitScript(({ token, user }) => {
        localStorage.setItem('autopilot_token', token);
        localStorage.setItem('autopilot_user', JSON.stringify(user));
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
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
      }, { token, user });

      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));

      await page.goto(WEB + '/documents', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-documents-view]').waitFor({ timeout: 30000 });
      await page.getByRole('tab', { name: /Documentos y hojas/ }).click();
      await page.locator('[data-office-library]').waitFor({ timeout: 20000 });
      await page.getByText('Memoria de Laboratorio').first().waitFor({ timeout: 20000 });
      await assertNoHorizontalOverflow(page, `${vp.tag} light documents`);
      if (shotDir) {
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotDir, `documentos-${vp.tag}-light.png`) });
      }

      await page.evaluate(() => {
        localStorage.setItem('academic-autopilot-theme-v18', 'dark');
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-documents-view]').waitFor({ timeout: 30000 });
      await page.getByRole('tab', { name: /Documentos y hojas/ }).click();
      await page.locator('[data-office-library]').waitFor({ timeout: 20000 });
      await page.getByText('Memoria de Laboratorio').first().waitFor({ timeout: 20000 });
      await assertNoHorizontalOverflow(page, `${vp.tag} dark documents`);
      if (shotDir) {
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotDir, `documentos-${vp.tag}-dark.png`) });
      }

      assert.deepEqual(errors, [], `Unexpected page errors in ${vp.tag} documents flow`);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyDocuments };
