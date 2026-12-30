// Pruebas E2E de regresión para AUD-07 (protección de anotaciones y metadatos del lector PDF):
// - AUD-07-01: QuotaExceededError en localStorage y fallo/reintento en IndexedDB sin pérdidas silenciosas.
// - AUD-07-02: Protección contra JSON corrupto o estructura inválida en autopilot_reader_highlights_v2:<accountId>.
// - AUD-07-03: Volcado de cambios pendientes (notas, marcapáginas, zoom, página) antes del debounce de 400 ms al recargar u ocultar.
// - AUD-07-04: Concurrencia entre dos pestañas sobre el mismo PDF (IndexedDB atómico + evento storage + Ctrl+Z + aislamiento por cuenta).
const assert = require('node:assert/strict');

function buildSyntheticPdf(label, pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>'];
  const kids = [];
  for (let i = 0; i < pages; i += 1) kids.push(`${3 + i * 2} 0 R`);
  objects.push(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i += 1) {
    const text = `BT /F1 18 Tf 54 720 Td (${label} pagina ${i + 1}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${3 + pages * 2} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`,
    );
    objects.push(`<< /Length ${Buffer.byteLength(text, 'latin1')} >>\nstream\n${text}\nendstream`);
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  let out = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function importPdf(page, WEB, name, pages) {
  await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').setInputFiles({
    name: `${name}.pdf`,
    mimeType: 'application/pdf',
    buffer: buildSyntheticPdf(name, pages),
  });
  const link = page.locator('a[href^="/library/"]:visible').filter({ hasText: name }).first();
  await link.waitFor({ timeout: 45000 });
  return (await link.getAttribute('href')).split('/').at(-1);
}

async function openReader(page, WEB, bookId) {
  await page.goto(`${WEB}/library/${bookId}`, { waitUntil: 'domcontentloaded' });
  await page.locator('.pdf-reader-pages [data-page="1"] canvas').waitFor({ timeout: 45000 });
  await page.waitForTimeout(300);
}

async function dragRegionHighlight(page, pageNum, startFracX, startFracY, endFracX, endFracY) {
  const highlightBtn = page.locator('[data-reader-tool="highlight"]');
  if ((await highlightBtn.getAttribute('aria-pressed')) !== 'true') {
    await highlightBtn.click();
  }
  const canvas = page.locator(`.pdf-reader-pages [data-page="${pageNum}"] canvas`);
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  assert.ok(box, `Canvas visible en página ${pageNum} para subrayar`);
  await page.mouse.move(box.x + box.width * startFracX, box.y + box.height * startFracY);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * endFracX, box.y + box.height * endFracY, { steps: 8 });
  await page.mouse.up();
}

async function readBookFromIdb(page, userId, bookId) {
  return page.evaluate(
    async ({ uid, bid }) => {
      const key = `${encodeURIComponent(String(uid))}::${bid}`;
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('academic-autopilot-library-v2');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction('library_books', 'readonly');
          const req = tx.objectStore('library_books').get(key);
          req.onsuccess = () => resolve(req.result ?? null);
          req.onerror = () => reject(req.error);
        });
      } finally {
        db.close();
      }
    },
    { uid: userId, bid: bookId },
  );
}

async function verifyReaderAnnotationsSafety(browser, { WEB, request }) {
  const password = 'ReaderSafetyAud07!2026';
  const ts = Date.now();
  async function createAccount(tag) {
    const email = `aud07-${tag}-${ts}@example.com`;
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email,
      password,
      full_name: `Estudiante AUD07 ${tag}`,
    });
    const user = await request('/auth/me', token);
    return { email, token, user };
  }

  const accA = await createAccount('A');
  const accB = await createAccount('B');
  const hlKeyA = `autopilot_reader_highlights_v2:${encodeURIComponent(String(accA.user.id))}`;
  const hlKeyB = `autopilot_reader_highlights_v2:${encodeURIComponent(String(accB.user.id))}`;

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    storageState: { cookies: [], origins: [{ origin: new URL(WEB).origin, localStorage: [
      { name: 'autopilot_token', value: accA.token },
      { name: 'autopilot_user', value: JSON.stringify(accA.user) },
      { name: 'hasCompletedOnboarding_v1', value: 'true' },
    ] }] },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  async function loginViaUi(targetPage, email) {
    await targetPage.goto(WEB + '/login', { waitUntil: 'networkidle' });
    await targetPage.locator('input[type=email]').fill(email);
    await targetPage.locator('input[type=password]').fill(password);
    await targetPage.getByRole('button', { name: 'Entrar', exact: true }).click();
    await targetPage.waitForURL(WEB + '/', { timeout: 30000 });
    await targetPage.evaluate(() => localStorage.setItem('hasCompletedOnboarding_v1', 'true'));
  }

  try {
    await page.goto(WEB + '/library', { waitUntil: 'networkidle' });
    const book1Id = await importPdf(page, WEB, 'Fisica AUD07 Libro 1', 4);
    const book2Id = await importPdf(page, WEB, 'Quimica AUD07 Libro 2', 3);

    // =========================================================================
    // 1. AUD-07-01A: localStorage.setItem lanza QuotaExceededError al subrayar
    // =========================================================================
    await openReader(page, WEB, book1Id);
    await page.evaluate((targetKey) => {
      window.__aud07OrigSetItem = Storage.prototype.setItem;
      window.__aud07FailQuota = true;
      Storage.prototype.setItem = function (key, value) {
        if (window.__aud07FailQuota && key === targetKey) {
          throw new DOMException('Cuota de almacenamiento sintética agotada', 'QuotaExceededError');
        }
        return window.__aud07OrigSetItem.call(this, key, value);
      };
    }, hlKeyA);

    await dragRegionHighlight(page, 1, 0.15, 0.2, 0.55, 0.26);

    const saveAlert = page.locator('[data-reader-save-error]');
    await saveAlert.waitFor({ timeout: 10000 });
    assert.match(await saveAlert.innerText(), /No hay espacio suficiente/i, 'Muestra aviso claro de cuota en español');
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), hlKeyA),
      null,
      'No simula guardado exitoso en localStorage al fallar QuotaExceededError',
    );

    // Reintentar mientras sigue fallando mantiene el aviso.
    await saveAlert.getByRole('button', { name: 'Reintentar' }).click();
    await saveAlert.waitFor({ state: 'visible', timeout: 5000 });

    // Restaurar cuota y reintentar: debe guardar y ocultar el aviso.
    await page.evaluate(() => {
      window.__aud07FailQuota = false;
      if (window.__aud07OrigSetItem) {
        Storage.prototype.setItem = window.__aud07OrigSetItem;
      }
    });
    await saveAlert.getByRole('button', { name: 'Reintentar' }).click();
    await saveAlert.waitFor({ state: 'detached', timeout: 10000 });

    const savedAfterQuotaRetry = await page.evaluate(
      ({ key, bid }) => JSON.parse(localStorage.getItem(key) || '{}')[bid] || [],
      { key: hlKeyA, bid: book1Id },
    );
    assert.equal(savedAfterQuotaRetry.length, 1, 'El subrayado pendiente se guarda correctamente al reintentar');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.pdf-reader-pages [data-page="1"] .pdf-highlight').first().waitFor({ timeout: 45000 });

    // =========================================================================
    // 2. AUD-07-01B: Fallo en IndexedDB conserva pendingPatchRef y guarda al reintentar
    // =========================================================================
    await page.evaluate(() => {
      window.__aud07OrigPut = IDBObjectStore.prototype.put;
      window.__aud07FailIdbPut = true;
      IDBObjectStore.prototype.put = function (...args) {
        if (window.__aud07FailIdbPut && this.name === 'library_books') {
          throw new DOMException('Cuota de IndexedDB sintética agotada', 'QuotaExceededError');
        }
        return window.__aud07OrigPut.apply(this, args);
      };
    });

    await page.locator('[data-reader-tool="notes"]').click();
    const idbProtectedNote = 'Nota conservada en pendingPatchRef tras fallo de IndexedDB';
    await page.getByLabel('Notas del libro').fill(idbProtectedNote);
    await page.locator('[data-reader-tool="bookmark"]').click();

    await saveAlert.waitFor({ timeout: 10000 });
    assert.match(await saveAlert.innerText(), /No hay espacio suficiente|No se pudieron guardar/i);
    assert.equal(await page.getByText('Error al guardar').count(), 1, 'Indicador de notas refleja fallo de guardado');

    // beforeunload debe proteger mientras haya cambios sin confirmar tras fallo.
    const preventedWhileFailed = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    assert.equal(preventedWhileFailed, true, 'beforeunload protege cambios sin confirmar tras error de almacenamiento');

    // Recuperar IndexedDB y pulsar Reintentar.
    await page.evaluate(() => {
      window.__aud07FailIdbPut = false;
      if (window.__aud07OrigPut) {
        IDBObjectStore.prototype.put = window.__aud07OrigPut;
      }
    });
    await saveAlert.getByRole('button', { name: 'Reintentar' }).click();
    await saveAlert.waitFor({ state: 'detached', timeout: 10000 });

    // Con todo guardado, beforeunload no debe bloquear el cierre normal.
    const preventedWhenSaved = await page.evaluate(() => {
      const ev = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    assert.equal(preventedWhenSaved, false, 'beforeunload no bloquea el cierre normal cuando todo está guardado');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.pdf-reader-pages [data-page="1"] canvas').waitFor({ timeout: 45000 });
    await page.locator('[data-reader-tool="notes"]').click();
    assert.equal(
      await page.getByLabel('Notas del libro').inputValue(),
      idbProtectedNote,
      'La nota conservada en pendingPatchRef persiste tras recuperar IndexedDB y reintentar',
    );
    const idbBookAfterRetry = await readBookFromIdb(page, accA.user.id, book1Id);
    assert.deepEqual(idbBookAfterRetry.bookmarks, [1], 'El marcapáginas pendiente también se guarda al reintentar');

    // =========================================================================
    // 3. AUD-07-02: JSON corrupto en autopilot_reader_highlights_v2:<accountId>
    //    NO sobrescribe ni borra datos ajenos ni autopilot_reader_highlights_v1
    // =========================================================================
    const legacyV1Snapshot = JSON.stringify({
      'legacy-book-keep': [{ id: 'v1-hl', page: 1, rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.02 }], createdAt: 1 }],
    });
    const corruptedRaw =
      '{"' + book1Id + '":[{"id":"existing-book1","page":1,"rects":[{"x":0.1,"y":0.1,"w":0.2,"h":0.02}],"createdAt":1}]CORRUPTO';

    await page.evaluate(
      ({ keyA, corrupted, legacy }) => {
        localStorage.setItem('autopilot_reader_highlights_v1', legacy);
        localStorage.setItem(keyA, corrupted);
      },
      { keyA: hlKeyA, corrupted: corruptedRaw, legacy: legacyV1Snapshot },
    );

    await openReader(page, WEB, book2Id);
    await saveAlert.waitFor({ timeout: 10000 });
    assert.match(await saveAlert.innerText(), /dañados/i, 'Avisa claramente de que los subrayados guardados están dañados');

    // Intentar crear un subrayado en Libro 2: NO debe sobrescribir la cadena corrupta.
    await dragRegionHighlight(page, 1, 0.2, 0.3, 0.6, 0.36);
    await page.waitForTimeout(200);
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), hlKeyA),
      corruptedRaw,
      'El JSON corrupto original en v2:<accountId> NO fue sobrescrito al subrayar en otro libro',
    );
    assert.equal(
      await page.evaluate(() => localStorage.getItem('autopilot_reader_highlights_v1')),
      legacyV1Snapshot,
      'autopilot_reader_highlights_v1 permanece intacto',
    );

    // Probar también estructura inválida (JSON válido pero array en lugar de objeto).
    const invalidShapeRaw = '["estructura-invalida"]';
    await page.evaluate(
      ({ keyA, invalid }) => localStorage.setItem(keyA, invalid),
      { keyA: hlKeyA, invalid: invalidShapeRaw },
    );
    await openReader(page, WEB, book2Id);
    await saveAlert.waitFor({ timeout: 10000 });
    await dragRegionHighlight(page, 1, 0.2, 0.4, 0.5, 0.45);
    await page.waitForTimeout(200);
    assert.equal(
      await page.evaluate((key) => localStorage.getItem(key), hlKeyA),
      invalidShapeRaw,
      'Estructura JSON inválida tampoco se sobrescribe destructivamente',
    );

    // Restaurar almacenamiento de subrayados limpio para las pruebas siguientes.
    await page.evaluate((keyA) => localStorage.removeItem(keyA), hlKeyA);

    // =========================================================================
    // 4. AUD-07-03: Volcado antes del debounce de 400 ms al recargar y al ocultar
    // =========================================================================
    await openReader(page, WEB, book1Id);
    const pageField = page.getByRole('spinbutton', { name: 'Ir a la página' });
    await pageField.fill('3');
    await pageField.press('Enter');
    await page.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '3');
    await page.getByRole('button', { name: 'Aumentar zoom' }).click();
    await page.locator('[data-reader-tool="bookmark"]').click();
    await page.locator('[data-reader-tool="notes"]').click();

    const fastReloadNote = 'Nota editada y recargada en menos de 400ms (AUD-07-03)';
    await page.getByLabel('Notas del libro').fill(fastReloadNote);
    // Recarga inmediata (<50ms después de escribir, antes del debounce de 400ms).
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.pdf-reader-pages [data-page="3"] canvas').waitFor({ timeout: 45000 });
    await page.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '3', null, {
      timeout: 30000,
    });
    assert.equal(await page.locator('.pdf-reader-zoom').innerText(), '110%', 'Zoom persiste tras recarga <400ms');
    await page.locator('[data-reader-tool="notes"]').click();
    assert.equal(
      await page.getByLabel('Notas del libro').inputValue(),
      fastReloadNote,
      'Notas editadas persisten tras recarga inmediata (<400ms)',
    );
    const idbAfterFastReload = await readBookFromIdb(page, accA.user.id, book1Id);
    assert.ok(idbAfterFastReload.bookmarks.includes(3), 'Marcapáginas persiste tras recarga <400ms');

    // Verificar también visibilitychange -> hidden antes de los 400ms.
    const hiddenNote = 'Nota volcada en visibilitychange hidden (<400ms)';
    await page.getByLabel('Notas del libro').fill(hiddenNote);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => 'hidden',
      });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(150);
    const idbAfterVisibility = await readBookFromIdb(page, accA.user.id, book1Id);
    assert.equal(
      idbAfterVisibility.notes,
      hiddenNote,
      'visibilitychange(hidden) vuelca los cambios pendientes antes del debounce de 400ms',
    );

    // =========================================================================
    // 5. AUD-07-04: Dos pestañas abiertas sobre el mismo PDF + Ctrl+Z + aislamiento
    // =========================================================================
    const tabA = await context.newPage();
    const tabB = await context.newPage();
    tabA.on('pageerror', (err) => pageErrors.push(`tabA: ${err.message}`));
    tabB.on('pageerror', (err) => pageErrors.push(`tabB: ${err.message}`));

    await Promise.all([openReader(tabA, WEB, book1Id), openReader(tabB, WEB, book1Id)]);

    // Pestaña A edita notas.
    await tabA.locator('[data-reader-tool="notes"]').click();
    const tabANote = 'Nota concurrente guardada desde pestaña A';
    await tabA.getByLabel('Notas del libro').fill(tabANote);
    await tabA.waitForTimeout(700);

    // Pestaña B (abierta desde antes) cambia zoom, añade marcador en página 2 y subraya en página 1.
    await tabB.getByRole('button', { name: 'Aumentar zoom' }).click(); // 110% -> 120%
    const pageFieldB = tabB.getByRole('spinbutton', { name: 'Ir a la página' });
    await pageFieldB.fill('2');
    await pageFieldB.press('Enter');
    await tabB.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '2');
    await tabB.locator('[data-reader-tool="bookmark"]').click();

    // Ir explícitamente a página 1 en ambas pestañas para tenerla visible bajo la cabecera fija.
    await pageFieldB.fill('1');
    await pageFieldB.press('Enter');
    await tabB.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '1');
    const pageFieldA = tabA.getByRole('spinbutton', { name: 'Ir a la página' });
    await pageFieldA.fill('1');
    await pageFieldA.press('Enter');
    await tabA.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '1');
    await tabB.waitForTimeout(200);

    await dragRegionHighlight(tabB, 1, 0.15, 0.25, 0.45, 0.31);
    await tabB.locator('.pdf-reader-pages [data-page="1"] .pdf-highlight').first().waitFor({ timeout: 10000 });
    await tabB.waitForTimeout(700);

    // Pestaña A recibe el subrayado de Pestaña B por evento storage sin recargar.
    await tabA.locator('.pdf-reader-pages [data-page="1"] .pdf-highlight').first().waitFor({ timeout: 10000 });
    assert.equal(
      await tabA.locator('.pdf-reader-pages [data-page="1"] .pdf-highlight').count(),
      1,
      'Pestaña A sincroniza en vivo el subrayado creado en Pestaña B',
    );

    // Pestaña A crea su propio subrayado: ambos deben coexistir en localStorage y en ambas pestañas.
    await dragRegionHighlight(tabA, 1, 0.15, 0.4, 0.55, 0.46);
    await tabB.waitForFunction(
      () => document.querySelectorAll('.pdf-reader-pages [data-page="1"] .pdf-highlight').length === 2,
      null,
      { timeout: 10000 },
    );
    const marksBothTabs = await tabA.evaluate(
      ({ key, bid }) => JSON.parse(localStorage.getItem(key) || '{}')[bid] || [],
      { key: hlKeyA, bid: book1Id },
    );
    assert.equal(marksBothTabs.length, 2, 'Los subrayados de Pestaña A y Pestaña B coexisten sin pisarse');

    // Ctrl+Z en Pestaña A deshace SOLO el subrayado de Pestaña A, preservando el de Pestaña B.
    await tabA.getByRole('region', { name: 'Páginas del PDF' }).focus();
    await tabA.keyboard.press('Control+z');
    await tabA.waitForFunction(
      () => document.querySelectorAll('.pdf-reader-pages [data-page="1"] .pdf-highlight').length === 1,
      null,
      { timeout: 10000 },
    );
    await tabB.waitForFunction(
      () => document.querySelectorAll('.pdf-reader-pages [data-page="1"] .pdf-highlight').length === 1,
      null,
      { timeout: 10000 },
    );

    // Verificar en IndexedDB que Pestaña B NO pisó la nota de Pestaña A y que los campos de B se guardaron.
    const idbConcurrent = await readBookFromIdb(tabA, accA.user.id, book1Id);
    assert.equal(
      idbConcurrent.notes,
      tabANote,
      'Transacción atómica IndexedDB preserva las notas de Pestaña A tras editar zoom/marcador en Pestaña B',
    );
    assert.equal(idbConcurrent.zoom, 120, 'El zoom editado en Pestaña B también se conserva');
    assert.ok(idbConcurrent.bookmarks.includes(2), 'El marcapáginas de Pestaña B también se conserva');

    // Un cambio de almacenamiento en otra cuenta (Account B) nunca contamina Pestaña A (Account A).
    await tabB.evaluate(
      ({ keyB, bid }) => {
        localStorage.setItem(
          keyB,
          JSON.stringify({
            [bid]: [{ id: 'other-account-hl', page: 1, rects: [{ x: 0.2, y: 0.5, w: 0.3, h: 0.04 }], createdAt: 99 }],
          }),
        );
      },
      { keyB: hlKeyB, bid: book1Id },
    );
    await tabA.waitForTimeout(300);
    assert.equal(
      await tabA.locator('.pdf-reader-pages [data-page="1"] .pdf-highlight').count(),
      1,
      'Un evento storage de otra cuenta no contamina los subrayados de la cuenta activa',
    );

    await tabB.close();
    await tabA.close();

    // =========================================================================
    // 6. Cambio de cuenta durante escritura pendiente con fallo: cero fugas entre cuentas
    // =========================================================================
    await openReader(page, WEB, book1Id);
    await page.evaluate(() => {
      window.__aud07OrigPut2 = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.name === 'library_books') {
          throw new DOMException('Error transitorio antes de cambiar de cuenta', 'UnknownError');
        }
        return window.__aud07OrigPut2.apply(this, args);
      };
    });
    await page.locator('[data-reader-tool="notes"]').click();
    await page.getByLabel('Notas del libro').fill('Nota secreta cuenta A que no debe fugarse a B');
    await saveAlert.waitFor({ timeout: 10000 });

    // Restaurar IndexedDB, navegar a Biblioteca, cerrar sesión e iniciar sesión como Cuenta B.
    await page.evaluate(() => {
      if (window.__aud07OrigPut2) {
        IDBObjectStore.prototype.put = window.__aud07OrigPut2;
      }
    });
    await page.getByRole('link', { name: 'Volver a la biblioteca' }).click();
    await page.waitForURL('**/library', { timeout: 30000 });
    await require('./e2e-logout.cjs').logoutViaSidebarMenu(page);
    await page.waitForURL('**/login', { timeout: 30000 });
    await loginViaUi(page, accB.email);

    const bookBId = await importPdf(page, WEB, 'Historia Cuenta B AUD07', 2);
    await openReader(page, WEB, bookBId);
    assert.equal(await page.locator('[data-reader-save-error]').count(), 0, 'Cuenta B no hereda avisos de error de Cuenta A');
    await page.locator('[data-reader-tool="notes"]').click();
    assert.equal(await page.getByLabel('Notas del libro').inputValue(), '', 'Cuenta B no recibe notas pendientes de Cuenta A');

    // Comprobar que los libros de Cuenta A no contaminaron la partición de Cuenta B en IndexedDB.
    const bookBRecord = await readBookFromIdb(page, accB.user.id, bookBId);
    assert.equal(bookBRecord.notes, '', 'Partición de Cuenta B limpia');
    assert.equal(await readBookFromIdb(page, accB.user.id, book1Id), null, 'Cuenta B no tiene acceso al libro de Cuenta A');

    assert.deepEqual(pageErrors, [], 'Sin errores de página no controlados durante AUD-07');
  } finally {
    await context.close();
  }
}

module.exports = { verifyReaderAnnotationsSafety };
