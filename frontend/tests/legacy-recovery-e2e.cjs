// Pruebas E2E de AUD-04 fase D: detección neutra, recuperación selectiva de
// customTimetable y borrado total ciego preservando almacenes v2.
// Requiere API aislada (`chat_test_server.py` en :8000) y frontend local en :3000.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const API_ORIGIN = 'http://127.0.0.1:8000';
const API = `${API_ORIGIN}/api/v1`;
const WEB = 'http://localhost:3000';

const LEGACY_SECRETS = [
  'SECRETO_PDF_ANTIGUO_NO_EXPONER',
  'SECRETO_PIZARRA_ANTIGUA_NO_EXPONER',
  'NOTA_CONFIDENCIAL_PIZARRA',
  'SECRETO_SUBRAYADO_ANTIGUO',
  'SECRETO_HORARIO_CUENTA_A',
  'SECRETO_HORARIO_CUENTA_B',
  'SECRETO_LOCAL_SIN_COURSE_ID',
  'SECRETO_LEGACY_SOBRESCRITURA_A',
];

async function waitForUrl(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {
      // Servidor arrancando
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Tiempo agotado esperando ${url}`);
}

async function apiJson(pathSuffix, token, method = 'GET', body) {
  const res = await fetch(`${API}${pathSuffix}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`HTTP ${res.status} ${pathSuffix}: ${text}`);
  return data;
}

async function createAccount(prefix) {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const auth = await apiJson('/auth/register', null, 'POST', {
    email,
    password: 'LegacyRecovery123!',
    full_name: `Usuario ${prefix}`,
  });
  const user = await apiJson('/auth/me', auth.access_token);
  return { token: auth.access_token, user };
}

async function startIsolatedServers() {
  const repoRoot = path.resolve(__dirname, '../..');
  const backendDir = path.join(repoRoot, 'backend');
  const pythonBin = process.env.SMOKE_PYTHON || 'python3';
  const backend = spawn(
    pythonBin,
    ['-m', 'uvicorn', 'chat_test_server:app', '--app-dir', 'tests', '--host', '127.0.0.1', '--port', '8000'],
    {
      cwd: backendDir,
      env: { ...process.env, PYTHONPATH: backendDir },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const frontend = spawn(
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['run', 'dev'],
    {
      cwd: path.join(repoRoot, 'frontend'),
      env: { ...process.env, NEXT_PUBLIC_API_URL: API_ORIGIN },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const killTree = (child) => {
    try {
      if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGTERM');
      else child.kill('SIGTERM');
    } catch {}
  };
  const stop = () => {
    killTree(backend);
    killTree(frontend);
  };
  try {
    const healthRes = await waitForUrl(`${API_ORIGIN}/health`, 30000);
    const health = await healthRes.json();
    assert.equal(health.environment, 'isolated-chat-test');
    await waitForUrl(`${WEB}/login`, 60000);
  } catch (error) {
    stop();
    throw error;
  }
  return { stop };
}

async function seedLegacyAndV2Stores(page, { accountA, accountB, legacyTimetableJson }) {
  await page.evaluate(
    async ({ idA, idB, legacyTimetable }) => {
      // 1) Legacy localStorage
      localStorage.setItem('customTimetable', legacyTimetable);
      localStorage.setItem(
        'autopilot_reader_highlights_v1',
        JSON.stringify({
          SECRETO_SUBRAYADO_ANTIGUO: [
            { id: 'hl-legacy-1', page: 1, rects: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.05 }], createdAt: 100 },
          ],
        }),
      );

      // 2) v2 localStorage (cuentas A y B — deben permanecer intactos tras borrado ciego)
      localStorage.setItem(
        `autopilot_reader_highlights_v2:${encodeURIComponent(idA)}`,
        JSON.stringify({ 'book-v2-a': [{ id: 'hl-a-1', page: 2, rects: [{ x: 0.2, y: 0.2, w: 0.1, h: 0.04 }], createdAt: 200 }] }),
      );
      localStorage.setItem(
        `autopilot_reader_highlights_v2:${encodeURIComponent(idB)}`,
        JSON.stringify({ 'book-v2-b': [{ id: 'hl-b-1', page: 3, rects: [{ x: 0.3, y: 0.3, w: 0.1, h: 0.04 }], createdAt: 300 }] }),
      );
      localStorage.setItem(
        `autopilot_timetable_cache_v2:${idA}`,
        JSON.stringify([{ id: 'cache-a-1', course_id: null, title: 'Cache V2 A', day_of_week: 0, start_time: '08:00', end_time: '09:00', location: null }]),
      );
      localStorage.setItem(
        `autopilot_timetable_cache_v2:${idB}`,
        JSON.stringify([{ id: 'cache-b-1', course_id: null, title: 'Cache V2 B', day_of_week: 4, start_time: '12:00', end_time: '13:00', location: null }]),
      );

      const openAndWrite = (dbName, stores, writeFn) =>
        new Promise((resolve, reject) => {
          const req = indexedDB.open(dbName, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            for (const s of stores) {
              if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
            }
          };
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(stores, 'readwrite');
            writeFn(tx);
            tx.oncomplete = () => {
              db.close();
              resolve();
            };
            tx.onerror = () => {
              db.close();
              reject(tx.error);
            };
          };
          req.onerror = () => reject(req.error);
        });

      // 3) Legacy IndexedDB: academic-autopilot
      await openAndWrite(
        'academic-autopilot',
        ['library_books', 'library_files', 'infinite_canvas'],
        (tx) => {
          tx.objectStore('library_books').put(
            {
              id: 'legacy-book-1',
              title: 'SECRETO_PDF_ANTIGUO_NO_EXPONER',
              author: 'Anon',
              fileName: 'SECRETO_PDF_ANTIGUO_NO_EXPONER.pdf',
              pages: 2,
              size: 100,
              cover: '',
              addedAt: 1,
              updatedAt: 1,
              lastPage: 1,
              zoom: 100,
              notes: '',
              bookmarks: [],
              category: 'otros',
            },
            'legacy-book-1',
          );
          tx.objectStore('library_files').put(
            new Blob(['%PDF-1.4 legacy'], { type: 'application/pdf' }),
            'legacy-book-1',
          );
          tx.objectStore('infinite_canvas').put(
            [{ id: 'legacy-b1', name: 'SECRETO_PIZARRA_ANTIGUA_NO_EXPONER', updatedAt: 1, nodeCount: 1 }],
            'autopilot:canvas:index',
          );
          tx.objectStore('infinite_canvas').put(
            {
              id: 'legacy-b1',
              name: 'SECRETO_PIZARRA_ANTIGUA_NO_EXPONER',
              updatedAt: 1,
              nodes: [{ id: 'n1', type: 'note', position: { x: 0, y: 0 }, data: { label: 'NOTA_CONFIDENCIAL_PIZARRA' } }],
              edges: [],
            },
            'autopilot:canvas:board:legacy-b1',
          );
        },
      );

      // 4) v2 IndexedDB: academic-autopilot-library-v2
      await openAndWrite(
        'academic-autopilot-library-v2',
        ['library_books', 'library_files'],
        (tx) => {
          const keyA = `${encodeURIComponent(idA)}::book-v2-a`;
          const keyB = `${encodeURIComponent(idB)}::book-v2-b`;
          tx.objectStore('library_books').put({ id: 'book-v2-a', title: 'Libro V2 A', accountId: idA }, keyA);
          tx.objectStore('library_files').put(new Blob(['pdf-v2-a'], { type: 'application/pdf' }), keyA);
          tx.objectStore('library_books').put({ id: 'book-v2-b', title: 'Libro V2 B', accountId: idB }, keyB);
          tx.objectStore('library_files').put(new Blob(['pdf-v2-b'], { type: 'application/pdf' }), keyB);
        },
      );

      // 5) v2 IndexedDB: academic-autopilot-canvas-v2
      await openAndWrite('academic-autopilot-canvas-v2', ['infinite_canvas'], (tx) => {
        tx.objectStore('infinite_canvas').put(
          [{ id: 'b-v2-a', name: 'Pizarra V2 A', updatedAt: 10, nodeCount: 1 }],
          `${encodeURIComponent(idA)}::autopilot:canvas:index`,
        );
        tx.objectStore('infinite_canvas').put(
          { id: 'b-v2-a', name: 'Pizarra V2 A', updatedAt: 10, nodes: [], edges: [], accountId: idA },
          `${encodeURIComponent(idA)}::autopilot:canvas:board:b-v2-a`,
        );
        tx.objectStore('infinite_canvas').put(
          [{ id: 'b-v2-b', name: 'Pizarra V2 B', updatedAt: 20, nodeCount: 1 }],
          `${encodeURIComponent(idB)}::autopilot:canvas:index`,
        );
        tx.objectStore('infinite_canvas').put(
          { id: 'b-v2-b', name: 'Pizarra V2 B', updatedAt: 20, nodes: [], edges: [], accountId: idB },
          `${encodeURIComponent(idB)}::autopilot:canvas:board:b-v2-b`,
        );
      });
    },
    { idA: accountA.user.id, idB: accountB.user.id, legacyTimetable: legacyTimetableJson },
  );
}

async function inspectStorageState(page, { idA, idB }) {
  return page.evaluate(
    async ({ accountAId, accountBId }) => {
      const readDbCounts = async (dbName, stores) => {
        if (typeof indexedDB.databases === 'function') {
          const dbs = await indexedDB.databases();
          if (!dbs.some((d) => d.name === dbName)) return { exists: false, counts: {} };
        }
        return new Promise((resolve) => {
          let aborted = false;
          const req = indexedDB.open(dbName);
          req.onupgradeneeded = () => {
            aborted = true;
            try { req.transaction.abort(); } catch {}
          };
          req.onsuccess = async () => {
            if (aborted) {
              req.result.close();
              resolve({ exists: false, counts: {} });
              return;
            }
            const db = req.result;
            const present = stores.filter((s) => db.objectStoreNames.contains(s));
            if (present.length === 0) {
              db.close();
              resolve({ exists: true, counts: {} });
              return;
            }
            const tx = db.transaction(present, 'readonly');
            const counts = {};
            await Promise.all(
              present.map(
                (s) =>
                  new Promise((r) => {
                    const c = tx.objectStore(s).count();
                    c.onsuccess = () => {
                      counts[s] = c.result;
                      r();
                    };
                    c.onerror = () => {
                      counts[s] = -1;
                      r();
                    };
                  }),
              ),
            );
            db.close();
            resolve({ exists: true, counts });
          };
          req.onerror = () => resolve({ exists: false, counts: {} });
        });
      };

      const legacyDb = await readDbCounts('academic-autopilot', ['library_books', 'library_files', 'infinite_canvas']);
      const libV2 = await readDbCounts('academic-autopilot-library-v2', ['library_books', 'library_files']);
      const canvasV2 = await readDbCounts('academic-autopilot-canvas-v2', ['infinite_canvas']);

      return {
        legacyDb,
        libV2,
        canvasV2,
        legacyTimetable: localStorage.getItem('customTimetable'),
        legacyHighlights: localStorage.getItem('autopilot_reader_highlights_v1'),
        v2HighlightsA: localStorage.getItem(`autopilot_reader_highlights_v2:${encodeURIComponent(accountAId)}`),
        v2HighlightsB: localStorage.getItem(`autopilot_reader_highlights_v2:${encodeURIComponent(accountBId)}`),
        v2TimetableCacheA: localStorage.getItem(`autopilot_timetable_cache_v2:${accountAId}`),
        v2TimetableCacheB: localStorage.getItem(`autopilot_timetable_cache_v2:${accountBId}`),
      };
    },
    { accountAId: idA, accountBId: idB },
  );
}

async function setSession(page, account) {
  await page.evaluate(
    ({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
    },
    { token: account.token, user: account.user },
  );
}

(async () => {
  const noStart = process.argv.includes('--no-start');
  const servers = noStart ? null : await startIsolatedServers();
  const channel = process.env.SMOKE_BROWSER_CHANNEL || 'chrome';
  const browser = await chromium.launch({ channel, headless: true });

  try {
    const health = await (await fetch(`${API_ORIGIN}/health`)).json();
    assert.equal(health.environment, 'isolated-chat-test');

    const accountA = await createAccount('legacy-a');
    const accountB = await createAccount('legacy-b');

    // Crear asignaturas reales para A y B
    const courseA = await apiJson('/courses', accountA.token, 'POST', {
      name: 'Asignatura Real Cuenta A',
      code: 'A101',
    });
    const courseB = await apiJson('/courses', accountB.token, 'POST', {
      name: 'Asignatura Real Cuenta B',
      code: 'B202',
    });

    // Crear una franja ya existente en el servidor para Cuenta A (no debe sobrescribirse ni duplicarse)
    const existingEntryA = await apiJson('/timetable', accountA.token, 'POST', {
      day_of_week: 0,
      start_time: '08:00',
      end_time: '09:00',
      title: 'Clase Existente Servidor A',
      course_id: courseA.id,
      location: 'Aula Original',
    });

    const mixedLegacyTimetable = JSON.stringify([
      {
        id: existingEntryA.id,
        course_id: courseA.id,
        title: 'SECRETO_LEGACY_SOBRESCRITURA_A',
        day_of_week: 0,
        start_time: '08:00',
        end_time: '09:00',
        location: 'Aula Modificada',
      },
      {
        id: 'local-a-verified',
        course_id: courseA.id,
        title: 'SECRETO_HORARIO_CUENTA_A',
        day_of_week: 1,
        start_time: '09:00',
        end_time: '10:00',
        location: 'Aula A1',
      },
      {
        id: 'local-b-verified',
        course_id: courseB.id,
        title: 'SECRETO_HORARIO_CUENTA_B',
        day_of_week: 2,
        start_time: '10:00',
        end_time: '11:00',
        location: 'Aula B2',
      },
      {
        id: 'local-huerfano-sin-curso',
        course_id: null,
        title: 'SECRETO_LOCAL_SIN_COURSE_ID',
        day_of_week: 3,
        start_time: '11:00',
        end_time: '12:00',
        location: 'Aula X',
      },
    ]);

    const context = await browser.newContext({
      viewport: { width: 1440, height: 960 },
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    const pageErrors = [];
    const consoleLogs = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => consoleLogs.push(msg.text()));

    try {
      // Sembrar sesión de Cuenta A + almacenes antiguos y v2 en el origen de la app
      await page.goto(`${WEB}/login`, { waitUntil: 'networkidle' });
      await setSession(page, accountA);
      await seedLegacyAndV2Stores(page, {
        accountA,
        accountB,
        legacyTimetableJson: mixedLegacyTimetable,
      });

      // 1. Detección neutra sin fuga de títulos ni contenido
      await page.goto(`${WEB}/settings?tab=account`, { waitUntil: 'networkidle' });
      const panel = page.locator('[data-legacy-recovery-panel]');
      await panel.waitFor({ timeout: 20000 });

      const panelText = await panel.innerText();
      assert.match(panelText, /1 PDF local/);
      assert.match(panelText, /1 subrayado/);
      assert.match(panelText, /1 pizarra local/);
      assert.match(panelText, /4 franjas de horario antiguo/);

      const bodyText = await page.evaluate(() => document.body.innerText);
      const joinedLogs = consoleLogs.join('\n');
      for (const secret of LEGACY_SECRETS) {
        assert.equal(bodyText.includes(secret), false, `Fuga en UI de ${secret}`);
        assert.equal(joinedLogs.includes(secret), false, `Fuga en consola de ${secret}`);
      }

      // 2. Recuperación selectiva para Cuenta A: recupera solo A, omite B y local-*, no sobrescribe existente, conserva customTimetable
      await panel.getByRole('button', { name: 'Recuperar horarios verificables', exact: true }).click();
      const feedback = page.locator('[data-legacy-recovery-feedback]');
      await feedback.waitFor({ timeout: 15000 });
      const feedbackA1 = await feedback.innerText();
      assert.match(feedbackA1, /Se recuperó 1 franja verificada/i);
      assert.match(feedbackA1, /1 franja verificable ya existía/i);
      assert.match(feedbackA1, /Quedan 2 franjas no verificables en cuarentena/i);

      const timetableA1 = await apiJson('/timetable', accountA.token);
      assert.equal(timetableA1.length, 2);
      const keptExistingA = timetableA1.find((e) => e.id === existingEntryA.id);
      assert.ok(keptExistingA, 'La franja existente de Cuenta A debe conservar su id');
      assert.equal(keptExistingA.title, 'Clase Existente Servidor A');
      assert.ok(
        timetableA1.some((e) => e.course_id === courseA.id && e.title === 'SECRETO_HORARIO_CUENTA_A'),
        'Cuenta A debe recuperar su franja verificada',
      );
      assert.equal(
        timetableA1.some((e) => e.title === 'SECRETO_HORARIO_CUENTA_B' || e.title === 'SECRETO_LOCAL_SIN_COURSE_ID'),
        false,
        'Cuenta A no debe recuperar franjas ajenas ni local-* sin course_id',
      );

      // customTimetable debe seguir intacto tras recuperar
      assert.equal(
        await page.evaluate(() => localStorage.getItem('customTimetable')),
        mixedLegacyTimetable,
      );

      // 3. Idempotencia: repetir recuperación en Cuenta A no crea duplicados
      await panel.getByRole('button', { name: 'Recuperar horarios verificables', exact: true }).click();
      await page.waitForFunction(
        () => {
          const el = document.querySelector('[data-legacy-recovery-feedback]');
          return el && /ya estaban en tu horario; no se crearon duplicados/i.test(el.textContent || '');
        },
        null,
        { timeout: 15000 },
      );
      const timetableA2 = await apiJson('/timetable', accountA.token);
      assert.equal(timetableA2.length, 2, 'La segunda recuperación no debe crear duplicados');

      // 4. Cambio de sesión a Cuenta B: recupera solo B, omite A y local-*, conserva customTimetable
      await setSession(page, accountB);
      await page.reload({ waitUntil: 'networkidle' });
      await panel.waitFor({ timeout: 20000 });
      await panel.getByRole('button', { name: 'Recuperar horarios verificables', exact: true }).click();
      await feedback.waitFor({ timeout: 15000 });
      const feedbackB = await feedback.innerText();
      assert.match(feedbackB, /Se recuperó 1 franja verificada/i);
      assert.match(feedbackB, /Quedan 3 franjas no verificables en cuarentena/i);

      const timetableB = await apiJson('/timetable', accountB.token);
      assert.equal(timetableB.length, 1);
      assert.equal(timetableB[0].course_id, courseB.id);
      assert.equal(timetableB[0].title, 'SECRETO_HORARIO_CUENTA_B');
      assert.equal(
        await page.evaluate(() => localStorage.getItem('customTimetable')),
        mixedLegacyTimetable,
      );

      // 5. Cambio de sesión en vuelo durante recuperación: aborta limpiamente sin escribir en cuenta equivocada
      const courseBExtra = await apiJson('/courses', accountB.token, 'POST', {
        name: 'Curso Extra B',
        code: 'B303',
      });
      const inFlightTimetable = JSON.stringify([
        {
          id: 'local-b-inflight',
          course_id: courseBExtra.id,
          title: 'NO_DEBE_ESCRIBIRSE_AL_CAMBIAR_SESION',
          day_of_week: 4,
          start_time: '15:00',
          end_time: '16:00',
          location: null,
        },
      ]);
      await page.evaluate((val) => localStorage.setItem('customTimetable', val), inFlightTimetable);
      await page.reload({ waitUntil: 'networkidle' });
      await panel.waitFor({ timeout: 20000 });

      let postAttemptedDuringAbort = false;
      await page.route('**/api/v1/timetable', async (route) => {
        if (route.request().method() === 'POST') {
          postAttemptedDuringAbort = true;
        }
        await route.continue();
      });
      await page.route('**/api/v1/courses', async (route) => {
        // Simula cambio de token de sesión mientras la verificación está en vuelo
        await page.evaluate((tokA) => localStorage.setItem('autopilot_token', tokA), accountA.token);
        await route.continue();
      });

      await panel.getByRole('button', { name: 'Recuperar horarios verificables', exact: true }).click();
      await page.waitForFunction(
        () => {
          const el = document.querySelector('[data-legacy-recovery-feedback]');
          return el && /cambió la sesión activa/i.test(el.textContent || '');
        },
        null,
        { timeout: 15000 },
      );
      assert.equal(postAttemptedDuringAbort, false, 'No debe enviar POST si cambió la sesión en vuelo');
      await page.unroute('**/api/v1/courses');
      await page.unroute('**/api/v1/timetable');

      const timetableBAfterAbort = await apiJson('/timetable', accountB.token);
      assert.equal(timetableBAfterAbort.length, 1);
      const timetableAAfterAbort = await apiJson('/timetable', accountA.token);
      assert.equal(timetableAAfterAbort.length, 2);

      // Restaurar sesión B y probar JSON corrupto y tipo inválido
      await setSession(page, accountB);

      // 6a. JSON corrupto en customTimetable
      const corruptRaw = '{SECRETO_CORRUPTO_NO_MOSTRAR';
      await page.evaluate((val) => localStorage.setItem('customTimetable', val), corruptRaw);
      await page.reload({ waitUntil: 'networkidle' });
      await panel.waitFor({ timeout: 20000 });
      assert.match(await panel.innerText(), /formato no legible/i);
      assert.equal((await page.evaluate(() => document.body.innerText)).includes('SECRETO_CORRUPTO_NO_MOSTRAR'), false);

      await panel.getByRole('button', { name: 'Recuperar horarios verificables', exact: true }).click();
      await feedback.waitFor({ timeout: 15000 });
      assert.match(await feedback.innerText(), /no tienen un formato válido/i);
      assert.equal(await page.evaluate(() => localStorage.getItem('customTimetable')), corruptRaw);

      // 6b. Tipo inválido (objeto en lugar de array)
      const invalidTypeRaw = '{"clave":"SECRETO_TIPO_INVALIDO"}';
      await page.evaluate((val) => localStorage.setItem('customTimetable', val), invalidTypeRaw);
      await panel.getByRole('button', { name: 'Recuperar horarios verificables', exact: true }).click();
      await page.waitForFunction(
        () => {
          const el = document.querySelector('[data-legacy-recovery-feedback]');
          return el && /no tienen un formato válido/i.test(el.textContent || '');
        },
        null,
        { timeout: 15000 },
      );
      assert.equal(await page.evaluate(() => localStorage.getItem('customTimetable')), invalidTypeRaw);

      // 7. Cancelar confirmación de borrado ciego -> cero datos borrados
      await page.evaluate((val) => localStorage.setItem('customTimetable', val), mixedLegacyTimetable);
      await page.reload({ waitUntil: 'networkidle' });
      await panel.waitFor({ timeout: 20000 });

      await panel.getByRole('button', { name: 'Eliminar datos antiguos del dispositivo', exact: true }).click();
      const confirmBox = page.locator('[data-legacy-purge-confirm]');
      await confirmBox.waitFor({ timeout: 10000 });
      await confirmBox.getByRole('button', { name: 'Cancelar', exact: true }).click();
      assert.equal(await confirmBox.count(), 0);

      const stateAfterCancel = await inspectStorageState(page, {
        idA: accountA.user.id,
        idB: accountB.user.id,
      });
      assert.equal(stateAfterCancel.legacyTimetable, mixedLegacyTimetable);
      assert.ok(stateAfterCancel.legacyHighlights);
      assert.equal(stateAfterCancel.legacyDb.counts.library_books, 1);
      assert.equal(stateAfterCancel.legacyDb.counts.library_files, 1);
      assert.equal(stateAfterCancel.legacyDb.counts.infinite_canvas, 2);

      // 8. Ejecutar borrado ciego -> elimina almacenes antiguos y preserva 100 % los v2 de ambas cuentas
      await panel.getByRole('button', { name: 'Eliminar datos antiguos del dispositivo', exact: true }).click();
      await confirmBox.waitFor({ timeout: 10000 });
      await confirmBox.getByRole('button', { name: 'Sí, eliminar todo definitivamente', exact: true }).click();

      await page.waitForFunction(
        () => !document.querySelector('[data-legacy-recovery-panel]'),
        null,
        { timeout: 15000 },
      );
      await feedback.waitFor({ timeout: 10000 });
      assert.match(await feedback.innerText(), /eliminado todos los datos locales antiguos/i);

      const stateAfterPurge = await inspectStorageState(page, {
        idA: accountA.user.id,
        idB: accountB.user.id,
      });
      assert.equal(stateAfterPurge.legacyTimetable, null);
      assert.equal(stateAfterPurge.legacyHighlights, null);
      assert.equal(stateAfterPurge.legacyDb.counts.library_books ?? 0, 0);
      assert.equal(stateAfterPurge.legacyDb.counts.library_files ?? 0, 0);
      assert.equal(stateAfterPurge.legacyDb.counts.infinite_canvas ?? 0, 0);

      // Almacenes v2 intactos para A y B
      assert.equal(stateAfterPurge.libV2.counts.library_books, 2);
      assert.equal(stateAfterPurge.libV2.counts.library_files, 2);
      assert.equal(stateAfterPurge.canvasV2.counts.infinite_canvas, 4);
      assert.ok(stateAfterPurge.v2HighlightsA && stateAfterPurge.v2HighlightsA.includes('hl-a-1'));
      assert.ok(stateAfterPurge.v2HighlightsB && stateAfterPurge.v2HighlightsB.includes('hl-b-1'));
      assert.ok(stateAfterPurge.v2TimetableCacheA && stateAfterPurge.v2TimetableCacheA.includes('SECRETO_HORARIO_CUENTA_A'));
      assert.ok(stateAfterPurge.v2TimetableCacheB && stateAfterPurge.v2TimetableCacheB.includes('SECRETO_HORARIO_CUENTA_B'));

      // Datos del servidor intactos para A y B
      assert.equal((await apiJson('/timetable', accountA.token)).length, 2);
      assert.equal((await apiJson('/timetable', accountB.token)).length, 1);

      // 9. Recargar sin datos antiguos: bloque oculto
      await page.reload({ waitUntil: 'networkidle' });
      await page.locator('#setting-local-storage').waitFor({ timeout: 20000 });
      assert.equal(await panel.count(), 0);
      assert.deepEqual(pageErrors, []);

      console.log(
        'PASS legacy-recovery-e2e (detección neutra sin fugas, horario mixto A/B/local-*, idempotencia, aborto por cambio de sesión, JSON corrupto, cancelación y borrado ciego preservando v2)',
      );
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
    if (servers) servers.stop();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
