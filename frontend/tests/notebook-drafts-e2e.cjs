const assert = require('node:assert/strict');

async function verifyNotebookDrafts(browser, { WEB, request }) {
  const password = 'SyntheticNotebook123';
  async function account(name) {
    const email = `draft-${name}-${Date.now()}@example.com`;
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email, password, full_name: name,
    });
    return { email, token, user: await request('/auth/me', token) };
  }

  const owner = await account('duena');
  const peer = await account('companera');
  const group = await request('/classes', owner.token, 'POST', { name: 'Aula de borradores' });
  await request('/classes/join', peer.token, 'POST', { code: group.code });
  const notebook = await request('/notebooks', owner.token, 'POST', {
    title: 'Apunte compartido', content: 'Contenido del servidor',
  });
  await request('/notebooks', peer.token, 'POST', {
    title: 'Apunte de la compañera', content: 'Contenido de la segunda cuenta',
  });
  const path = '/notebooks/' + notebook.id;
  await request(path + '/share', owner.token, 'PUT', { class_id: group.id, permission: 'edit' });

  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  let blockServerSave = true;
  let dropSaveResponse = false;
  let patchCount = 0;
  await context.route('**/api/v1/notebooks/' + notebook.id, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    patchCount++;
    if (blockServerSave) {
      return route.fulfill({ status: 503, json: { detail: 'Desconexión sintética' } });
    }
    if (!dropSaveResponse) return route.continue();

    dropSaveResponse = false;
    const upstream = await route.fetch();
    assert.ok(upstream.ok(), 'El servidor confirma la escritura antes de perder la respuesta');
    await route.abort();
  });
  await context.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (window.failNotebookStorage && this.name === 'pending') {
        throw new DOMException('Cuota sintética', 'QuotaExceededError');
      }
      return put.apply(this, args);
    };
  });

  async function openNotebook(content) {
    await page.goto(WEB + '/notebooks');
    const editor = page.getByPlaceholder(/Escribe aquí tus apuntes/);
    await editor.waitFor();
    await page.waitForFunction((value) => {
      const field = document.querySelector('textarea');
      return field && !field.readOnly && field.value === value;
    }, content);
    return editor;
  }

  async function logout() {
    await page.getByRole('button', { name: 'Cerrar sesión', exact: true }).click();
    await page.waitForURL('**/login');
  }

  async function login(account) {
    await page.locator('input[type=email]').fill(account.email);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.waitForURL(WEB + '/');
  }

  async function serverContent() {
    const notebooks = await request('/notebooks', owner.token);
    return notebooks.find((item) => item.id === notebook.id).content;
  }

  async function readDraftStore(dbName, storeName, key, legacyContent) {
    return page.evaluate(({ dbName, storeName, key, legacyContent }) => new Promise((resolve, reject) => {
      const request = indexedDB.open(dbName, 1);
      request.onupgradeneeded = () => {
        if (legacyContent) {
          request.result.createObjectStore('responses', { keyPath: 'path' });
          request.result.createObjectStore(storeName, { keyPath: 'id' });
        }
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.close();
          resolve(null);
          return;
        }
        const tx = db.transaction(storeName, legacyContent ? 'readwrite' : 'readonly');
        const store = tx.objectStore(storeName);
        if (legacyContent) store.put({ id: key, title: 'Legado', content: legacyContent });
        const get = store.get(key);
        tx.onerror = () => reject(tx.error);
        tx.oncomplete = () => { db.close(); resolve(get.result?.content ?? null); };
      };
    }), { dbName, storeName, key, legacyContent });
  }

  try {
    await page.goto(WEB + '/login');
    await page.evaluate(({ token, user }) => {
      localStorage.setItem('autopilot_token', token);
      localStorage.setItem('autopilot_user', JSON.stringify(user));
      localStorage.setItem('hasCompletedOnboarding_v1', 'true');
    }, owner);

    const legacy = 'academic-autopilot-local';
    const current = 'academic-autopilot-notebook-drafts';
    const key = [owner.user.id, notebook.id];
    await readDraftStore(legacy, 'drafts', notebook.id, 'Borrador antiguo sin dueño');
    let editor = await openNotebook('Contenido del servidor');
    await page.evaluate(() => { window.failNotebookStorage = true; });
    await editor.fill('Edición sin espacio');
    await page.getByText('No se pudo guardar en este dispositivo. Los cambios siguen abiertos. Vuelve a intentar guardarlos.').waitFor();
    assert.equal(await editor.inputValue(), 'Edición sin espacio');
    assert.equal(await page.getByText(/Guardado en este dispositivo/).count(), 0);
    assert.equal(await readDraftStore(current, 'pending', key), null);
    assert.equal(await serverContent(), 'Contenido del servidor');

    await page.evaluate(() => { window.failNotebookStorage = false; });
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText(/Guardado en este dispositivo/).waitFor();
    assert.equal(await readDraftStore(current, 'pending', key), 'Edición sin espacio');

    // Cerrar sesión antes de que venza el autoguardado del nuevo texto.
    await editor.fill('Última edición de la dueña');
    await logout();
    await login(peer);
    editor = await openNotebook('Contenido de la segunda cuenta');
    assert.equal(await page.getByText(/Recuperados cambios/).count(), 0);
    assert.equal(await readDraftStore(current, 'pending', [peer.user.id, notebook.id]), null);
    assert.equal(await readDraftStore(legacy, 'drafts', notebook.id), 'Borrador antiguo sin dueño');

    await logout();
    await login(owner);
    editor = await openNotebook('Última edición de la dueña');
    await page.getByText(/Recuperados cambios/).waitFor();
    blockServerSave = false;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.getByText(/Guardado a las/).waitFor();
    assert.equal(await serverContent(), 'Última edición de la dueña');
    await page.waitForFunction(async ({ current, key }) => {
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open(current, 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      return new Promise((resolve) => {
        const result = db.transaction('pending').objectStore('pending').get(key);
        result.onsuccess = () => { db.close(); resolve(!result.result); };
      });
    }, { current, key });
    await openNotebook('Última edición de la dueña');

    const beforeLostResponse = patchCount;
    dropSaveResponse = true;
    await editor.fill('Edición aplicada antes de perder la respuesta');
    await page.getByText(/Guardado en este dispositivo/).waitFor();
    assert.equal(await serverContent(), 'Edición aplicada antes de perder la respuesta');
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.getByText(/Guardado a las/).waitFor();
    assert.equal(patchCount, beforeLostResponse + 1, 'El reintento reconoce la escritura ya aplicada');

    // Una edición remota posterior no se sobrescribe al abrir un borrador local.
    blockServerSave = true;
    await editor.fill('Edición local en conflicto');
    await page.getByText(/Guardado en este dispositivo/).waitFor();
    await request(path, peer.token, 'PATCH', { content: 'Edición remota posterior' });
    blockServerSave = false;
    await openNotebook('Edición local en conflicto');
    await page.getByText(/El cuaderno cambió en el servidor/).waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    assert.equal(await serverContent(), 'Edición remota posterior');
    assert.equal(await readDraftStore(current, 'pending', key), 'Edición local en conflicto');

    page.once('dialog', (dialog) => dialog.dismiss());
    await page.getByRole('button', { name: 'Sincronizar', exact: true }).click();
    assert.equal(await serverContent(), 'Edición remota posterior');
  } finally {
    await context.close();
  }
}

module.exports = { verifyNotebookDrafts };
