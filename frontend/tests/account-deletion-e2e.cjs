const assert = require('node:assert/strict');

const PASSWORD_A = 'DeleteAccountPassA123!';
const PASSWORD_B = 'DeleteAccountPassB123!';

const accountPrefixes = [
  'autopilot:focus:prefs:v1:', 'autopilot:focus:timer:v1:', 'autopilot:gamification:',
  'atlantium:planner-view:', 'atlantium_studio_pending_op:', 'atlantium:review-last-notebook:',
];

function accountKeys(id) {
  return [
    ...accountPrefixes.map(prefix => prefix + id),
    `academic-office-draft:${id}:new`,
    `academic-office-draft:${id}:doc`,
    `academic-office-import:${id}:academic-office-draft:${id}:new`,
  ];
}

async function seedAccountLocalData(page, { accountA, accountB }) {
  return page.evaluate(
    async ({ aId, bId, keysA, keysB }) => {
      const putIdb = (dbName, stores, writes) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            for (const def of stores) {
              if (!db.objectStoreNames.contains(def.name)) {
                const store = db.createObjectStore(def.name, def.options);
                if (def.index) {
                  store.createIndex(def.index.name, def.index.keyPath);
                }
              }
            }
          };
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(
              stores.map((s) => s.name),
              'readwrite',
            );
            for (const w of writes) {
              const store = tx.objectStore(w.store);
              if (w.key !== undefined) {
                store.put(w.value, w.key);
              } else {
                store.put(w.value);
              }
            }
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error);
            };
          };
        });

      const keyA = `${encodeURIComponent(aId)}::`;
      const keyB = `${encodeURIComponent(bId)}::`;

      // 1. Biblioteca PDF v2 (A y B)
      await putIdb(
        'academic-autopilot-library-v2',
        [{ name: 'library_books' }, { name: 'library_files' }],
        [
          { store: 'library_books', key: `${keyA}book-a`, value: { id: 'book-a', title: 'Libro A', accountId: aId } },
          { store: 'library_files', key: `${keyA}book-a`, value: new Blob(['%PDF-A'], { type: 'application/pdf' }) },
          { store: 'library_books', key: `${keyB}book-b`, value: { id: 'book-b', title: 'Libro B', accountId: bId } },
          { store: 'library_files', key: `${keyB}book-b`, value: new Blob(['%PDF-B'], { type: 'application/pdf' }) },
        ],
      );

      // 2. Pizarras v2 (A y B)
      await putIdb(
        'academic-autopilot-canvas-v2',
        [{ name: 'infinite_canvas' }],
        [
          { store: 'infinite_canvas', key: `${keyA}autopilot:canvas:index`, value: [{ id: 'board-a', name: 'Pizarra A' }] },
          { store: 'infinite_canvas', key: `${keyA}autopilot:canvas:board:board-a`, value: { id: 'board-a', name: 'Pizarra A', accountId: aId } },
          { store: 'infinite_canvas', key: `${keyB}autopilot:canvas:index`, value: [{ id: 'board-b', name: 'Pizarra B' }] },
          { store: 'infinite_canvas', key: `${keyB}autopilot:canvas:board:board-b`, value: { id: 'board-b', name: 'Pizarra B', accountId: bId } },
        ],
      );

      // 3. Borradores de cuadernos AUD-01 (A y B)
      await putIdb(
        'academic-autopilot-notebook-drafts',
        [
          {
            name: 'pending',
            options: { keyPath: ['accountId', 'notebookId'] },
            index: { name: 'account', keyPath: 'accountId' },
          },
        ],
        [
          {
            store: 'pending',
            value: {
              accountId: aId,
              notebookId: 'nb-a',
              version: 'v1',
              baseUpdatedAt: '2026-12-10T00:00:00Z',
              title: 'Borrador A',
              color: '#0a84ff',
              content: 'Contenido A',
            },
          },
          {
            store: 'pending',
            value: {
              accountId: bId,
              notebookId: 'nb-b',
              version: 'v1',
              baseUpdatedAt: '2026-12-10T00:00:00Z',
              title: 'Borrador B',
              color: '#10b981',
              content: 'Contenido B',
            },
          },
        ],
      );

      // 4. Datos legados v1 en cuarentena (NO deben tocarse)
      await putIdb(
        'academic-autopilot',
        [{ name: 'library_books' }, { name: 'library_files' }, { name: 'infinite_canvas' }],
        [
          { store: 'library_books', key: 'legacy-book', value: { id: 'legacy-book', title: 'Libro Legado V1' } },
          { store: 'infinite_canvas', key: 'autopilot:canvas:index', value: [{ id: 'legacy-board', name: 'Pizarra Legada V1' }] },
        ],
      );

      for (const key of [...keysA, ...keysB]) window.localStorage.setItem(key, '{}');
      window.localStorage.setItem('academic-office-document-v1', 'legacy');

      // 5. localStorage: subrayados v2, horarios v2 y legados v1
      window.localStorage.setItem(
        `autopilot_reader_highlights_v2:${encodeURIComponent(aId)}`,
        JSON.stringify({ 'book-a': [{ id: 'h-a', page: 1, rects: [], createdAt: 1 }] }),
      );
      window.localStorage.setItem(
        `autopilot_reader_highlights_v2:${encodeURIComponent(bId)}`,
        JSON.stringify({ 'book-b': [{ id: 'h-b', page: 1, rects: [], createdAt: 2 }] }),
      );
      window.localStorage.setItem(
        `autopilot_timetable_cache_v2:${aId}`,
        JSON.stringify([{ id: 'tt-a', course_id: null, title: 'Clase A', day_of_week: 0, start_time: '09:00', end_time: '10:00', location: null }]),
      );
      window.localStorage.setItem(
        `autopilot_timetable_cache_v2:${bId}`,
        JSON.stringify([{ id: 'tt-b', course_id: null, title: 'Clase B', day_of_week: 1, start_time: '10:00', end_time: '11:00', location: null }]),
      );
      window.localStorage.setItem(
        'autopilot_reader_highlights_v1',
        JSON.stringify({ 'legacy-book': [{ id: 'h-v1', page: 1, rects: [], createdAt: 3 }] }),
      );
      window.localStorage.setItem(
        'customTimetable',
        JSON.stringify([{ id: 'tt-v1', title: 'Horario Legado V1', day_of_week: 2, start_time: '08:00', end_time: '09:00' }]),
      );
    },
    { aId: accountA.id, bId: accountB.id, keysA: accountKeys(accountA.id), keysB: accountKeys(accountB.id) },
  );
}

async function readStorageSnapshot(page, { accountA, accountB }) {
  return page.evaluate(
    async ({ aId, bId, keysA, keysB }) => {
      const readAllKeys = (dbName, storeName) =>
        new Promise((resolve) => {
          const req = indexedDB.open(dbName);
          req.onerror = () => resolve([]);
          req.onsuccess = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(storeName)) {
              db.close();
              resolve([]);
              return;
            }
            const tx = db.transaction(storeName, 'readonly');
            const getAllKeys = tx.objectStore(storeName).getAllKeys();
            getAllKeys.onsuccess = () => {
              const keys = getAllKeys.result.map((k) => (Array.isArray(k) ? k.join('::') : String(k)));
              db.close();
              resolve(keys);
            };
            getAllKeys.onerror = () => {
              db.close();
              resolve([]);
            };
          };
        });

      const keyA = `${encodeURIComponent(aId)}::`;
      const keyB = `${encodeURIComponent(bId)}::`;

      const libBooks = await readAllKeys('academic-autopilot-library-v2', 'library_books');
      const libFiles = await readAllKeys('academic-autopilot-library-v2', 'library_files');
      const canvasKeys = await readAllKeys('academic-autopilot-canvas-v2', 'infinite_canvas');
      const draftKeys = await readAllKeys('academic-autopilot-notebook-drafts', 'pending');
      const legacyLib = await readAllKeys('academic-autopilot', 'library_books');
      const legacyCanvas = await readAllKeys('academic-autopilot', 'infinite_canvas');

      return {
        token: window.localStorage.getItem('autopilot_token'),
        cachedUser: window.localStorage.getItem('autopilot_user'),
        aLibBooks: libBooks.filter((k) => k.startsWith(keyA)),
        aLibFiles: libFiles.filter((k) => k.startsWith(keyA)),
        bLibBooks: libBooks.filter((k) => k.startsWith(keyB)),
        bLibFiles: libFiles.filter((k) => k.startsWith(keyB)),
        aCanvas: canvasKeys.filter((k) => k.startsWith(keyA)),
        bCanvas: canvasKeys.filter((k) => k.startsWith(keyB)),
        aDrafts: draftKeys.filter((k) => k.startsWith(`${aId}::`)),
        bDrafts: draftKeys.filter((k) => k.startsWith(`${bId}::`)),
        aHighlights: window.localStorage.getItem(`autopilot_reader_highlights_v2:${encodeURIComponent(aId)}`),
        bHighlights: window.localStorage.getItem(`autopilot_reader_highlights_v2:${encodeURIComponent(bId)}`),
        aScoped: keysA.map(key => window.localStorage.getItem(key)),
        bScoped: keysB.map(key => window.localStorage.getItem(key)),
        legacyOffice: window.localStorage.getItem('academic-office-document-v1'),
        aTimetable: window.localStorage.getItem(`autopilot_timetable_cache_v2:${aId}`),
        bTimetable: window.localStorage.getItem(`autopilot_timetable_cache_v2:${bId}`),
        legacyLib,
        legacyCanvas,
        legacyHighlights: window.localStorage.getItem('autopilot_reader_highlights_v1'),
        legacyTimetable: window.localStorage.getItem('customTimetable'),
      };
    },
    { aId: accountA.id, bId: accountB.id, keysA: accountKeys(accountA.id), keysB: accountKeys(accountB.id) },
  );
}

async function verifyAccountDeletion(browser, { WEB, API, request }) {
  const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const emailA = `atl051-a-${suffix}@example.com`;
  const emailB = `atl051-b-${suffix}@example.com`;

  const regA = await request('/auth/register', null, 'POST', {
    email: emailA,
    password: PASSWORD_A,
    full_name: 'Estudiante A',
    timezone: 'Europe/Madrid',
  });
  const regB = await request('/auth/register', null, 'POST', {
    email: emailB,
    password: PASSWORD_B,
    full_name: 'Estudiante B',
    timezone: 'Europe/Madrid',
  });

  const accountA = await request('/auth/me', regA.access_token);
  const accountB = await request('/auth/me', regB.access_token);

  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();

  try {
    // Iniciar sesión como A y sembrar datos v2 de A, v2 de B y legados v1.
    await page.goto(WEB + '/login');
    await page.evaluate(
      ({ token, user }) => {
        window.localStorage.setItem('autopilot_token', token);
        window.localStorage.setItem('autopilot_user', JSON.stringify(user));
        window.localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      },
      { token: regA.access_token, user: accountA },
    );
    await seedAccountLocalData(page, { accountA, accountB });
    const hints = {
      [emailA]: { question: 'Pista A', savedAt: new Date().toISOString() },
      [emailB]: { question: 'Pista B', savedAt: new Date().toISOString() },
    };
    await page.evaluate(map => localStorage.setItem('academic-autopilot:recovery-hints', JSON.stringify(map)), hints);
    const readHints = () => page.evaluate(() => JSON.parse(localStorage.getItem('academic-autopilot:recovery-hints') ?? '{}'));

    // Abrir Ajustes -> Cuenta.
    await page.goto(WEB + '/settings?tab=account');
    const privacyNotice = page.locator('[data-privacy-notice="true"]');
    await privacyNotice.waitFor({ state: 'visible', timeout: 15000 });
    const noticeText = await privacyNotice.textContent();
    assert.ok(noticeText && noticeText.includes('En el servidor'), 'Debe mostrar el aviso de datos en servidor');
    assert.ok(noticeText && noticeText.includes('Solo en tu dispositivo'), 'Debe mostrar el aviso de datos locales');

    // Paso 1: abrir confirmación.
    await page.locator('[data-delete-account-open="true"]').click();
    const passwordInput = page.locator('[data-delete-account-password="true"]');
    const confirmInput = page.locator('[data-delete-account-confirmation="true"]');
    const submitButton = page.locator('[data-delete-account-submit="true"]');
    await passwordInput.waitFor({ state: 'visible', timeout: 5000 });

    // El botón definitivo permanece deshabilitado hasta escribir contraseña + ELIMINAR.
    assert.equal(await submitButton.isDisabled(), true);

    // Caso 1: contraseña incorrecta -> error visible, sesión y datos locales de A intactos.
    await passwordInput.fill('ContrasenaErronea999!');
    await confirmInput.fill('ELIMINAR');
    assert.equal(await submitButton.isDisabled(), false);
    await submitButton.click();

    const errorBanner = page.locator('[data-delete-account-error="true"]');
    await errorBanner.waitFor({ state: 'visible', timeout: 10000 });
    assert.ok(page.url().includes('/settings'), 'No debe redirigir tras error de contraseña');

    const afterFailed = await readStorageSnapshot(page, { accountA, accountB });
    assert.deepEqual(await readHints(), hints, 'El fallo conserva las dos pistas');
    assert.equal(afterFailed.token, regA.access_token, 'El token de A no debe borrarse tras fallo');
    assert.equal(afterFailed.aLibBooks.length, 1, 'Los PDFs v2 de A deben seguir intactos tras fallo');
    assert.equal(afterFailed.aCanvas.length, 2, 'Las pizarras v2 de A deben seguir intactas tras fallo');
    assert.equal(afterFailed.aDrafts.length, 1, 'Los borradores de A deben seguir intactos tras fallo');
    assert.ok(afterFailed.aHighlights, 'Los subrayados v2 de A deben seguir intactos tras fallo');
    assert.ok(afterFailed.aScoped.every(value => value !== null), 'Conservar los datos de A si falla el borrado');
    assert.ok(afterFailed.aTimetable, 'El horario v2 de A debe seguir intacto tras fallo');

    // Caso 2: contraseña correcta + ELIMINAR -> borrado definitivo, redirección a /login y limpieza aislada.
    await passwordInput.fill(PASSWORD_A);
    await confirmInput.fill('ELIMINAR');
    await submitButton.click();

    await page.waitForURL((url) => url.pathname === '/login', { timeout: 15000 });

    const afterDeleted = await readStorageSnapshot(page, { accountA, accountB });
    assert.deepEqual(await readHints(), { [emailB]: hints[emailB] }, 'Borrar solo la pista de recuperación de A');
    assert.equal(afterDeleted.token, null, 'autopilot_token debe haberse borrado');
    assert.equal(afterDeleted.cachedUser, null, 'autopilot_user debe haberse borrado');
    assert.equal(afterDeleted.aLibBooks.length, 0, 'Los metadatos PDF v2 de A deben haberse borrado');
    assert.equal(afterDeleted.aLibFiles.length, 0, 'Los blobs PDF v2 de A deben haberse borrado');
    assert.equal(afterDeleted.aCanvas.length, 0, 'Las pizarras v2 de A deben haberse borrado');
    assert.equal(afterDeleted.aDrafts.length, 0, 'Los borradores de cuadernos de A deben haberse borrado');
    assert.equal(afterDeleted.aHighlights, null, 'Los subrayados v2 de A deben haberse borrado');
    assert.deepEqual(afterDeleted.aScoped, accountKeys(accountA.id).map(() => null));
    assert.deepEqual(afterDeleted.bScoped, accountKeys(accountB.id).map(() => '{}'));
    assert.equal(afterDeleted.aTimetable, null, 'El horario v2 de A debe haberse borrado');

    // Datos v2 de B intactos.
    assert.equal(afterDeleted.bLibBooks.length, 1, 'Los PDFs v2 de B deben seguir intactos');
    assert.equal(afterDeleted.bLibFiles.length, 1, 'Los blobs PDF v2 de B deben seguir intactos');
    assert.equal(afterDeleted.bCanvas.length, 2, 'Las pizarras v2 de B deben seguir intactas');
    assert.equal(afterDeleted.bDrafts.length, 1, 'Los borradores de B deben seguir intactos');
    assert.ok(afterDeleted.bHighlights, 'Los subrayados v2 de B deben seguir intactos');
    assert.ok(afterDeleted.bTimetable, 'El horario v2 de B debe seguir intacto');

    // Datos legados v1 en cuarentena intactos.
    assert.equal(afterDeleted.legacyOffice, 'legacy');
    assert.equal(afterDeleted.legacyLib.length, 1, 'La biblioteca legada v1 debe seguir intacta');
    assert.equal(afterDeleted.legacyCanvas.length, 1, 'Las pizarras legadas v1 deben seguir intactas');
    assert.ok(afterDeleted.legacyHighlights, 'Los subrayados legados v1 deben seguir intactos');
    assert.ok(afterDeleted.legacyTimetable, 'El horario legado v1 debe seguir intacto');

    // El token de A ya no sirve en el backend (401) y B sigue funcionando (200).
    const meA = await fetch(`${API}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${regA.access_token}` },
    });
    assert.equal(meA.status, 401, 'El token de A debe devolver 401 tras borrar la cuenta');

    const meB = await fetch(`${API}/api/v1/auth/me`, {
      headers: { Authorization: `Bearer ${regB.access_token}` },
    });
    assert.equal(meB.status, 200, 'La cuenta B debe seguir funcionando');
  } finally {
    await context.close();
  }
}

module.exports = { verifyAccountDeletion };
