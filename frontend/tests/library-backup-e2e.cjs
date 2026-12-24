const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');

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

async function readV2StateForAccount(page, userId) {
  return page.evaluate(async (uid) => {
    const prefix = `${encodeURIComponent(String(uid))}::`;
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('academic-autopilot-library-v2');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const readStore = (storeName) =>
      new Promise((resolve, reject) => {
        if (!db.objectStoreNames.contains(storeName)) return resolve([]);
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const keysReq = store.getAllKeys();
        keysReq.onsuccess = () => {
          const matchingKeys = keysReq.result.filter((k) => String(k).startsWith(prefix));
          if (matchingKeys.length === 0) return resolve([]);
          const entries = [];
          let remaining = matchingKeys.length;
          for (const key of matchingKeys) {
            const getReq = store.get(key);
            getReq.onsuccess = () => {
              entries.push({ key: String(key), value: getReq.result });
              remaining -= 1;
              if (remaining === 0) resolve(entries);
            };
            getReq.onerror = () => reject(getReq.error);
          }
        };
        keysReq.onerror = () => reject(keysReq.error);
      });
    const books = await readStore('library_books');
    const files = await readStore('library_files');
    db.close();
    const hlRaw = localStorage.getItem(
      `autopilot_reader_highlights_v2:${encodeURIComponent(String(uid))}`,
    );
    return {
      books: books.map((entry) => entry.value),
      fileCount: files.length,
      fileSizes: files.map((entry) => (entry.value instanceof Blob ? entry.value.size : 0)),
      highlights: hlRaw ? JSON.parse(hlRaw) : {},
    };
  }, userId);
}

async function verifyLibraryBackup(browser, { WEB, request }) {
  const password = 'SyntheticLibraryBackup2026!';
  const ts = Date.now();
  async function createAccount(tag) {
    const email = `lib-bkp-${tag}-${ts}@example.com`;
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email,
      password,
      full_name: `Estudiante Backup ${tag}`,
    });
    const user = await request('/auth/me', token);
    return { email, token, user };
  }

  const accA = await createAccount('A');
  const accB = await createAccount('B');
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'atlantium-lib-backup-'));

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    acceptDownloads: true,
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  async function loginViaUi(email) {
    await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
    await page.locator('input[type=email]').fill(email);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.waitForURL(`${WEB}/`, { timeout: 30000 });
    await page.evaluate(() => localStorage.setItem('hasCompletedOnboarding_v1', 'true'));
  }

  async function logoutViaUi() {
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).first().click();
    await page.waitForURL('**/login', { timeout: 30000 });
  }

  async function importPdf(name, pages) {
    await page.goto(`${WEB}/library`, { waitUntil: 'domcontentloaded' });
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

  const legacyId = 'legacy-book-atl017';
  const legacyPdf = buildPdf('Libro Antiguo V1 Intocable', 2);
  const legacyBook = {
    id: legacyId,
    title: 'Libro Antiguo V1 Intocable',
    author: 'Autor V1',
    fileName: 'legacy-v1.pdf',
    pages: 2,
    size: legacyPdf.length,
    cover: '',
    addedAt: 1700000000000,
    updatedAt: 1700000000000,
    lastOpenedAt: 1700000005000,
    lastPage: 1,
    zoom: 100,
    notes: 'Nota legacy v1',
    bookmarks: [1],
  };
  const legacyHighlights = {
    [legacyId]: [
      { id: 'legacy-hl-atl017', page: 1, rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.03 }], createdAt: 1 },
    ],
  };

  try {
    // 0. Sembrar datos legados v1 para comprobar que ni exportar ni importar los toca.
    await page.goto(`${WEB}/login`, { waitUntil: 'domcontentloaded' });
    await seedLegacyRecords(page, legacyBook, Array.from(legacyPdf), legacyHighlights);

    // 1. Cuenta A importa un PDF sintético, añade notas, marcapáginas y subrayado.
    await loginViaUi(accA.email);
    const bookAId = await importPdf('Manual Backup Cuenta A', 4);
    await openReader(bookAId);

    const pageField = page.getByRole('spinbutton', { name: 'Ir a la página' });
    await pageField.fill('3');
    await pageField.press('Enter');
    await page.waitForFunction(
      () => document.querySelector('input[aria-label="Ir a la página"]')?.value === '3',
    );

    await page.locator('[data-reader-tool="bookmark"]').click();
    await page.locator('[data-reader-tool="notes"]').click();
    const noteTextA = 'Nota privada de Cuenta A para respaldo ZIP';
    await page.getByLabel('Notas del libro').fill(noteTextA);

    await page.locator('[data-reader-tool="highlight"]').click();
    const targetPage = page.locator('.pdf-reader-pages [data-page="3"] canvas');
    await targetPage.scrollIntoViewIfNeeded();
    const box = await targetPage.boundingBox();
    assert.ok(box, 'Caja de página 3 visible para subrayar');
    await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.26, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(900);

    // Confirmar que los datos de Cuenta A están persistidos en v2 antes de exportar.
    const stateABefore = await readV2StateForAccount(page, accA.user.id);
    assert.equal(stateABefore.books.length, 1, 'Cuenta A tiene 1 libro en v2');
    assert.equal(stateABefore.books[0].notes, noteTextA, 'Nota guardada en Cuenta A');
    assert.ok(stateABefore.books[0].bookmarks.includes(3), 'Marcapáginas en pág. 3 guardado');
    assert.ok(
      Array.isArray(stateABefore.highlights[bookAId]) && stateABefore.highlights[bookAId].length >= 1,
      'Subrayado guardado en Cuenta A',
    );
    const expectedHighlightCount = stateABefore.highlights[bookAId].length;

    // 2. Cuenta A exporta su .zip desde Ajustes → Almacenamiento local.
    await page.goto(`${WEB}/settings?tab=account`, { waitUntil: 'networkidle' });
    const backupPanel = page.locator('[data-library-backup-panel]');
    await backupPanel.waitFor({ timeout: 20000 });

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 30000 }),
      backupPanel.getByRole('button', { name: 'Exportar biblioteca (.zip)', exact: true }).click(),
    ]);
    assert.match(
      download.suggestedFilename(),
      /^biblioteca-local-\d{4}-\d{2}-\d{2}\.zip$/,
      'El archivo exportado sigue el formato biblioteca-local-YYYY-MM-DD.zip',
    );

    const exportedZipPath = path.join(tmpDir, download.suggestedFilename());
    await download.saveAs(exportedZipPath);

    const feedbackAExport = backupPanel.locator('[data-library-backup-feedback]');
    await feedbackAExport.waitFor({ timeout: 15000 });
    assert.equal(await feedbackAExport.getAttribute('role'), 'status');
    assert.match(await feedbackAExport.innerText(), /Copia exportada \(1 libro/i);

    // Verificar estructura interna del .zip exportado (solo datos v2 de Cuenta A, sin v1).
    const zipBuffer = await fs.readFile(exportedZipPath);
    const parsedZip = await JSZip.loadAsync(zipBuffer);
    const manifestEntry = parsedZip.file('manifest.json');
    assert.ok(manifestEntry, 'El .zip contiene manifest.json');
    const manifest = JSON.parse(await manifestEntry.async('string'));
    assert.equal(manifest.format, 'atlantium-library-backup');
    assert.equal(manifest.version, 1);
    assert.equal(manifest.books.length, 1, 'Solo exporta libros v2 de Cuenta A');
    assert.equal(manifest.books[0].book.id, bookAId);
    assert.equal(manifest.books[0].book.notes, noteTextA);
    assert.equal(manifest.books[0].pdfPath, `pdfs/${bookAId}.pdf`);
    assert.equal(manifest.books[0].highlights.length, expectedHighlightCount);
    assert.equal(
      manifest.books.some((item) => item.book.id === legacyId),
      false,
      'Nunca incluye libros legados v1',
    );
    const pdfEntry = parsedZip.file(manifest.books[0].pdfPath);
    assert.ok(pdfEntry, 'El .zip contiene el binario PDF');
    const pdfBytesInZip = await pdfEntry.async('nodebuffer');
    assert.ok(pdfBytesInZip.subarray(0, 5).toString('latin1') === '%PDF-', 'Binario PDF íntegro');

    // 3. Reimportar el mismo .zip en Cuenta A → idempotente (no duplica ni pisa datos).
    await backupPanel.locator('[data-library-backup-input]').setInputFiles(exportedZipPath);
    await page.waitForFunction(
      () => /ya estaba/i.test(document.querySelector('[data-library-backup-feedback]')?.textContent || ''),
      undefined,
      { timeout: 15000 },
    );
    const stateAAfterReimport = await readV2StateForAccount(page, accA.user.id);
    assert.equal(stateAAfterReimport.books.length, 1, 'No se duplicó el libro en Cuenta A');
    assert.equal(stateAAfterReimport.fileCount, 1, 'No se duplicó el binario en Cuenta A');
    assert.equal(stateAAfterReimport.books[0].notes, noteTextA, 'Notas de Cuenta A intactas');
    assert.equal(
      stateAAfterReimport.highlights[bookAId].length,
      expectedHighlightCount,
      'Subrayados de Cuenta A intactos',
    );

    // 4. Subir un archivo corrupto (no .zip) muestra error claro en español sin alterar libros existentes.
    const corruptPath = path.join(tmpDir, 'archivo-corrupto.zip');
    await fs.writeFile(corruptPath, 'esto-no-es-un-zip-valido', 'utf8');
    await backupPanel.locator('[data-library-backup-input]').setInputFiles(corruptPath);
    await page.waitForFunction(
      () =>
        /no es un \.zip válido|dañado/i.test(
          document.querySelector('[data-library-backup-feedback]')?.textContent || '',
        ),
      undefined,
      { timeout: 15000 },
    );
    const stateAAfterCorrupt = await readV2StateForAccount(page, accA.user.id);
    assert.equal(stateAAfterCorrupt.books.length, 1, 'El libro de Cuenta A sigue intacto tras error');
    assert.equal(stateAAfterCorrupt.books[0].notes, noteTextA);

    // 5. Subir un .zip con path traversal en manifest.json se rechaza sin escribir nada.
    const traversalZip = new JSZip();
    traversalZip.file(
      'manifest.json',
      JSON.stringify({
        format: 'miibo-library-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        books: [
          {
            book: { ...manifest.books[0].book, id: 'evil-book-id' },
            pdfPath: '../evil.pdf',
            highlights: [],
          },
        ],
      }),
    );
    traversalZip.file('../evil.pdf', buildPdf('Evil', 1));
    const traversalPath = path.join(tmpDir, 'traversal.zip');
    await fs.writeFile(traversalPath, await traversalZip.generateAsync({ type: 'nodebuffer' }));
    await backupPanel.locator('[data-library-backup-input]').setInputFiles(traversalPath);
    await page.waitForFunction(
      () =>
        /no contiene libros válidos/i.test(
          document.querySelector('[data-library-backup-feedback]')?.textContent || '',
        ),
      undefined,
      { timeout: 15000 },
    );
    const stateAAfterTraversal = await readV2StateForAccount(page, accA.user.id);
    assert.equal(stateAAfterTraversal.books.length, 1, 'Path traversal rechazado sin escribir');

    // 6. Cuenta B (aislada, sin libros propios): comprobar estado vacío e importar .zip de Cuenta A.
    await logoutViaUi();
    await loginViaUi(accB.email);

    await page.goto(`${WEB}/settings?tab=account`, { waitUntil: 'networkidle' });
    const backupPanelB = page.locator('[data-library-backup-panel]');
    await backupPanelB.waitFor({ timeout: 20000 });

    // Exportar con biblioteca vacía debe avisar en español sin descargar.
    await backupPanelB.getByRole('button', { name: 'Exportar biblioteca (.zip)', exact: true }).click();
    await page.waitForFunction(
      () =>
        /No tienes libros locales/i.test(
          document.querySelector('[data-library-backup-feedback]')?.textContent || '',
        ),
      undefined,
      { timeout: 15000 },
    );

    // Importar .zip en Cuenta B.
    await backupPanelB.locator('[data-library-backup-input]').setInputFiles(exportedZipPath);
    await page.waitForFunction(
      () =>
        /Se restauró 1 libro/i.test(
          document.querySelector('[data-library-backup-feedback]')?.textContent || '',
        ),
      undefined,
      { timeout: 20000 },
    );

    const stateB = await readV2StateForAccount(page, accB.user.id);
    assert.equal(stateB.books.length, 1, 'Cuenta B tiene el libro restaurado en su partición v2');
    assert.equal(stateB.fileCount, 1, 'Cuenta B tiene el binario PDF restaurado');
    assert.equal(stateB.books[0].id, bookAId);
    assert.equal(stateB.books[0].notes, noteTextA);
    assert.ok(stateB.books[0].bookmarks.includes(3), 'Marcapáginas restaurado en Cuenta B');
    assert.equal(
      stateB.highlights[bookAId]?.length,
      expectedHighlightCount,
      'Subrayado restaurado en Cuenta B',
    );

    // Verificar en la UI de Biblioteca y en el lector de Cuenta B.
    await page.goto(`${WEB}/library`, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
    const restoredLink = page.locator(`a[href="/library/${bookAId}"]:visible`).first();
    await restoredLink.waitFor({ timeout: 20000 });

    await openReader(bookAId);
    const readerPageValue = await page.getByRole('spinbutton', { name: 'Ir a la página' }).inputValue();
    assert.equal(readerPageValue, '3', 'El lector de Cuenta B restaura la última página');

    await page.locator('[data-reader-tool="notes"]').click();
    const notesValueB = await page.getByLabel('Notas del libro').inputValue();
    assert.equal(notesValueB, noteTextA, 'El lector de Cuenta B muestra las notas restauradas');

    // Verificar que el marcapáginas de la página 3 está activo en el lector.
    const bookmarkBtn = page.locator('[data-reader-tool="bookmark"]');
    const bookmarkPressed = await bookmarkBtn.getAttribute('aria-pressed');
    assert.equal(bookmarkPressed, 'true', 'El marcapáginas de la página 3 está activo en Cuenta B');

    // Verificar que Cuenta A no fue contaminada y que los datos legados v1 siguen intactos.
    const stateAFinal = await readV2StateForAccount(page, accA.user.id);
    assert.equal(stateAFinal.books.length, 1, 'Cuenta A conserva su partición intacta');
    assert.equal(stateAFinal.books[0].notes, noteTextA);

    const legacyFinal = await readLegacyRecords(page, legacyId);
    assert.equal(legacyFinal.book?.id, legacyId, 'Libro legado v1 permanece intacto');
    assert.equal(legacyFinal.hasBlob, true, 'Blob legado v1 permanece intacto');
    assert.equal(legacyFinal.blobSize, legacyPdf.length);
    assert.equal(
      legacyFinal.highlights?.[legacyId]?.[0]?.id,
      'legacy-hl-atl017',
      'Subrayados legados v1 permanecen intactos',
    );

    assert.equal(pageErrors.length, 0, `Errores de página inesperados: ${pageErrors.join(' | ')}`);
  } finally {
    await context.close();
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

module.exports = { verifyLibraryBackup };
