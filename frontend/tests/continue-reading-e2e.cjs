const assert = require('node:assert/strict');

function pdf(label, pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>'];
  const kids = [];
  for (let i = 0; i < pages; i += 1) kids.push(`${3 + i * 2} 0 R`);
  objects.push(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`);
  for (let i = 0; i < pages; i += 1) {
    const text = `BT /F1 18 Tf 54 720 Td (${label} pagina ${i + 1}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${3 + pages * 2} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`);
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
  for (let i = 1; i < offsets.length; i += 1) out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// Operaciones directas sobre IndexedDB (mismo almacén aislado por cuenta que local-library.ts).
const dbGet = (page, store, id) => page.evaluate(({ store, id }) => new Promise((resolve, reject) => {
  const user = JSON.parse(localStorage.getItem('autopilot_user') || 'null');
  const scopedKey = `${encodeURIComponent(String(user?.id || ''))}::${id}`;
  const open = indexedDB.open('academic-autopilot-library-v2');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const req = open.result.transaction(store, 'readonly').objectStore(store).get(scopedKey);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  };
}), { store, id });

const dbMutate = (page, store, id, patch) => page.evaluate(({ store, id, patch }) => new Promise((resolve, reject) => {
  const user = JSON.parse(localStorage.getItem('autopilot_user') || 'null');
  const scopedKey = `${encodeURIComponent(String(user?.id || ''))}::${id}`;
  const open = indexedDB.open('academic-autopilot-library-v2');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const tx = open.result.transaction(store, 'readwrite');
    const os = tx.objectStore(store);
    if (patch === null) os.delete(scopedKey);
    else {
      const req = os.get(scopedKey);
      req.onsuccess = () => os.put({ ...req.result, ...patch }, scopedKey);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  };
}), { store, id, patch });

async function verifyContinueReading(browser, { WEB, request }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: `continue-${Date.now()}@example.com`, password: 'ContinueTest2026', full_name: 'Lectura continua',
  });
  const user = await request('/auth/me', token);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(({ token, user }) => {
    localStorage.setItem('autopilot_token', token);
    localStorage.setItem('autopilot_user', JSON.stringify(user));
    localStorage.setItem('hasCompletedOnboarding_v1', 'true');
  }, { token, user });

  const bookLink = (id) => page.locator(`a[href="/library/${id}"]`);
  const libraryLink = () => page.locator('a[href="/library"]:visible').first();
  const pageInput = () => page.locator('input[aria-label="Ir a la página"]');
  const importBook = async (name, pages) => {
    await page.goto(WEB + '/library');
    await page.locator('input[type=file]').setInputFiles({ name: name + '.pdf', mimeType: 'application/pdf', buffer: pdf(name, pages) });
    const link = page.locator('a[href^="/library/"]:visible').filter({ hasText: name }).first();
    await link.waitFor({ timeout: 45000 });
    return (await link.getAttribute('href')).split('/').at(-1);
  };
  const openReader = async (id) => {
    await page.goto(WEB + '/library/' + id);
    await page.locator('.pdf-reader-pages [data-page="1"] canvas').waitFor({ timeout: 45000 });
    await page.waitForTimeout(800);
  };
  try {
    // Biblioteca vacía: acceso genérico, sin enlaces a libros.
    await page.goto(WEB + '/');
    await libraryLink().waitFor({ timeout: 30000 });

    // Importado pero no abierto: no cuenta como leído y no se inventa fecha.
    const a = await importBook('Libro Alfa', 3);
    await page.goto(WEB + '/');
    await page.getByText('Continuar leyendo').first().waitFor({ timeout: 30000 });
    assert.equal(await bookLink(a).count(), 0, 'Un PDF no abierto no aparece');
    const imported = await dbGet(page, 'library_books', a);
    assert.equal(imported.lastOpenedAt, undefined);

    // Abierto en la primera página: se registra sin tocar updatedAt.
    await openReader(a);
    const opened = await dbGet(page, 'library_books', a);
    assert.ok(opened.lastOpenedAt > 0, 'Apertura en primera página registrada');
    assert.equal(opened.updatedAt, imported.updatedAt, 'Abrir no cambia updatedAt');
    await page.goto(WEB + '/');
    await bookLink(a).waitFor({ timeout: 30000 });
    assert.match(await bookLink(a).innerText(), /Libro Alfa[\s\S]*Página 1[\s\S]*0%/);

    // Varios libros consecutivos: el último leído gana y conserva su página.
    const b = await importBook('Libro Beta', 10);
    await openReader(b);
    await pageInput().fill('4');
    await pageInput().press('Enter');
    await page.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '4');
    await page.waitForTimeout(1200);
    await page.goto(WEB + '/');
    await bookLink(b).waitFor({ timeout: 30000 });
    assert.match(await bookLink(b).innerText(), /Libro Beta[\s\S]*Página 4[\s\S]*40%/);
    assert.equal(await bookLink(a).count(), 0);
    await page.reload();
    await bookLink(b).waitFor({ timeout: 30000 });
    await bookLink(b).click();
    await page.waitForFunction(() => document.querySelector('input[aria-label="Ir a la página"]')?.value === '4', null, { timeout: 45000 });

    // Una modificación reciente no equivale a lectura reciente.
    await dbMutate(page, 'library_books', a, { updatedAt: Date.now() + 100000 });

    // Metadatos sin archivo: sin enlace inválido; se muestra otro libro válido.
    await dbMutate(page, 'library_files', b, null);
    await page.goto(WEB + '/');
    await bookLink(a).waitFor({ timeout: 30000 });
    assert.equal(await bookLink(b).count(), 0, 'Sin archivo no hay enlace');

    // Eliminación de los libros: vuelve el acceso a Biblioteca.
    await dbMutate(page, 'library_books', a, null);
    await dbMutate(page, 'library_books', b, null);
    await page.goto(WEB + '/');
    await libraryLink().waitFor({ timeout: 30000 });
    assert.equal(await page.locator('a[href^="/library/"]').count(), 0, 'No quedan enlaces inválidos');

    assert.deepEqual(errors, [], 'Sin errores de página');
  } finally {
    await context.close();
  }
}

module.exports = { verifyContinueReading };
