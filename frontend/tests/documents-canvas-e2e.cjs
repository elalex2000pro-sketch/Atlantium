const assert = require('node:assert/strict');

async function verifyDocumentsCanvas(browser, { WEB, token, user, viewport, style = 'glass' }) {
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  try {
    await context.addInitScript(({ token, user, style }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
      localStorage.setItem('academic-autopilot-preferences', JSON.stringify({ interfaceStyle: style, wallpaperPreset: 'forest' }));
    }, { token, user, style });
    const page = await context.newPage();
    await page.goto(WEB + '/documents');
    await page.locator(`html[data-interface-style="${style}"]`).waitFor();

    const newButton = page.getByRole('button', { name: 'Nuevo', exact: true });
    const canvasOption = page.getByRole('dialog').getByRole('button', { name: /Pizarra infinita/ });
    const editor = page.getByLabel('Nombre de la pizarra');
    const boards = page.getByRole('button', { name: 'Abrir pizarra', exact: true });
    const chunks = /\/_next\/static\/chunks\/.*\.js(?:\?|$)/;
    let release;
    const held = new Promise(resolve => { release = resolve; });
    await newButton.click();
    await page.route(chunks, async route => {
      await held;
      await route.continue();
    });
    try {
      await canvasOption.click();
      await page.getByRole('tab', { name: /Pizarras/, selected: true }).waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await editor.count(), 0, 'Editor must wait for the delayed scripts');
    } finally {
      release();
      await page.unrouteAll({ behavior: 'wait' });
    }

    async function assertBoardCount(count) {
      await editor.waitFor();
      assert.equal(await editor.inputValue(), 'Pizarra sin título');
      await page.getByRole('button', { name: 'Pizarras', exact: true }).click();
      await boards.nth(count - 1).waitFor();
      assert.equal(await boards.count(), count);
    }

    await assertBoardCount(1);
    await newButton.click();
    await canvasOption.click();
    await assertBoardCount(2);
    await page.getByRole('button', { name: 'Nueva pizarra', exact: true }).click();
    await assertBoardCount(3);

    await boards.first().click();
    await editor.waitFor();
    const note = page.locator('[data-canvas-node="note"]').first();
    const handle = note.locator('[data-canvas-drag]');
    await note.locator('textarea').fill('Borrador antes de mover');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Guardado', { exact: true }).waitFor();
    const box = await handle.boundingBox();
    assert.ok(box);
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 50, y + 20, { steps: 6 });
    await page.mouse.up();
    await note.locator('textarea').fill('Idea justo después de mover');
    await editor.fill('Clase del lunes');
    // Leer IndexedDB antes de salir. Volver a la lista fuerza un guardado adicional.
    await page.getByText('Guardado', { exact: true }).waitFor();
    const saved = await readV2CanvasForAccount(page, user.id);
    const changed = Object.values(saved.boards).find(b => b.name === 'Clase del lunes');
    assert.ok(changed, 'Se perdió el título escrito tras mover la nota');
    assert.equal(changed.nodes[0].data.label, 'Idea justo después de mover');
    assert.notEqual(changed.nodes[0].position.x, 120, 'La nota debe haberse movido');

    await page.getByRole('button', { name: 'Nota', exact: true }).click();
    const notes = page.locator('[data-canvas-node="note"]');
    await notes.nth(1).waitFor();
    await page.waitForFunction(() => document.activeElement === document.querySelectorAll('[data-note-id]')[1]);
    await page.keyboard.type('Idea de claseX');
    await page.keyboard.press('Backspace');
    assert.equal(await notes.nth(1).locator('textarea').inputValue(), 'Idea de clase');
    const board = await page.locator('.react-flow').first().boundingBox();
    const first = await notes.first().boundingBox();
    const second = await notes.nth(1).boundingBox();
    assert.ok(second.x >= board.x && second.y >= board.y);
    assert.ok(second.x + second.width <= board.x + board.width);
    assert.ok(second.y + second.height <= board.y + board.height);
    assert.ok(first.x + first.width <= second.x || second.x + second.width <= first.x ||
      first.y + first.height <= second.y || second.y + second.height <= first.y,
      'Las notas no se deben tapar al crearlas');
  } finally {
    await context.close();
  }
}

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRX0AAAAASUVORK5CYII=';

async function seedLegacyCanvas(page, legacyBoard) {
  await page.evaluate(async (board) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('academic-autopilot', 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains('infinite_canvas')) {
          d.createObjectStore('infinite_canvas');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['infinite_canvas'], 'readwrite');
      const store = tx.objectStore('infinite_canvas');
      store.put(board, `autopilot:canvas:board:${board.id}`);
      store.put(
        [{ id: board.id, name: board.name, updatedAt: board.updatedAt, nodeCount: board.nodes.length }],
        'autopilot:canvas:index',
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, legacyBoard);
}

async function readLegacyCanvas(page, legacyId) {
  return page.evaluate(async (id) => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('academic-autopilot');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const res = await new Promise((resolve, reject) => {
      const tx = db.transaction(['infinite_canvas'], 'readonly');
      const store = tx.objectStore('infinite_canvas');
      const rBoard = store.get(`autopilot:canvas:board:${id}`);
      const rIndex = store.get('autopilot:canvas:index');
      tx.oncomplete = () => resolve({ board: rBoard.result ?? null, index: rIndex.result ?? null });
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return res;
  }, legacyId);
}

async function readV2CanvasForAccount(page, userId) {
  return page.evaluate(async (uid) => {
    const prefix = `${encodeURIComponent(String(uid))}::`;
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('academic-autopilot-canvas-v2');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (!db.objectStoreNames.contains('infinite_canvas')) {
      db.close();
      return { keys: [], index: [], boards: {} };
    }
    const res = await new Promise((resolve, reject) => {
      const tx = db.transaction(['infinite_canvas'], 'readonly');
      const store = tx.objectStore('infinite_canvas');
      const rKeys = store.getAllKeys();
      rKeys.onsuccess = () => {
        const scopedKeys = rKeys.result.filter((k) => String(k).startsWith(prefix));
        const values = {};
        let pending = scopedKeys.length;
        if (pending === 0) {
          resolve({ keys: [], index: [], boards: {} });
          return;
        }
        scopedKeys.forEach((k) => {
          const req = store.get(k);
          req.onsuccess = () => {
            values[String(k)] = req.result;
            pending -= 1;
            if (pending === 0) {
              const indexKey = `${prefix}autopilot:canvas:index`;
              const boards = {};
              for (const [key, val] of Object.entries(values)) {
                if (key !== indexKey) boards[key] = val;
              }
              resolve({
                keys: scopedKeys.map(String),
                index: Array.isArray(values[indexKey]) ? values[indexKey] : [],
                boards,
              });
            }
          };
          req.onerror = () => reject(req.error);
        });
      };
      rKeys.onerror = () => reject(rKeys.error);
    });
    db.close();
    return res;
  }, userId);
}

async function verifyCanvasIsolation(browser, { WEB, request }) {
  const password = 'SyntheticCanvasIso2026!';
  const ts = Date.now();
  async function createAccount(tag) {
    const email = `canvas-iso-${tag}-${ts}@example.com`;
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email,
      password,
      full_name: `Estudiante Pizarra ${tag}`,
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
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(() => {
    window.__unhandledRejections = [];
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event.reason;
      window.__unhandledRejections.push(
        reason instanceof Error ? reason.message : String(reason),
      );
    });
  });

  async function loginViaUi(email) {
    if (!page.url().includes('/login')) {
      await page.goto(WEB + '/login', { waitUntil: 'networkidle', timeout: 60000 });
    }
    await page.locator('input[type=email]').waitFor({ timeout: 30000 });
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

  async function openCanvasTab() {
    await page.goto(WEB + '/documents', { waitUntil: 'load', timeout: 60000 });
    await page.getByRole('tab', { name: /Pizarras/ }).click();
    await page.getByRole('heading', { name: 'Pizarras infinitas' }).waitFor();
  }

  const legacyBoard = {
    id: 'legacy-canvas-board-001',
    name: 'Pizarra antigua secreta sin dueño',
    updatedAt: 1700000000000,
    nodes: [
      {
        id: 'legacy-node-1',
        type: 'note',
        position: { x: 40, y: 40 },
        data: { label: 'Contenido legado intacto' },
      },
    ],
    edges: [],
  };

  try {
    // 1. Sembrar datos antiguos sin propietario en la BD previa `academic-autopilot`.
    await page.goto(WEB + '/login', { waitUntil: 'networkidle' });
    await seedLegacyCanvas(page, legacyBoard);

    // 2. Cuenta A: verificar aviso neutro de datos antiguos sin exponer su título ni asignarlos.
    await loginViaUi(accA.email);
    await openCanvasTab();
    const legacyNotice = page.locator('[data-legacy-canvas-notice]');
    await legacyNotice.waitFor();
    const bodyTextA = await page.locator('body').innerText();
    assert.ok(!bodyTextA.includes(legacyBoard.name), 'Legacy board title must never leak to Account A');
    assert.equal(await page.getByRole('button', { name: 'Abrir pizarra', exact: true }).count(), 0);

    // 3. Cuenta A: crear pizarra, editar nombre, nota, añadir imagen, conectar y guardar.
    await page.getByRole('button', { name: 'Nueva pizarra', exact: true }).click();
    const nameInput = page.getByLabel('Nombre de la pizarra');
    await nameInput.waitFor();
    await nameInput.fill('Pizarra privada A');
    const firstTextarea = page.locator('[data-canvas-node="note"] textarea').first();
    await firstTextarea.fill('Nota confidencial de A');
    await page.getByRole('button', { name: 'Nota', exact: true }).click();
    assert.equal(await page.locator('[data-canvas-node="note"]').count(), 2);

    // Separar la segunda nota arrastrándola y conectar ambas notas mediante sus tiradores.
    const secondDragHandle = page.locator('[data-canvas-drag="note"]').nth(1);
    const dragBox = await secondDragHandle.boundingBox();
    assert.ok(dragBox, 'Second note drag handle must be visible');
    await page.mouse.move(dragBox.x + dragBox.width / 2, dragBox.y + dragBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(dragBox.x + dragBox.width / 2 + 260, dragBox.y + dragBox.height / 2 + 120, { steps: 10 });
    await page.mouse.up();

    const sourceHandle = page.locator('[data-canvas-node="note"]').first().locator('.react-flow__handle.source');
    const targetHandle = page.locator('[data-canvas-node="note"]').nth(1).locator('.react-flow__handle.target');
    // En un lienzo ampliado, soltar la nota puede dejar el tirador fuera del área visible.
    await page.getByRole('button', { name: 'Centrar la pizarra' }).click();
    for (const handle of [sourceHandle, targetHandle]) {
      await handle.click({ trial: true });
    }
    await sourceHandle.dragTo(targetHandle);
    await page.locator('.react-flow__edge').first().waitFor();

    // Eliminar desde el botón debe quitar también la flecha en IndexedDB.
    await secondDragHandle.click();
    await page.getByRole('button', { name: 'Eliminar lo seleccionado' }).click();
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Guardado', { exact: true }).waitFor();
    const afterRemoval = await readV2CanvasForAccount(page, accA.user.id);
    const remaining = Object.values(afterRemoval.boards)[0];
    assert.equal(remaining.nodes.length, 1);
    assert.equal(remaining.edges.length, 0, 'No deben persistir flechas huérfanas');
    await page.getByRole('button', { name: 'Deshacer eliminación' }).click();
    await secondDragHandle.waitFor();
    await page.locator('.react-flow__edge').first().waitFor();

    // Subir imagen sintética al lienzo.
    const fileInput = page.locator('input[type="file"][accept="image/*"]');
    await fileInput.setInputFiles({
      name: 'pixel.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
    await page.locator('[data-canvas-node="image"] img').waitFor();

    // Guardar explícitamente y comprobar persistencia en v2.
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Guardado', { exact: true }).waitFor();

    // Añadir una segunda pizarra y eliminarla para validar ciclo completo CRUD.
    await page.getByRole('button', { name: 'Pizarras', exact: true }).click();
    await page.getByText('Pizarra privada A').waitFor();
    await page.getByRole('button', { name: 'Nueva pizarra', exact: true }).click();
    await nameInput.waitFor();
    await nameInput.fill('Pizarra temporal A');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Guardado', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Pizarras', exact: true }).click();
    await page.getByText('Pizarra temporal A').waitFor();

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Eliminar Pizarra temporal A', exact: true }).click();
    await page.waitForFunction(() => !document.body.innerText.includes('Pizarra temporal A'));
    await page.getByText('Pizarra privada A').waitFor();

    async function purgeBoard(name, expectFailure = false) {
      await page.getByRole('button', { name: 'Mis materiales y favoritos' }).click();
      const panel = page.getByRole('dialog', { name: 'Mi espacio' });
      await panel.getByRole('button', { name: 'Papelera' }).click();
      const check = panel.getByLabel('Seleccionar ' + name, { exact: true });
      await check.check();
      page.once('dialog', dialog => dialog.accept());
      await panel.getByRole('button', { name: 'Eliminar definitivamente' }).click();
      if (expectFailure) {
        await panel.getByRole('status').filter({ hasText: /Falló 1 elemento/ }).waitFor();
        await check.waitFor();
        await panel.getByRole('button', { name: 'Restaurar', exact: true }).click();
      }
      await check.waitFor({ state: 'detached' });
      await panel.getByRole('status').filter({ hasText: /1 elemento procesado/ }).waitFor();
      await panel.getByRole('button', { name: 'Papelera', disabled: false }).waitFor();
      await panel.getByRole('button', { name: 'Cerrar panel' }).click();
      await panel.waitFor({ state: 'hidden' });
      if (expectFailure) await page.getByText(name, { exact: true }).waitFor();
    }
    await purgeBoard('Pizarra temporal A');
    const dataABeforeAutosave = await readV2CanvasForAccount(page, accA.user.id);
    assert.equal(dataABeforeAutosave.index.length, 1);
    const boardIdA = dataABeforeAutosave.index[0].id;
    const storedBoardA = dataABeforeAutosave.boards[
      `${encodeURIComponent(String(accA.user.id))}::autopilot:canvas:board:${boardIdA}`
    ];
    assert.ok(storedBoardA, 'Board A must be stored under Account A scoped key');
    assert.equal(storedBoardA.nodes.filter((n) => n.type === 'image').length, 1);
    assert.equal(storedBoardA.edges.length, 1, 'Connection edge must be persisted under Account A');

    // 4. Cambio de sesión DURANTE guardado automático pendiente (antes de 900 ms).
    await page.getByRole('button', { name: 'Abrir pizarra', exact: true }).click();
    await nameInput.waitFor();
    await nameInput.fill('Pizarra privada A autosave');
    await page.getByText('Guardando…', { exact: true }).waitFor();
    // Cerrar sesión inmediatamente sin esperar al debounce de 900 ms.
    await logoutViaUi();

    // 5. Cuenta B en el mismo perfil: no ve pizarras de A ni puede abrirlas con ID conocido.
    await loginViaUi(accB.email);
    await openCanvasTab();
    await legacyNotice.waitFor();
    const bodyTextB = await page.locator('body').innerText();
    assert.ok(!bodyTextB.includes('Pizarra privada A'), 'Account B must never see Account A boards');
    assert.ok(!bodyTextB.includes(legacyBoard.name), 'Account B must never see legacy board title');
    assert.equal(await page.getByRole('button', { name: 'Abrir pizarra', exact: true }).count(), 0);

    // Simular intento de acceso de Cuenta B usando el identificador conocido de Cuenta A.
    await page.evaluate(async ({ uidB, knownIdA }) => {
      const prefix = `${encodeURIComponent(String(uidB))}::`;
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('academic-autopilot-canvas-v2');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['infinite_canvas'], 'readwrite');
        tx.objectStore('infinite_canvas').put(
          [{ id: knownIdA, name: 'Intento ID ajeno', updatedAt: Date.now(), nodeCount: 1 }],
          `${prefix}autopilot:canvas:index`,
        );
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }, { uidB: accB.user.id, knownIdA: boardIdA });

    await openCanvasTab();
    await page.getByText('Intento ID ajeno').waitFor();
    await page.getByRole('button', { name: 'Abrir pizarra', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: /no existe o no pertenece/ }).waitFor();
    assert.equal(await nameInput.count(), 0, 'Account B must never open Account A board by known ID');

    // Limpiar índice de prueba de Cuenta B y crear pizarra propia de B.
    await page.evaluate(async (uidB) => {
      const prefix = `${encodeURIComponent(String(uidB))}::`;
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('academic-autopilot-canvas-v2');
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['infinite_canvas'], 'readwrite');
        tx.objectStore('infinite_canvas').put([], `${prefix}autopilot:canvas:index`);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    }, accB.user.id);

    await openCanvasTab();
    await page.getByRole('button', { name: 'Nueva pizarra', exact: true }).click();
    await nameInput.waitFor();
    await nameInput.fill('Pizarra propia B');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Guardado', { exact: true }).waitFor();

    // 6. Fallo de IndexedDB al guardar: debe mostrar error visible y NO perder cambios al salir.
    await page.evaluate(() => {
      window.__origIdbPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function () {
        throw new DOMException('Cuota excedida simulada', 'QuotaExceededError');
      };
    });
    await nameInput.fill('Pizarra B con fallo IDB');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.locator('[data-canvas-save-error]').waitFor();
    // Intentar salir con fallo activo: el editor debe permanecer abierto sin perder la edición.
    await page.getByRole('button', { name: 'Pizarras', exact: true }).click();
    await page.getByText('Error al guardar', { exact: true }).waitFor();
    await page.locator('[data-canvas-save-error]').waitFor();
    assert.equal(await nameInput.inputValue(), 'Pizarra B con fallo IDB');

    // Restaurar IndexedDB y reintentar guardado.
    await page.evaluate(() => {
      if (window.__origIdbPut) {
        IDBObjectStore.prototype.put = window.__origIdbPut;
        delete window.__origIdbPut;
      }
    });
    await page.getByRole('button', { name: 'Reintentar', exact: true }).click();
    await page.getByText('Guardado', { exact: true }).waitFor();
    assert.equal(await page.locator('[data-canvas-save-error]').count(), 0);
    await page.getByRole('button', { name: 'Pizarras', exact: true }).click();
    await page.getByText('Pizarra B con fallo IDB').waitFor();

    // 6b. Atomicidad en IndexedDB: un fallo al actualizar el índice durante creación,
    // guardado o eliminación debe abortar la transacción completa sin dejar huérfanos
    // ni índices inconsistentes, y sin provocar unhandledrejection en enqueueAccountWrite.
    const installIndexWriteFailure = () =>
      page.evaluate(() => {
        window.__origIdbPutIndex = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value, key) {
          if (String(key).includes('autopilot:canvas:index')) {
            throw new DOMException('Fallo atómico de índice simulado', 'QuotaExceededError');
          }
          return window.__origIdbPutIndex.call(this, value, key);
        };
      });
    const restoreIndexWriteFailure = () =>
      page.evaluate(() => {
        if (window.__origIdbPutIndex) {
          IDBObjectStore.prototype.put = window.__origIdbPutIndex;
          delete window.__origIdbPutIndex;
        }
      });

    // 6b.1 Creación fallida en el índice -> sin registro huérfano en v2.
    await installIndexWriteFailure();
    await page.getByRole('button', { name: 'Nueva pizarra', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: /No se pudo crear la pizarra/ }).waitFor();
    await restoreIndexWriteFailure();
    const afterFailedCreateB = await readV2CanvasForAccount(page, accB.user.id);
    assert.equal(afterFailedCreateB.index.length, 1, 'Failed create must not alter index');
    assert.equal(
      Object.keys(afterFailedCreateB.boards).length,
      1,
      'Failed create must not leave an orphan board record in IndexedDB',
    );
    const boardIdB = afterFailedCreateB.index[0].id;
    const boardKeyB = `${encodeURIComponent(String(accB.user.id))}::autopilot:canvas:board:${boardIdB}`;

    // 6b.2 Guardado fallido en el índice -> rollback completo del tablero e índice.
    await page.getByRole('button', { name: 'Abrir pizarra', exact: true }).click();
    await nameInput.waitFor();
    await installIndexWriteFailure();
    await nameInput.fill('Pizarra B fallo parcial');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.locator('[data-canvas-save-error]').waitFor();
    await restoreIndexWriteFailure();
    const afterFailedSaveB = await readV2CanvasForAccount(page, accB.user.id);
    assert.equal(
      afterFailedSaveB.index[0].name,
      'Pizarra B con fallo IDB',
      'Failed save must keep previous index name',
    );
    assert.equal(
      afterFailedSaveB.boards[boardKeyB]?.name,
      'Pizarra B con fallo IDB',
      'Failed save must roll back board record atomically',
    );
    await page.getByRole('button', { name: 'Salir sin guardar', exact: true }).click();
    await page.getByText('Pizarra B con fallo IDB').waitFor();

    // 6b.3 Eliminación fallida en el índice -> rollback completo (el tablero no se borra).
    await installIndexWriteFailure();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Eliminar Pizarra B con fallo IDB', exact: true }).click();
    await purgeBoard('Pizarra B con fallo IDB', true);
    await restoreIndexWriteFailure();
    const afterFailedDeleteB = await readV2CanvasForAccount(page, accB.user.id);
    assert.equal(afterFailedDeleteB.index.length, 1, 'Failed delete must keep index entry');
    assert.equal(
      Object.keys(afterFailedDeleteB.boards).length,
      1,
      'Failed delete must roll back board removal atomically',
    );
    assert.equal(afterFailedDeleteB.boards[boardKeyB]?.name, 'Pizarra B con fallo IDB');

    // 6b.4 Indisponibilidad de transacción atómica -> rechaza creación, guardado y borrado
    // antes de modificar el tablero o su índice (sin fallback no atómico).
    const installTxUnavailable = () =>
      page.evaluate(() => {
        window.__origIdbTransaction = IDBDatabase.prototype.transaction;
        IDBDatabase.prototype.transaction = function (storeNames, mode) {
          if (mode === 'readwrite') {
            throw new DOMException('Transacción atómica no disponible', 'InvalidStateError');
          }
          return window.__origIdbTransaction.call(this, storeNames, mode);
        };
      });
    const restoreTxUnavailable = () =>
      page.evaluate(() => {
        if (window.__origIdbTransaction) {
          IDBDatabase.prototype.transaction = window.__origIdbTransaction;
          delete window.__origIdbTransaction;
        }
      });

    await installTxUnavailable();
    await page.getByRole('button', { name: 'Nueva pizarra', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: /No se pudo crear la pizarra/ }).waitFor();
    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Eliminar Pizarra B con fallo IDB', exact: true }).click();
    await purgeBoard('Pizarra B con fallo IDB', true);
    // La lectura sigue funcionando aunque las escrituras atómicas no estén disponibles.
    await page.getByRole('button', { name: 'Abrir pizarra', exact: true }).click();
    await nameInput.waitFor();
    await nameInput.fill('Pizarra B sin transacción');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.locator('[data-canvas-save-error]').waitFor();
    await restoreTxUnavailable();

    const afterTxUnavailableB = await readV2CanvasForAccount(page, accB.user.id);
    assert.equal(afterTxUnavailableB.index.length, 1, 'Unavailable tx must not change index');
    assert.equal(Object.keys(afterTxUnavailableB.boards).length, 1, 'Unavailable tx must not add/remove boards');
    assert.equal(afterTxUnavailableB.index[0].name, 'Pizarra B con fallo IDB');
    assert.equal(afterTxUnavailableB.boards[boardKeyB]?.name, 'Pizarra B con fallo IDB');
    await page.getByRole('button', { name: 'Salir sin guardar', exact: true }).click();
    await page.getByText('Pizarra B con fallo IDB').waitFor();

    const unhandledAfterFaults = await page.evaluate(() => window.__unhandledRejections || []);
    assert.deepEqual(
      unhandledAfterFaults,
      [],
      `Expected zero unhandled rejections after IDB faults, got: ${unhandledAfterFaults.join('; ')}`,
    );

    // 7. Regresar a Cuenta A: comprobar que el autosave pendiente se guardó en A y B no aparece.
    await logoutViaUi();
    await loginViaUi(accA.email);
    await openCanvasTab();
    await page.getByText('Pizarra privada A autosave').waitFor();
    const bodyTextAReturn = await page.locator('body').innerText();
    assert.ok(!bodyTextAReturn.includes('Pizarra B con fallo IDB'), 'Account A must never see Account B boards');
    await page.getByRole('button', { name: 'Abrir pizarra', exact: true }).click();
    await nameInput.waitFor();
    assert.equal(await nameInput.inputValue(), 'Pizarra privada A autosave');
    assert.equal(await page.locator('[data-canvas-node="note"] textarea').first().inputValue(), 'Nota confidencial de A');
    await page.locator('[data-canvas-node="image"] img').waitFor();
    await page.locator('.react-flow__edge').first().waitFor();

    // 8. Verificar que los registros antiguos en `academic-autopilot` siguen íntegros.
    const legacyAfter = await readLegacyCanvas(page, legacyBoard.id);
    assert.deepEqual(legacyAfter.board, legacyBoard, 'Legacy board must remain completely intact');
    assert.equal(legacyAfter.index.length, 1);
    assert.equal(legacyAfter.index[0].id, legacyBoard.id);

    // 9. Verificar fallo de lectura de IndexedDB al cargar la lista (renderiza error visible).
    await page.addInitScript(() => {
      if (sessionStorage.getItem('__fail_canvas_idb_read') === '1') {
        const origGet = IDBObjectStore.prototype.get;
        IDBObjectStore.prototype.get = function (key) {
          if (String(key).includes('autopilot:canvas:index')) {
            throw new DOMException('Fallo de lectura simulado', 'UnknownError');
          }
          return origGet.call(this, key);
        };
      }
    });
    await page.evaluate(() => sessionStorage.setItem('__fail_canvas_idb_read', '1'));
    await openCanvasTab();
    await page.getByRole('alert').filter({ hasText: /No se pudieron leer las pizarras guardadas/ }).waitFor();
    await page.evaluate(() => sessionStorage.removeItem('__fail_canvas_idb_read'));

    const unexpectedErrors = pageErrors.filter(
      (msg) => !msg.includes('Cuota excedida simulada') && !msg.includes('Fallo de lectura simulado'),
    );
    assert.deepEqual(unexpectedErrors, [], `Unexpected page errors: ${unexpectedErrors.join('; ')}`);
  } finally {
    await context.close();
  }
}

module.exports = { verifyDocumentsCanvas, verifyCanvasIsolation };
