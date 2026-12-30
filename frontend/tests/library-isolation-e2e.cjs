const assert = require('node:assert/strict');

function buildPdf(label, pages) {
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

async function seedLegacyRecords(page, legacyBook, pdfBytes, legacyHighlights) {
  await page.evaluate(
    async ({ book, bytes, highlights }) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('academic-autopilot', 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains('library_books')) d.createObjectStore('library_books');
          if (!d.objectStoreNames.contains('library_files')) d.createObjectStore('library_files');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['library_books', 'library_files'], 'readwrite');
        tx.objectStore('library_books').put(book, book.id);
        tx.objectStore('library_files').put(
          new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
          book.id,
        );
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
      localStorage.setItem('autopilot_reader_highlights_v1', JSON.stringify(highlights));
    },
    { book: legacyBook, bytes: pdfBytes, highlights: legacyHighlights },
  );
}

async function readLegacyRecords(page, legacyId) {
  return page.evaluate(async (id) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('academic-autopilot');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const res = await new Promise((resolve, reject) => {
      const tx = db.transaction(['library_books', 'library_files'], 'readonly');
      const rBook = tx.objectStore('library_books').get(id);
      const rFile = tx.objectStore('library_files').get(id);
      tx.oncomplete = () =>
        resolve({
          book: rBook.result ?? null,
          hasBlob: rFile.result instanceof Blob,
          blobSize: rFile.result instanceof Blob ? rFile.result.size : 0,
        });
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    const rawHighlights = localStorage.getItem('autopilot_reader_highlights_v1');
    return { ...res, highlights: rawHighlights ? JSON.parse(rawHighlights) : null };
  }, legacyId);
}

async function readV2KeysForAccount(page, userId) {
  return page.evaluate(async (uid) => {
    const prefix = `${encodeURIComponent(String(uid))}::`;
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('academic-autopilot-library-v2');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const keys = (storeName) =>
      new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) return resolve([]);
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAllKeys();
        req.onsuccess = () => resolve(req.result.filter((k) => String(k).startsWith(prefix)));
        req.onerror = () => reject(req.error);
      });
    const bookKeys = await keys('library_books');
    const fileKeys = await keys('library_files');
    db.close();
    const hlRaw = localStorage.getItem(`autopilot_reader_highlights_v2:${encodeURIComponent(String(uid))}`);
    return { bookKeys, fileKeys, highlights: hlRaw ? JSON.parse(hlRaw) : {} };
  }, userId);
}

async function verifyLibraryIsolation(browser, { WEB, request }) {
  const password = 'SyntheticLibraryIso2026!';
  const ts = Date.now();
  async function createAccount(tag) {
    const email = `lib-iso-${tag}-${ts}@example.com`;
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email,
      password,
      full_name: `Estudiante ${tag}`,
    });
    const user = await request('/auth/me', token);
    return { email, token, user };
  }

  const accA = await createAccount('A');
  const accB = await createAccount('B');

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));

  async function loginViaUi(email) {
    await page.goto(WEB + '/login', { waitUntil: 'networkidle' });
    await page.locator('input[type=email]').fill(email);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.waitForURL(WEB + '/', { timeout: 30000 });
    await page.evaluate(() => localStorage.setItem('hasCompletedOnboarding_v1', 'true'));
  }

  async function logoutViaUi() {
    await require('./e2e-logout.cjs').logoutViaSidebarMenu(page);
    await page.waitForURL('**/login', { timeout: 30000 });
  }

  async function importPdf(name, pages) {
    await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
    await page.locator('input[type=file]').setInputFiles({
      name: `${name}.pdf`,
      mimeType: 'application/pdf',
      buffer: buildPdf(name, pages),
    });
    const link = page.locator('a[href^="/library/"]:visible').filter({ hasText: name }).first();
    await link.waitFor({ timeout: 45000 });
    return (await link.getAttribute('href')).split('/').at(-1);
  }

  async function openReader(id) {
    await page.goto(`${WEB}/library/${id}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.pdf-reader-pages [data-page="1"] canvas').waitFor({ timeout: 45000 });
    await page.waitForTimeout(500);
  }

  const legacyId = 'legacy-book-aud04';
  const legacyPdf = buildPdf('Libro Antiguo Sin Propietario', 3);
  const legacyBook = {
    id: legacyId,
    title: 'Libro Antiguo Sin Propietario',
    author: 'Autor previo',
    fileName: 'antiguo.pdf',
    pages: 3,
    size: legacyPdf.length,
    cover: '',
    addedAt: 1700000000000,
    updatedAt: 1700000000000,
    lastOpenedAt: 1700000005000,
    lastPage: 2,
    zoom: 100,
    notes: 'Nota antigua',
    bookmarks: [2],
  };
  const legacyHighlights = {
    [legacyId]: [{ id: 'legacy-hl-1', page: 1, rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }], createdAt: 1 }],
  };

  try {
    // 0. Sembrar datos antiguos sin propietario antes de iniciar sesión.
    await page.goto(WEB + '/login', { waitUntil: 'domcontentloaded' });
    await seedLegacyRecords(page, legacyBook, Array.from(legacyPdf), legacyHighlights);

    // 1. Cuenta A: importar, leer, editar (página, marcador, nota), subrayar y eliminar otro PDF.
    await loginViaUi(accA.email);

    // Datos antiguos no deben aparecer ni en Dashboard ni en Biblioteca, pero sí el aviso privado.
    await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
    assert.equal(await page.locator(`a[href="/library/${legacyId}"]`).count(), 0, 'Cuenta A no ve libro antiguo en Dashboard');

    await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
    assert.equal(await page.getByText('Libro Antiguo Sin Propietario').count(), 0, 'Cuenta A no ve libro antiguo en Biblioteca');
    const legacyNoticeA = page.locator('[data-legacy-library-notice]');
    await legacyNoticeA.waitFor({ timeout: 15000 });
    const noticeTextA = await legacyNoticeA.innerText();
    assert.doesNotMatch(noticeTextA, /Libro Antiguo Sin Propietario|antiguo\.pdf|Nota antigua/i, 'El aviso no expone datos privados');

    const bookAId = await importPdf('Apuntes Cuenta A', 4);
    const tempAId = await importPdf('Borrador Temporal A', 2);

    // Eliminar Borrador Temporal A desde la UI de Cuenta A.
    await page.getByRole('button', { name: /Eliminar Borrador Temporal A/i }).click();
    const deleteDialog = page.getByRole('dialog');
    await deleteDialog.waitFor({ timeout: 5000 });
    await deleteDialog.getByRole('button', { name: 'Eliminar PDF' }).click();
    await deleteDialog.waitFor({ state: 'detached', timeout: 5000 });
    assert.equal(await page.getByText('Borrador Temporal A').count(), 0, 'Libro eliminado desaparece de Cuenta A');

    // Abrir Apuntes Cuenta A: ir a página 3, añadir marcador, nota privada y subrayado.
    await openReader(bookAId);
    const pageField = page.getByRole('spinbutton', { name: 'Ir a la página' });
    await pageField.fill('3');
    await pageField.press('Enter');
    await page.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '3');

    await page.locator('[data-reader-tool="bookmark"]').click();
    await page.locator('[data-reader-tool="notes"]').click();
    await page.getByLabel('Notas del libro').fill('Nota privada exclusiva de Cuenta A');

    // Crear subrayado vía herramienta de subrayado (arrastre sobre página 3).
    await page.locator('[data-reader-tool="highlight"]').click();
    const targetPage = page.locator('.pdf-reader-pages [data-page="3"] canvas');
    await targetPage.scrollIntoViewIfNeeded();
    const box = await targetPage.boundingBox();
    assert.ok(box, 'Caja de página 3 visible para subrayar');
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.26, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(800);

    // Verificar Continuar leyendo en Dashboard de Cuenta A.
    await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
    const linkA = page.locator(`a[href="/library/${bookAId}"]`);
    await linkA.waitFor({ timeout: 30000 });
    assert.match(await linkA.innerText(), /Apuntes Cuenta A[\s\S]*pág\. 3[\s\S]*75%/i);

    // 2. Cierre de sesión real con edición pendiente: editar nota (timer 400 ms), volver a Biblioteca y pulsar Cerrar sesión de inmediato.
    await openReader(bookAId);
    await page.locator('[data-reader-tool="notes"]').click();
    const pendingNote = 'Nota pendiente preservada tras cierre de sesión real';
    await page.getByLabel('Notas del libro').fill(pendingNote);
    // Volver al shell mediante el enlace del lector y cerrar sesión real sin esperar al debounce.
    await page.getByRole('link', { name: 'Biblioteca' }).first().click();
    await page.waitForURL('**/library', { timeout: 30000 });
    await logoutViaUi();
    await loginViaUi(accB.email);
    await page.waitForTimeout(700);

    // 3. Cuenta B: biblioteca vacía, aviso privado sin detalles, sin Continuar leyendo de A y acceso directo bloqueado.
    await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
    assert.equal(await page.locator(`a[href="/library/${bookAId}"]`).count(), 0, 'Cuenta B no ve libro de A en Dashboard');
    assert.equal(await page.locator(`a[href="/library/${legacyId}"]`).count(), 0, 'Cuenta B no ve libro antiguo en Dashboard');

    await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
    assert.equal(await page.getByText('Apuntes Cuenta A').count(), 0, 'Cuenta B no ve libro de A en Biblioteca');
    assert.equal(await page.getByText('Libro Antiguo Sin Propietario').count(), 0, 'Cuenta B no ve libro antiguo en Biblioteca');
    await page.locator('[data-legacy-library-notice]').waitFor({ timeout: 15000 });

    // Acceso directo por URL al libro ajeno de Cuenta A.
    await page.goto(`${WEB}/library/${bookAId}`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Este PDF no está guardado en este dispositivo.').waitFor({ timeout: 30000 });
    assert.equal(await page.locator('.pdf-reader canvas').count(), 0, 'Cuenta B no renderiza PDF de A');
    assert.equal(await page.locator('.pdf-highlight').count(), 0, 'Cuenta B no ve subrayados de A');

    // Acceso directo por URL al libro antiguo sin propietario.
    await page.goto(`${WEB}/library/${legacyId}`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Este PDF no está guardado en este dispositivo.').waitFor({ timeout: 30000 });

    // Cuenta B importa y lee su propio PDF.
    const bookBId = await importPdf('Manual Cuenta B', 5);
    await openReader(bookBId);
    const pageFieldB = page.getByRole('spinbutton', { name: 'Ir a la página' });
    await pageFieldB.fill('2');
    await pageFieldB.press('Enter');
    await page.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '2');
    await page.waitForTimeout(800);

    const v2B = await readV2KeysForAccount(page, accB.user.id);
    assert.equal(v2B.bookKeys.length, 1, 'Cuenta B solo tiene su propio libro en IndexedDB v2');
    assert.ok(v2B.bookKeys[0].endsWith(`::${bookBId}`), 'La clave de Cuenta B pertenece a bookBId');

    // 4. Cierre de sesión real de B y regreso a Cuenta A: conserva su libro, página 3, nota pendiente y subrayado; no ve el de B.
    await page.goto(WEB + '/', { waitUntil: 'domcontentloaded' });
    await logoutViaUi();
    await loginViaUi(accA.email);

    await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
    await page.getByText('Apuntes Cuenta A').first().waitFor({ timeout: 15000 });
    assert.equal(await page.getByText('Manual Cuenta B').count(), 0, 'Cuenta A no ve libro de B');

    assert.equal(await page.getByText('Borrador Temporal A').count(), 0, 'El PDF retirado sigue oculto tras iniciar sesión');
    const beforePurge = await readV2KeysForAccount(page, accA.user.id);
    assert.ok(beforePurge.bookKeys.some(key => key.endsWith('::' + tempAId)), 'Se puede recuperar mientras esté en papelera');
    await page.getByRole('button', { name: 'Mis materiales y favoritos' }).click();
    const panel = page.getByRole('dialog', { name: 'Mi espacio' });
    await panel.getByRole('button', { name: 'Papelera' }).click();
    const trashed = panel.getByLabel('Seleccionar Borrador Temporal A', { exact: true });
    await trashed.check();
    page.once('dialog', dialog => dialog.accept());
    await panel.getByRole('button', { name: 'Eliminar definitivamente' }).click();
    await trashed.waitFor({ state: 'detached' });
    await panel.getByRole('status').filter({ hasText: /1 elemento procesado/ }).waitFor();
    await panel.getByRole('button', { name: 'Papelera', disabled: false }).waitFor();
    await panel.getByRole('button', { name: 'Cerrar panel' }).click();
    await panel.waitFor({ state: 'hidden' });

    await openReader(bookAId);
    await page.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '3', null, { timeout: 30000 });
    await page.locator('[data-reader-tool="notes"]').click();
    assert.equal(
      await page.getByLabel('Notas del libro').inputValue(),
      pendingNote,
      'Cuenta A conserva la nota pendiente escrita justo antes de cerrar sesión',
    );
    const v2A = await readV2KeysForAccount(page, accA.user.id);
    assert.equal(v2A.bookKeys.length, 1, 'Cuenta A conserva exactamente su libro (el eliminado sigue borrado)');
    assert.ok(Array.isArray(v2A.highlights[bookAId]) && v2A.highlights[bookAId].length >= 1, 'Cuenta A conserva sus subrayados');
    assert.ok(!v2A.fileKeys.some(key => key.endsWith('::' + tempAId)), 'La purga también retira el archivo');
    assert.equal(v2A.highlights[tempAId], undefined, 'Los subrayados del libro eliminado no quedan huérfanos');

    // 5. Conservación íntegra de registros antiguos sin propietario.
    const legacyAfter = await readLegacyRecords(page, legacyId);
    assert.equal(legacyAfter.book?.title, 'Libro Antiguo Sin Propietario', 'Metadatos antiguos preservados íntegros');
    assert.equal(legacyAfter.hasBlob, true, 'Blob PDF antiguo preservado íntegro');
    assert.equal(legacyAfter.blobSize, legacyPdf.length, 'Tamaño de PDF antiguo preservado íntegro');
    assert.deepEqual(legacyAfter.highlights, legacyHighlights, 'Subrayados antiguos preservados íntegros');

    // 6. Error de IndexedDB en getBook/getBookFile: debe renderizar estado de error y no quedar bloqueado en carga.
    const errorPage = await context.newPage();
    const errorPageErrors = [];
    errorPage.on('pageerror', (err) => errorPageErrors.push(err.message));
    await errorPage.addInitScript(() => {
      const originalGet = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (...args) {
        if (this.name === 'library_books') {
          throw new DOMException('Fallo sintético de IndexedDB', 'UnknownError');
        }
        return originalGet.apply(this, args);
      };
    });
    await errorPage.goto(`${WEB}/library/${bookAId}`, { waitUntil: 'domcontentloaded' });
    await errorPage.getByText('No se pudo abrir el PDF').waitFor({ timeout: 30000 });
    await errorPage.getByText('Fallo sintético de IndexedDB').waitFor({ timeout: 10000 });
    assert.equal(await errorPage.getByText('Abriendo tu PDF local…').count(), 0, 'No queda bloqueado en isAccountPending');
    assert.deepEqual(errorPageErrors, [], 'Sin errores no controlados al fallar getBook');
    await errorPage.close();

    // 7. AnimatePresence no retiene contenido privado (diálogo de borrado) durante cierre de sesión real.
    const animContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'no-preference',
      serviceWorkers: 'block',
      // Se prueba la salida con un diálogo abierto. El alta y los tres accesos
      // anteriores ya usan la interfaz. No reinyectar la sesión al salir.
      storageState: { cookies: [], origins: [{ origin: new URL(WEB).origin, localStorage: [
        { name: 'autopilot_token', value: accA.token },
        { name: 'autopilot_user', value: JSON.stringify(accA.user) },
        { name: 'hasCompletedOnboarding_v1', value: 'true' },
      ] }] },
    });
    const animPage = await animContext.newPage();
    try {
      await animPage.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
      await animPage.locator('[data-library-view]').waitFor({ timeout: 30000 });
      await animPage.locator('input[type=file]').setInputFiles({
        name: 'Secreto Animacion A.pdf',
        mimeType: 'application/pdf',
        buffer: buildPdf('Secreto Animacion A', 2),
      });
      await animPage.getByText('Secreto Animacion A').first().waitFor({ timeout: 45000 });
      // Abrir diálogo de borrado (dentro de AnimatePresence) y disparar cierre de sesión real sin cerrarlo antes.
      await animPage.getByRole('button', { name: /Eliminar Secreto Animacion A/i }).click();
      await animPage.getByRole('dialog').waitFor({ timeout: 5000 });
      await require('./e2e-logout.cjs').logoutViaSidebarMenu(animPage, { evaluateClick: true });
      // Verificar de inmediato (sin esperar animación de salida) que el diálogo y el título privado desaparecen del DOM.
      await animPage.waitForFunction(
        () => document.querySelector('[role="dialog"]') === null && !document.body.innerText.includes('Secreto Animacion A'),
        null,
        { timeout: 5000 },
      );
      await animPage.waitForURL('**/login', { timeout: 30000 });
    } finally {
      await animContext.close();
    }

    assert.deepEqual(errors, [], 'Sin errores de página durante aislamiento de biblioteca');
  } finally {
    await context.close();
  }
}

module.exports = { verifyLibraryIsolation };
