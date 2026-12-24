const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

function buildPdfFixture(label = 'Atlantium Biblioteca', pages = 3) {
  const objects = [];
  // 1: Catalog
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  // 2: Pages
  const kids = [];
  for (let i = 0; i < pages; i += 1) {
    kids.push(`${3 + i * 2} 0 R`);
  }
  objects.push(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`);
  // Pages + Content streams
  for (let i = 0; i < pages; i += 1) {
    const pageObjId = 3 + i * 2;
    const contentObjId = pageObjId + 1;
    const text = `BT /F1 18 Tf 54 720 Td (${label} - Pagina ${i + 1}) Tj ET`;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${3 + pages * 2} 0 R >> >> /Contents ${contentObjId} 0 R >>`,
    );
    objects.push(`<< /Length ${Buffer.byteLength(text, 'latin1')} >>\nstream\n${text}\nendstream`);
  }
  // Font
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  let value = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(Buffer.byteLength(value, 'latin1'));
    value += `${index + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(value, 'latin1');
  value += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    value += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  value += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(value, 'latin1');
}

async function readIndexedDbBooks(page) {
  return page.evaluate(async () => {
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
        const items = [];
        const cursorReq = store.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return resolve(items);
          items.push({ key: cursor.key, value: cursor.value });
          cursor.continue();
        };
        cursorReq.onerror = () => reject(cursorReq.error);
      });
    const books = await readStore('library_books');
    const files = await readStore('library_files');
    db.close();
    const stripPrefix = (key) => {
      const text = String(key);
      const sep = text.indexOf('::');
      return sep >= 0 ? text.slice(sep + 2) : text;
    };
    return {
      books: books.map((entry) => entry.value),
      fileKeys: files.map((entry) => stripPrefix(entry.key)),
      fileSizes: Object.fromEntries(
        files.map((entry) => [
          stripPrefix(entry.key),
          entry.value instanceof Blob ? entry.value.size : 0,
        ]),
      ),
    };
  });
}

async function seedExistingBookInIndexedDb(page, book, pdfBytesArray) {
  await page.evaluate(
    async ({ bookData, bytes }) => {
      const user = JSON.parse(localStorage.getItem('autopilot_user') || 'null');
      const ownerId = String(user?.id || '');
      const scopedKey = `${encodeURIComponent(ownerId)}::${bookData.id}`;
      const openDb = (version) =>
        new Promise((resolve, reject) => {
          const req =
            typeof version === 'number'
              ? indexedDB.open('academic-autopilot-library-v2', version)
              : indexedDB.open('academic-autopilot-library-v2');
          req.onupgradeneeded = () => {
            const d = req.result;
            if (!d.objectStoreNames.contains('library_books')) d.createObjectStore('library_books');
            if (!d.objectStoreNames.contains('library_files')) d.createObjectStore('library_files');
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });

      let db = await openDb();
      if (
        !db.objectStoreNames.contains('library_books') ||
        !db.objectStoreNames.contains('library_files')
      ) {
        const nextVersion = db.version + 1;
        db.close();
        db = await openDb(nextVersion);
      }

      await new Promise((resolve, reject) => {
        const tx = db.transaction(['library_books', 'library_files'], 'readwrite');
        tx.objectStore('library_books').put({ ...bookData, accountId: ownerId }, scopedKey);
        tx.objectStore('library_files').put(
          new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
          scopedKey,
        );
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { bookData: book, bytes: pdfBytesArray },
  );
}

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  assert.ok(overflow <= 2, `${label}: horizontal overflow ${overflow}px`);
}

async function waitForArticleCount(page, expected, label) {
  await page.waitForFunction(
    (count) => document.querySelectorAll('[data-library-books] article').length === count,
    expected,
    { timeout: 5000 },
  );
  assert.equal(await page.locator('[data-library-books] article').count(), expected, label);
}

async function verifyLibrary(browser, { WEB, request, output } = {}) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `library-e2e-${Date.now()}@example.com`,
    password: 'LibraryTest123',
    full_name: 'Estudiante Biblioteca',
  });
  const user = await request('/auth/me', token);

  const { access_token: token2 } = await request('/auth/register', null, 'POST', {
    email: `library-e2e-2-${Date.now()}@example.com`,
    password: 'LibraryTest123',
    full_name: 'Segundo Estudiante',
  });
  const user2 = await request('/auth/me', token2);

  const savedOldLayout = JSON.stringify({ books: { x: 0, y: 0, w: 12, h: 8 } });
  const shotDir = output ? path.join(output, 'library-2-5') : null;
  if (shotDir) await fs.mkdir(shotDir, { recursive: true });

  const preExistingBookId = 'preexisting-book-offline-001';
  const preExistingPdf = buildPdfFixture('Apuntes previos', 10);
  const preExistingBook = {
    id: preExistingBookId,
    title: 'Manual previo de Redes',
    author: 'Autor Previo',
    fileName: 'manual-redes.pdf',
    pages: 10,
    size: preExistingPdf.length,
    cover: '',
    addedAt: 1700000000000,
    updatedAt: 1700000050000,
    lastPage: 4,
    zoom: 125,
    notes: 'Nota previa importante de redes',
    bookmarks: [2, 4],
    category: 'libros-smr',
  };

  // 1. Main desktop flow (1920x1080): multi-PDF import, pre-existing book preservation,
  // category change without altering updatedAt, filters, delete dialog focus/trap/confirm,
  // grid/list + recents collapse persistence, densities, offline continuity, and screenshots.
  {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      serviceWorkers: 'block',
      reducedMotion: 'no-preference',
    });
    try {
      await context.addInitScript(({ token, user, savedOldLayout }) => {
        if (!localStorage.getItem('autopilot_token')) {
          localStorage.setItem('autopilot_token', token);
        }
        if (!localStorage.getItem('autopilot_user')) {
          localStorage.setItem('autopilot_user', JSON.stringify(user));
        }
        localStorage.setItem('hasCompletedOnboarding_v1', 'true');
        if (!localStorage.getItem('layout_library')) {
          localStorage.setItem('layout_library', savedOldLayout);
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

      // Navigate first so origin is active, seed a pre-existing book in IndexedDB, then reload.
      await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
      await seedExistingBookInIndexedDb(page, preExistingBook, Array.from(preExistingPdf));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });

      // Pre-existing book must appear immediately with real progress (4/10 -> 40%) and layout_library preserved.
      await page.getByText('Manual previo de Redes').first().waitFor({ timeout: 15000 });
      assert.equal(
        await page.evaluate(() => localStorage.getItem('layout_library')),
        savedOldLayout,
        'layout_library persistent key must be preserved',
      );

      // Multi-PDF import (2 files at once into default category "Apuntes").
      const pdfA = buildPdfFixture('Matematicas Tema 1', 4);
      const pdfB = buildPdfFixture('Historia Contemporanea', 5);
      await page.locator('input[type=file]').setInputFiles([
        { name: 'matematicas-tema-1.pdf', mimeType: 'application/pdf', buffer: pdfA },
        { name: 'historia-contemporanea.pdf', mimeType: 'application/pdf', buffer: pdfB },
      ]);
      await page.getByText('matematicas tema 1', { exact: false }).first().waitFor({ timeout: 30000 });
      await page.getByText('historia contemporanea', { exact: false }).first().waitFor({ timeout: 30000 });

      // Verify all 3 books exist in IndexedDB with their files and covers.
      const afterImport = await readIndexedDbBooks(page);
      assert.equal(afterImport.books.length, 3, 'Expected 3 books in library_books');
      assert.equal(afterImport.fileKeys.length, 3, 'Expected 3 files in library_files');
      const mathBookBeforeMove = afterImport.books.find((b) => /matematicas/i.test(b.title));
      assert.ok(mathBookBeforeMove, 'Imported math book not found');
      assert.ok(mathBookBeforeMove.cover.startsWith('data:image/'), 'Generated cover expected');
      const originalUpdatedAt = mathBookBeforeMove.updatedAt;

      // Capture 1920x1080 Light (Detailed) and Dark (Detailed) + Essential check.
      await assertNoHorizontalOverflow(page, '1920 light detailed');
      if (shotDir) {
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotDir, 'library-1920-light.png') });
      }

      // Switch to Dark theme for 1920x1080 Dark screenshot.
      await page.evaluate(() => {
        localStorage.setItem('academic-autopilot-theme-v18', 'dark');
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
      await page.getByText('Manual previo de Redes').first().waitFor({ timeout: 15000 });
      await assertNoHorizontalOverflow(page, '1920 dark detailed');
      if (shotDir) {
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotDir, 'library-1920-dark.png') });
      }

      // Switch to Essential density and confirm actions (Mover & Eliminar) are still present.
      await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('academic-autopilot-preferences') || '{}');
        localStorage.setItem(
          'academic-autopilot-preferences',
          JSON.stringify({ ...raw, density: 'essential' }),
        );
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view][data-density="essential"]').waitFor({ timeout: 30000 });
      assert.ok(
        await page.getByRole('button', { name: /Mover Manual previo de Redes/i }).isVisible(),
        'Move action must stay available in Essential density',
      );
      assert.ok(
        await page.getByRole('button', { name: /Eliminar Manual previo de Redes/i }).isVisible(),
        'Delete action must stay available in Essential density',
      );
      await assertNoHorizontalOverflow(page, '1920 dark essential');

      // Restore Detailed density + Light theme for interaction checks.
      await page.evaluate(() => {
        const raw = JSON.parse(localStorage.getItem('academic-autopilot-preferences') || '{}');
        localStorage.setItem(
          'academic-autopilot-preferences',
          JSON.stringify({ ...raw, density: 'detailed' }),
        );
        localStorage.setItem('academic-autopilot-theme-v18', 'light');
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view][data-density="detailed"]').waitFor({ timeout: 30000 });

      // Category change via menu + keyboard Escape check, verifying updatedAt is NOT changed.
      const moveBtn = page.getByRole('button', { name: /Mover matematicas tema 1/i });
      await moveBtn.click();
      const menu = page.getByRole('menu');
      await menu.waitFor({ timeout: 5000 });
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached', timeout: 5000 });
      await moveBtn.click();
      await menu.waitFor({ timeout: 5000 });
      await menu.getByRole('menuitemradio', { name: 'Lectura' }).click();
      await menu.waitFor({ state: 'detached', timeout: 5000 });

      const afterMove = await readIndexedDbBooks(page);
      const mathBookAfterMove = afterMove.books.find((b) => b.id === mathBookBeforeMove.id);
      assert.equal(mathBookAfterMove.category, 'lectura', 'Category should update to lectura');
      assert.equal(
        mathBookAfterMove.updatedAt,
        originalUpdatedAt,
        'updateBookCategory must NOT modify updatedAt',
      );

      // Category tabs keyboard navigation + real counts.
      const lecturaTab = page.getByRole('tab', { name: /Lectura/i });
      await lecturaTab.click();
      assert.equal(await lecturaTab.getAttribute('aria-selected'), 'true');
      await waitForArticleCount(page, 1, 'Lectura tab should show 1 book');
      await page.keyboard.press('Home');
      const allTab = page.getByRole('tab', { name: /^Todos\s+\d+$/i });
      assert.equal(await allTab.getAttribute('aria-selected'), 'true');
      await waitForArticleCount(page, 3, 'Todos tab should show 3 books');

      // Reading filters: En curso (1 book: Manual previo) vs Sin empezar (2 books).
      await page.getByRole('tab', { name: 'En curso', exact: true }).click();
      await waitForArticleCount(page, 1, 'En curso filter should show 1 book');
      await page.getByRole('tab', { name: 'Sin empezar', exact: true }).click();
      await waitForArticleCount(page, 2, 'Sin empezar filter should show 2 books');
      await page.getByRole('tab', { name: 'Todos', exact: true }).click();
      await waitForArticleCount(page, 3, 'Todos filter should show 3 books');

      // Grid / List toggle persistence per user + Recents collapse persistence per user.
      await page.getByRole('button', { name: 'Lista', exact: true }).click();
      assert.equal(await page.locator('[data-library-books]').getAttribute('data-view-mode'), 'list');
      await page.getByRole('button', { name: 'Ocultar lecturas recientes' }).click();
      await page.locator('[data-library-recents]').waitFor({ state: 'detached', timeout: 5000 });
      await page.getByRole('button', { name: 'Mostrar lecturas recientes' }).waitFor({ timeout: 5000 });

      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
      assert.equal(
        await page.locator('[data-library-books]').getAttribute('data-view-mode'),
        'list',
        'List view mode must persist across reload',
      );
      assert.equal(
        await page.locator('[data-library-recents]').count(),
        0,
        'Collapsed recents state must persist across reload',
      );

      // Expand recents again & verify pre-existing book progress is visible in recents.
      await page.getByRole('button', { name: 'Mostrar lecturas recientes' }).click();
      await page.locator('[data-library-recents]').waitFor({ timeout: 5000 });
      await page.locator('[data-library-recents]').getByText('Pág. 4 de 10').waitFor({ timeout: 5000 });

      // Delete confirmation dialog: focus management, Escape cancel, then confirmed deletion.
      const deleteBtn = page.getByRole('button', { name: /Eliminar historia contemporanea/i });
      await deleteBtn.click();
      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ timeout: 5000 });
      const activeInDialog = await page.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        return Boolean(d && d.contains(document.activeElement));
      });
      assert.ok(activeInDialog, 'Focus must move inside delete dialog on open');
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached', timeout: 5000 });

      await deleteBtn.click();
      await dialog.waitFor({ timeout: 5000 });
      await dialog.getByRole('button', { name: 'Eliminar PDF' }).click();
      await dialog.waitFor({ state: 'detached', timeout: 5000 });
      await waitForArticleCount(page, 2, 'Should have 2 books after confirmed deletion');

      // Open book in PDF reader from Library link.
      const openLink = page
        .locator(`[data-library-books] a[href="/library/${preExistingBookId}"]`)
        .first();
      await Promise.all([
        page.waitForURL((url) => url.pathname === `/library/${preExistingBookId}`),
        openLink.click(),
      ]);
      await page.locator('.pdf-reader canvas').first().waitFor({ timeout: 30000 });

      // Return to /library and test offline availability once app is loaded.
      await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
      await context.setOffline(true);
      await page.getByRole('button', { name: 'Cuadrícula', exact: true }).click();
      assert.equal(await page.locator('[data-library-books]').getAttribute('data-view-mode'), 'grid');
      const offlineDb = await readIndexedDbBooks(page);
      const preserved = offlineDb.books.find((b) => b.id === preExistingBookId);
      assert.ok(preserved, 'Pre-existing book must stay available offline');
      assert.equal(preserved.lastPage, 4);
      assert.equal(preserved.zoom, 125);
      assert.equal(preserved.notes, 'Nota previa importante de redes');
      assert.deepEqual(preserved.bookmarks, [2, 4]);
      assert.equal(preserved.category, 'libros-smr');
      assert.ok(offlineDb.fileSizes[preExistingBookId] > 0, 'Pre-existing PDF blob must be intact');
      await context.setOffline(false);

      // Verify per-user isolation: switch to user2 -> must NOT see user1's books,
      // and should read its own view-mode preference once it has a book.
      await page.evaluate(
        ({ token2, user2 }) => {
          localStorage.setItem('autopilot_token', token2);
          localStorage.setItem('autopilot_user', JSON.stringify(user2));
          localStorage.setItem(`atlantium:library:view-mode:${user2.id}`, 'list');
        },
        { token2, user2 },
      );
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
      assert.equal(
        await page.getByText('Manual previo de Redes').count(),
        0,
        'User 2 must NOT see User 1 books (AUD-04)',
      );
      await seedExistingBookInIndexedDb(
        page,
        { ...preExistingBook, id: 'user2-book', title: 'Libro propio User 2' },
        Array.from(preExistingPdf),
      );
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
      assert.equal(
        await page.locator('[data-library-books]').getAttribute('data-view-mode'),
        'list',
        'User 2 should read its own view-mode preference',
      );
      assert.equal(
        await page.evaluate((uid) => localStorage.getItem(`atlantium:library:view-mode:${uid}`), user.id),
        'grid',
        'User 1 preference must stay isolated',
      );

      assert.deepEqual(errors, [], 'Unexpected page errors in 1920 library flow');
    } finally {
      await context.close();
    }
  }

  // 2. 2560x1440 (2K) Light & Dark screenshots + proportional card width verification
  //    + 390x844 mobile Light & Dark screenshots + no overflow + collapsible recents.
  for (const vp of [
    { width: 2560, height: 1440, tag: '2560' },
    { width: 390, height: 844, tag: '390' },
  ]) {
    const context = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      serviceWorkers: 'block',
      reducedMotion: vp.tag === '2560' ? 'no-preference' : 'reduce',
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

      await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
      await seedExistingBookInIndexedDb(page, preExistingBook, Array.from(preExistingPdf));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });

      const extra1 = buildPdfFixture('Biologia Celular', 6);
      const extra2 = buildPdfFixture('Fisica Cuantica', 8);
      await page.locator('input[type=file]').setInputFiles([
        { name: 'biologia-celular.pdf', mimeType: 'application/pdf', buffer: extra1 },
        { name: 'fisica-cuantica.pdf', mimeType: 'application/pdf', buffer: extra2 },
      ]);
      await page.getByText('biologia celular', { exact: false }).first().waitFor({ timeout: 30000 });
      await page.getByText('fisica cuantica', { exact: false }).first().waitFor({ timeout: 30000 });

      if (vp.tag === '2560') {
        const cardBox = await page.locator('[data-library-books] article').first().boundingBox();
        assert.ok(cardBox && cardBox.width <= 420, `2K card should stay proportional, got ${cardBox?.width}px`);
      }

      await assertNoHorizontalOverflow(page, `${vp.tag} light`);
      if (shotDir) {
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotDir, `library-${vp.tag}-light.png`) });
      }

      await page.evaluate(() => {
        localStorage.setItem('academic-autopilot-theme-v18', 'dark');
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
      await page.getByText('Manual previo de Redes').first().waitFor({ timeout: 15000 });
      await assertNoHorizontalOverflow(page, `${vp.tag} dark`);
      if (shotDir) {
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shotDir, `library-${vp.tag}-dark.png`) });
      }

      assert.deepEqual(errors, [], `Unexpected page errors in ${vp.tag} library flow`);
    } finally {
      await context.close();
    }
  }
}

module.exports = { verifyLibrary };
