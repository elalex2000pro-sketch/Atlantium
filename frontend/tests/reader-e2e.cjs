const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

function studyPdf(pageCount) {
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  const pageId = (page) => 7 + (page - 1) * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>',
    '<< /Type /Pages /Count ' + pageCount + ' /Kids [' +
      Array.from({ length: pageCount }, (_, index) => pageId(index + 1) + ' 0 R').join(' ') + '] >>',
    font,
    '<< /Type /Outlines /First 5 0 R /Last 5 0 R /Count 1 >>',
    '<< /Title (Lectura guiada) /Parent 4 0 R /Dest [' + pageId(2) + ' 0 R /Fit] >>',
    '<< /Type /Annot /Subtype /Link /Rect [45 530 240 550] /Border [0 0 0] /A << /S /URI /URI (https://example.com/) >> >>',
  ];
  for (let page = 1; page <= pageCount; page += 1) {
    const topic = page === pageCount ? 'Soluciones del capítulo' : 'Membranas celulares';
    const findMe = page === pageCount ? 'Referencia final Halora' : 'Guía de lectura';
    const body = [
      'BT /F1 11 Tf 0.19 0.39 0.64 rg 45 784 Td (BIOLOGÍA / CAPÍTULO ' + page + ') Tj ET',
      'BT /F1 31 Tf 0.1 0.15 0.23 rg 45 735 Td (' + topic + ') Tj ET',
      'BT /F1 13 Tf 0.18 0.25 0.36 rg 45 697 Td (' + findMe + ') Tj',
      '0 -31 Td (La membrana separa el interior de la célula de su entorno.) Tj',
      '0 -20 Td (Los fosfolípidos forman una bicapa con cabezas hidrófilas) Tj',
      '0 -20 Td (y colas que se orientan hacia el interior.) Tj ET',
      '0.15 0.41 0.78 rg 45 590 42 17 re f',
      'BT /F1 11 Tf 0.18 0.34 0.57 rg 96 594 Td (Modelo de la bicapa lipídica) Tj ET',
      '0.89 0.93 0.96 rg 45 425 505 133 re f',
      '0.33 0.54 0.68 rg 80 466 435 51 re f',
      '0.71 0.83 0.74 rg 80 493 435 7 re f',
      'BT /F1 11 Tf 0.15 0.22 0.31 rg 45 399 Td (Figura 1. La bicapa regula el intercambio de sustancias.) Tj ET',
      'BT /F1 17 Tf 0.1 0.15 0.23 rg 45 348 Td (Transporte a través de la membrana) Tj ET',
      'BT /F1 13 Tf 0.18 0.25 0.36 rg 45 314 Td (La difusión pasiva sigue el gradiente de concentración.) Tj',
      '0 -20 Td (El transporte activo consume energía para mover moléculas) Tj',
      '0 -20 Td (en contra de ese gradiente.) Tj ET',
    ].join('\n');
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (pageId(page) + 1) + ' 0 R' + (page === 1 ? ' /Annots [6 0 R]' : '') + ' >>',
      '<< /Length ' + Buffer.byteLength(body, 'latin1') + ' >>\nstream\n' + body + '\nendstream',
    );
  }
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((value, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += (index + 1) + ' 0 obj\n' + value + '\nendobj\n';
  });
  const start = Buffer.byteLength(pdf, 'latin1');
  pdf += 'xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' +
    offsets.slice(1).map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + start + '\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}

async function setup(page, web, token, user) {
  await page.addInitScript(({ token, user }) => {
    localStorage.setItem('autopilot_token', token);
    localStorage.setItem('autopilot_user', JSON.stringify(user));
    localStorage.setItem('hasCompletedOnboarding_v1', 'true');
    if (!localStorage.getItem('academic-autopilot-theme-v18')) {
      localStorage.setItem('academic-autopilot-theme-v18', 'light');
    }
  }, { token, user });
  await page.goto(web + '/library');
}

async function importBook(page, name, count) {
  await page.locator('input[type=file]').setInputFiles({
    name: name + '.pdf', mimeType: 'application/pdf', buffer: studyPdf(count),
  });
  const link = page.locator('a[href^="/library/"]:visible').filter({ hasText: name }).first();
  await link.waitFor({ timeout: 45000 });
  return link.getAttribute('href');
}

const pdfPage = (page, number) => page.locator('.pdf-reader-pages [data-page="' + number + '"]');
const pageField = (page) => page.getByRole('spinbutton', { name: 'Ir a la página' });
const sidebar = (page) => page.getByRole('complementary', { name: 'Panel del documento' });
const reader = (page) => page.getByRole('region', { name: 'Páginas del PDF' });
const undoButton = (page) => page.getByRole('button', { name: 'Deshacer subrayado', exact: true });
const readMarks = (page) => page.evaluate(() => {
  const user = JSON.parse(localStorage.getItem('autopilot_user') || 'null');
  const key = 'autopilot_reader_highlights_v2:' + encodeURIComponent(String(user?.id || ''));
  return JSON.parse(localStorage.getItem(key) || '{}');
});
const waitForPage = (page, number) => page.waitForFunction(
  (value) => document.querySelector('input[aria-label="Ir a la página"]')?.value === String(value), number,
);
async function goToPage(page, number) {
  await pageField(page).fill(String(number));
  await pageField(page).press('Enter');
  await pdfPage(page, number).locator('.textLayer').waitFor();
  await waitForPage(page, number);
}
const viewerHandles = (page) => reader(page).evaluate((region) => {
  window.readerDocument = region.querySelector('.react-pdf__Document');
  window.readerCanvas = region.querySelector('canvas');
});
async function assertSameDocument(page) {
  assert.ok(await reader(page).evaluate((region) =>
    window.readerDocument === region.querySelector('.react-pdf__Document'),
  ), 'No se remonta el documento');
  assert.ok(await reader(page).evaluate((region) =>
    window.readerCanvas === region.querySelector('canvas'),
  ), 'Los paneles y preferencias visuales conservan el lienzo');
}

async function waitForInk(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.pdf-reader-pages [data-page="1"] canvas');
    if (!canvas || canvas.width < 260) return false;
    const pixels = canvas.getContext('2d').getImageData(
      Math.floor(canvas.width * 65 / 595), Math.floor(canvas.height * (1 - 598 / 842)), 1, 1,
    ).data;
    return pixels[2] > 170 && pixels[0] < 60 && pixels[3] === 255;
  });
  return pdfPage(page, 1).locator('canvas').evaluate((canvas) => Array.from(canvas.getContext('2d').getImageData(
    Math.floor(canvas.width * 65 / 595), Math.floor(canvas.height * (1 - 598 / 842)), 1, 1,
  ).data));
}

async function verifyExplicitPageJump(page) {
  await goToPage(page, 2);
  await page.evaluate(() => window.releaseReaderTimers());
  await page.waitForFunction(() => {
    const currentPage = document.querySelector('.pdf-reader-pages [data-page="2"]');
    const nextPage = document.querySelector('.pdf-reader-pages [data-page="3"]');
    const readingLine = window.innerHeight * 0.35;
    return currentPage?.getBoundingClientRect().top <= readingLine &&
      nextPage?.getBoundingClientRect().top > readingLine;
  });
  assert.equal(await page.locator('[data-reader-tool="studio"]').count(), 0);
  await assertSameDocument(page);
}

async function verifyReaderDestinations(page, WEB, href) {
  const settleScroll = () => page.evaluate(() => new Promise(resolve => {
    window.dispatchEvent(new Event('scroll'));
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  const open = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.goto(WEB + href);
    await reader(page).locator('[data-page] canvas').first().waitFor();
    // Esperar al cálculo de la página visible, posterior a la restauración diferida.
    await page.waitForTimeout(650);
  };
  await open(320, 568);
  await page.getByRole('button', { name: 'Mostrar panel lateral' }).click();
  await sidebar(page).getByRole('button', { name: 'Índice', exact: true }).click();
  await sidebar(page).getByRole('button', { name: /Lectura guiada/ }).click();
  await sidebar(page).waitFor({ state: 'hidden' });
  await pdfPage(page, 2).locator('.textLayer').waitFor();
  await settleScroll();
  assert.equal(await pageField(page).inputValue(), '2', 'El índice respeta la altura de la cabecera');
  await page.getByRole('link', { name: 'Volver a la biblioteca' }).click();
  await page.waitForURL(WEB + '/library');
  await open(320, 568);
  assert.equal(await pageField(page).inputValue(), '2', 'El libro se reabre en el destino real');
  await open(735, 360);
  await goToPage(page, 5);
  await settleScroll();
  assert.equal(await pageField(page).inputValue(), '5', 'La barra no tapa el punto de lectura en horizontal');
  await open(320, 844);
  await goToPage(page, 8);
  await settleScroll();
  assert.equal(await pageField(page).inputValue(), '8', 'Se puede llegar a la última página en una pantalla alta');
  await open(320, 1180);
  await goToPage(page, 4);
  await goToPage(page, 7);
  await settleScroll();
  assert.equal(await pageField(page).inputValue(), '7', 'Con dos hojas completas al final se respeta la elegida');
  await page.getByRole('button', { name: 'Página siguiente', exact: true }).click();
  await settleScroll();
  assert.equal(await pageField(page).inputValue(), '8');
  await open(1024, 768);
  const buttons = sidebar(page).locator('.pdf-reader-sidebar-tabs button');
  await buttons.first().waitFor();
  assert.deepEqual(await buttons.evaluateAll(items =>
    items.filter(item => item.scrollWidth > item.clientWidth + 1).map(item => item.innerText)
  ), [], 'Las pestañas caben en la barra lateral más estrecha');
}

async function verifyReader(browser, { WEB, request, output }) {
  const { access_token: token } = await request('/auth/register', null, 'POST', {
    email: 'reader-' + Date.now() + '@example.com', password: 'ReaderSmoke2026', full_name: 'Lector de prueba',
  });
  const user = await request('/auth/me', token);
  const shotDir = output && path.join(output, 'lector-2-6');
  if (shotDir) await fs.mkdir(shotDir, { recursive: true });

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await setup(page, WEB, token, user);
    const smallHref = await importBook(page, 'Biologia celular', 3);
    const largeHref = await importBook(page, 'Manual de biologia', 240);
    const destinations = await importBook(page, 'Lectura en pantalla pequeña', 8);
    const smallId = smallHref.split('/').at(-1);
    const largeId = largeHref.split('/').at(-1);
    const oldMarks = {
      [smallId]: [{ id: 'existing', page: 1, rects: [{ x: 0.075, y: 0.16, w: 0.18, h: 0.019 }], createdAt: 1 }],
      [largeId]: [{ id: 'other-existing', page: 2, rects: [{ x: 0.1, y: 0.2, w: 0.18, h: 0.019 }], createdAt: 2 }],
    };
    const savedOrder = ['select', 'highlight', 'bookmark', 'notes', 'width', 'height', 'studio'];
    await page.evaluate(({ oldMarks, savedOrder, userId }) => {
      localStorage.setItem(
        'autopilot_reader_highlights_v2:' + encodeURIComponent(String(userId)),
        JSON.stringify(oldMarks),
      );
      localStorage.setItem('atlantium:reader-toolbar', JSON.stringify({
        order: savedOrder, hidden: ['studio'], navigationRight: false, collapsed: false,
      }));
    }, { oldMarks, savedOrder, userId: user.id });
    await page.goto(WEB + smallHref);
    const first = pdfPage(page, 1);
    const marks = first.locator('.pdf-highlight:not(.pdf-highlight-draft)');
    await marks.first().waitFor({ timeout: 45000 });
    assert.equal(await marks.count(), 1);
    assert.equal(await undoButton(page).isDisabled(), true);
    assert.deepEqual(await page.locator('[data-reader-tool]').evaluateAll((buttons) =>
      buttons.map((button) => button.dataset.readerTool)), [...savedOrder.filter((id) => id !== 'studio'), 'undo']);
    await first.locator('.annotationLayer a[href="https://example.com/"]').waitFor({ state: 'attached' });
    assert.equal(await page.getByRole('navigation', { name: 'Navegación principal' }).count(), 0);
    const originalPixel = await waitForInk(page);
    const originalWidth = (await first.locator('canvas').boundingBox()).width;
    await viewerHandles(page);

    const close = sidebar(page).getByRole('button', { name: 'Cerrar barra lateral' });
    await close.focus();
    await page.keyboard.press('Escape');
    await sidebar(page).waitFor({ state: 'hidden' });
    const opener = page.getByRole('button', { name: 'Mostrar panel lateral' });
    assert.ok(await opener.evaluate((element) => document.activeElement === element));
    await opener.click();
    await sidebar(page).getByRole('button', { name: 'Miniaturas' }).waitFor();
    await assertSameDocument(page);

    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'lector-1920-claro.png') });
    await page.getByRole('button', { name: /Tema claro\. Cambiar tema/ }).click();
    await page.locator('html.dark').waitFor({ state: 'attached' });
    assert.deepEqual(await waitForInk(page), originalPixel, 'El tema no cambia el color del PDF');
    await assertSameDocument(page);
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'lector-1920-oscuro.png') });

    const line = first.locator('.textLayer').getByText('La membrana separa', { exact: false });
    await line.waitFor();
    const text = await line.boundingBox();
    await page.mouse.move(text.x + 2, text.y + text.height * 0.55);
    await page.mouse.down();
    await page.mouse.move(text.x + text.width * 0.52, text.y + text.height * 0.55, { steps: 10 });
    await page.mouse.up();
    assert.match(await page.evaluate(() => getSelection().toString()), /La membrana/);
    // Un arrastre desde texto ya seleccionado inicia el arrastre nativo de Chromium.
    await page.mouse.click(text.x - 20, text.y + text.height * 0.55);
    await page.getByRole('button', { name: 'Subrayar texto' }).click();
    const secondLine = await first.locator('.textLayer').getByText(/Los fosfolípidos forman/).boundingBox();
    await page.mouse.move(text.x + 2, text.y + text.height * 0.55);
    await page.mouse.down();
    await page.mouse.move(secondLine.x + secondLine.width * 0.65, secondLine.y + secondLine.height * 0.55, { steps: 10 });
    await page.mouse.up();
    await marks.nth(1).waitFor();
    assert.equal(await page.evaluate(() => getSelection().toString()), '');
    const withText = await readMarks(page);
    assert.equal(withText[smallId].length, 2);
    assert.ok(withText[smallId][1].rects.length > 1, 'Un subrayado de texto puede contener varios rectángulos');
    assert.ok((await marks.nth(1).evaluate((mark) => mark.getBoundingClientRect().height)) < text.height * 1.5);
    const beginRegion = async () => {
      const box = await first.locator('canvas').boundingBox();
      await page.mouse.move(box.x + 85, box.y + 405);
      await page.mouse.down();
      await page.mouse.move(box.x + 182, box.y + 425, { steps: 6 });
    };
    const addRegion = async (previousCount) => {
      await beginRegion();
      await page.mouse.up();
      await marks.nth(previousCount).waitFor();
    };
    await beginRegion();
    const draft = first.locator('.pdf-highlight-draft');
    await draft.waitFor();
    await reader(page).dispatchEvent('pointercancel', { pointerId: 1 });
    await page.mouse.up();
    await draft.waitFor({ state: 'detached' });
    const box = await first.locator('canvas').boundingBox();
    await page.mouse.click(box.x + 85, box.y + 405);
    assert.deepEqual(await readMarks(page), withText, 'Cancelar o hacer clic sin arrastrar no crea marcas');
    await addRegion(await marks.count());
    const withRegion = await readMarks(page);
    assert.equal(withRegion[smallId].length, 3);
    assert.equal(withRegion[smallId][2].rects.length, 1);

    await sidebar(page).getByRole('button', { name: 'Notas' }).click();
    const notes = sidebar(page).getByRole('textbox', { name: 'Notas del libro' });
    await notes.press('x');
    assert.equal(await notes.inputValue(), 'x');
    await notes.press('Control+z');
    assert.equal(await notes.inputValue(), '', 'Ctrl+Z deshace la escritura en notas');
    assert.deepEqual(await readMarks(page), withRegion);
    await undoButton(page).click();
    assert.deepEqual(await readMarks(page), withText, 'El botón deshace la región más reciente');
    await reader(page).focus();
    await page.keyboard.press('Meta+z');
    await marks.nth(1).waitFor({ state: 'detached' });
    assert.deepEqual(await readMarks(page), oldMarks, 'Cmd+Z deshace todos los rectángulos de la misma marca');
    assert.equal(await undoButton(page).isDisabled(), true);

    await page.reload();
    await marks.first().waitFor({ timeout: 45000 });
    assert.deepEqual(await readMarks(page), oldMarks);
    assert.equal(await marks.count(), 1);
    assert.equal(await undoButton(page).isDisabled(), true);
    await waitForInk(page);
    await viewerHandles(page);
    await page.getByRole('button', { name: 'Subrayar texto' }).click();
    await addRegion(1);
    await addRegion(2);
    await reader(page).focus();
    await page.keyboard.press('Control+z');
    await marks.nth(2).waitFor({ state: 'detached' });
    const beforeLeaving = await readMarks(page);
    assert.equal(beforeLeaving[smallId].length, 2);
    assert.equal(await undoButton(page).isEnabled(), true);
    await page.getByRole('button', { name: 'Seleccionar texto' }).click();

    await sidebar(page).getByRole('button', { name: 'Índice' }).click();
    await sidebar(page).getByRole('button', { name: /Lectura guiada/ }).click();
    await waitForPage(page, 2);
    await pdfPage(page, 2).locator('canvas').waitFor();
    await page.getByRole('button', { name: 'Guardar marcapáginas' }).click();
    await sidebar(page).getByRole('button', { name: 'Marcas' }).click();
    await sidebar(page).getByRole('button', { name: 'Página 2', exact: true }).waitFor();
    await sidebar(page).getByRole('button', { name: 'Notas' }).click();
    await sidebar(page).getByRole('textbox', { name: 'Notas del libro' }).fill('Revisar el transporte activo');

    await page.keyboard.press('Control+f');
    const search = sidebar(page).getByRole('textbox', { name: 'Buscar texto en el PDF' });
    assert.ok(await search.evaluate((element) => document.activeElement === element));
    await search.press('x');
    assert.equal(await search.inputValue(), 'x');
    await search.press('Control+z');
    assert.equal(await search.inputValue(), '');
    assert.deepEqual(await readMarks(page), beforeLeaving);
    await search.fill('Halora');
    await search.press('Enter');
    await sidebar(page).getByRole('button', { name: /Página 3/ }).click();
    await waitForPage(page, 3);
    await pdfPage(page, 3).locator('.pdf-search-hit').waitFor();

    const third = pdfPage(page, 3);
    const beforeZoom = (await third.boundingBox()).y;
    await page.getByRole('button', { name: 'Aumentar zoom' }).click();
    await page.waitForFunction((width) => document.querySelector('.pdf-reader-pages [data-page="3"] canvas')?.width > width, originalWidth);
    await waitForPage(page, 3);
    assert.ok(Math.abs((await third.boundingBox()).y - beforeZoom) < 12, 'El zoom conserva el ancla vertical');
    await waitForInk(page);
    assert.ok(await reader(page).evaluate((region) => window.readerDocument === region.querySelector('.react-pdf__Document')));
    await viewerHandles(page);

    const customize = page.getByText('Barra de herramientas', { exact: true });
    const settings = page.locator('summary[aria-label="Personalizar barra de herramientas"]');
    await settings.click();
    await customize.waitFor();
    await page.getByRole('button', { name: 'Subir «Subrayar texto»' }).click();
    assert.equal(await page.locator('[data-reader-tool]').first().getAttribute('data-reader-tool'), 'highlight');
    const moveUndo = page.getByRole('button', { name: 'Subir «Deshacer subrayado»' });
    await moveUndo.click();
    await moveUndo.click();
    await page.getByRole('checkbox', { name: 'Deshacer subrayado', exact: true }).uncheck();
    assert.equal(await undoButton(page).count(), 0);
    await page.getByRole('checkbox', { name: 'Ajustar al alto', exact: true }).uncheck();
    await page.getByRole('checkbox', { name: 'Desplazar la navegación a la derecha' }).check();
    await page.keyboard.press('Escape');
    assert.ok(await settings.evaluate((element) => document.activeElement === element));
    await page.getByRole('button', { name: 'Plegar herramientas' }).click();
    await page.locator('#pdf-reader-tools').waitFor({ state: 'hidden' });
    await assertSameDocument(page);

    await page.getByRole('link', { name: 'Volver a la biblioteca' }).click();
    await page.waitForURL(WEB + '/library');
    await page.locator('a[href="' + largeHref + '"]:visible').first().click();
    await waitForInk(page);
    await reader(page).focus();
    await page.keyboard.press('Control+z');
    assert.deepEqual(await readMarks(page), beforeLeaving, 'Otro libro no puede deshacer las marcas del primero');
    await page.getByRole('link', { name: 'Volver a la biblioteca' }).click();
    await page.waitForURL(WEB + '/library');
    await page.locator('a[href="' + smallHref + '"]:visible').first().click();
    await waitForPage(page, 3);
    await third.locator('.textLayer').waitFor();
    await page.waitForFunction(() => document.querySelector('.pdf-reader-pages [data-page="3"]').getBoundingClientRect().top < 170);
    assert.equal(await page.locator('.pdf-reader-zoom').innerText(), '110%');
    await page.getByRole('button', { name: 'Mostrar herramientas', exact: true }).click();
    assert.equal(await page.locator('[data-reader-tool]').first().getAttribute('data-reader-tool'), 'highlight');
    assert.equal(await page.getByRole('button', { name: 'Ajustar al alto' }).count(), 0);
    assert.equal(await undoButton(page).count(), 0);
    await settings.click();
    await page.getByRole('checkbox', { name: 'Deshacer subrayado', exact: true }).check();
    assert.equal(await page.getByRole('checkbox', { name: 'Preguntar a la IA sobre esta página', exact: true }).count(), 0);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-reader-tool="undo"] + [data-reader-tool]').getAttribute('data-reader-tool'), 'width');
    assert.equal(await undoButton(page).isDisabled(), true, 'Volver al libro inicia una sesión de deshacer nueva');
    await sidebar(page).getByRole('button', { name: 'Notas' }).click();
    assert.equal(await sidebar(page).getByRole('textbox', { name: 'Notas del libro' }).inputValue(), 'Revisar el transporte activo');
    await sidebar(page).getByRole('button', { name: 'Marcas' }).click();
    await sidebar(page).getByRole('button', { name: 'Página 2', exact: true }).waitFor();
    await goToPage(page, 1);
    await marks.nth(1).waitFor();
    assert.equal(await marks.count(), 2);
    assert.deepEqual(await readMarks(page), beforeLeaving);

    // Hold deferred restoration until the user has explicitly jumped to page 2.
    await page.addInitScript((href) => {
      if (location.pathname !== href || !sessionStorage.getItem('test-hold-restoration')) return;
      sessionStorage.removeItem('test-hold-restoration');
      const set = window.setTimeout.bind(window);
      const clear = window.clearTimeout.bind(window);
      const held = new Map();
      window.setTimeout = (callback, delay, ...args) => {
        if (typeof callback !== 'function' || delay !== 250) return set(callback, delay, ...args);
        const id = set(() => held.delete(id), 30000);
        held.set(id, () => callback(...args));
        return id;
      };
      window.clearTimeout = (id) => {
        held.delete(id);
        clear(id);
      };
      window.releaseReaderTimers = () => {
        window.setTimeout = set;
        window.clearTimeout = clear;
        for (const [id, callback] of held) {
          clear(id);
          callback();
        }
      };
    }, largeHref);
    await page.evaluate(() => sessionStorage.setItem('test-hold-restoration', '1'));
    await page.goto(WEB + largeHref);
    await waitForInk(page);
    assert.equal(await reader(page).locator('[data-page]').count(), 240);
    assert.ok(await reader(page).locator('canvas').count() < 12, 'Las páginas distantes siguen diferidas');
    await viewerHandles(page);
    await verifyExplicitPageJump(page);
    await page.keyboard.press('Control+f');
    const largeSearch = sidebar(page).getByRole('textbox', { name: 'Buscar texto en el PDF' });
    await largeSearch.fill('Halora');
    await largeSearch.press('Enter');
    await sidebar(page).getByRole('button', { name: /Página 240/ }).click();
    await pdfPage(page, 240).locator('.pdf-search-hit').waitFor();
    await waitForPage(page, 240);
    await sidebar(page).getByRole('button', { name: 'Miniaturas' }).click();
    await goToPage(page, 180);
    const activeThumbnail = sidebar(page).locator('button[aria-current="page"]');
    assert.equal(await activeThumbnail.getAttribute('aria-label'), 'Ir a la página 180');
    await activeThumbnail.locator('canvas[width="112"]').waitFor();
    await reader(page).focus();
    await page.keyboard.press('ArrowRight');
    await waitForPage(page, 181);
    await pdfPage(page, 181).locator('.textLayer').waitFor();

    await page.getByRole('link', { name: 'Volver a la biblioteca' }).click();
    await page.waitForURL(WEB + '/library');
    await page.locator('a[href="' + largeHref + '"]:visible').first().click();
    await pdfPage(page, 181).locator('.textLayer').waitFor();
    await waitForPage(page, 181);
    assert.deepEqual(errors, []);

    for (const viewport of [{ width: 2560, height: 1440 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto(WEB + largeHref);
      await goToPage(page, 1);
      const canvas = first.locator('canvas');
      const pixel = await waitForInk(page);
      const width = (await canvas.boundingBox()).width;
      if (viewport.width === 2560) assert.ok(width > originalWidth + 100);
      else {
        assert.ok(width < 390);
        for (const name of ['Mostrar panel lateral', 'Buscar en el documento', 'Página siguiente', 'Aumentar zoom']) {
          const box = await page.getByRole('button', { name, exact: true }).boundingBox();
          assert.ok(box && box.x >= 0 && box.x + box.width <= 390, name + ' permanece en pantalla');
        }
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width);
      if (shotDir) await page.screenshot({ path: path.join(shotDir, 'lector-' + viewport.width + '-oscuro.png') });
      await page.getByRole('button', { name: /Tema oscuro\. Cambiar tema/ }).click();
      // Reduced-motion contexts default to the light system theme.
      await page.locator('html:not(.dark)').waitFor({ state: 'attached' });
      await page.getByRole('button', { name: /Tema del sistema\. Cambiar tema/ }).click();
      assert.deepEqual(await waitForInk(page), pixel);
      if (shotDir) await page.screenshot({ path: path.join(shotDir, 'lector-' + viewport.width + '-claro.png') });
      if (viewport.width === 390) {
        await page.getByRole('button', { name: 'Mostrar panel lateral' }).click();
        const closeMobile = sidebar(page).getByRole('button', { name: 'Cerrar barra lateral' });
        assert.ok(await closeMobile.evaluate((element) => document.activeElement === element));
        assert.equal(await sidebar(page).evaluate((element) => getComputedStyle(element).animationName), 'none');
        await sidebar(page).getByRole('button', { name: 'Ir a la página 2', exact: true }).click();
        await sidebar(page).waitFor({ state: 'hidden' });
        await waitForPage(page, 2);
        assert.equal(await page.locator('[data-reader-tool="studio"]').count(), 0);
      } else {
        await page.getByRole('button', { name: /Tema claro\. Cambiar tema/ }).click();
        await page.locator('html.dark').waitFor({ state: 'attached' });
      }
    }
    await verifyReaderDestinations(page, WEB, destinations);
    assert.deepEqual(errors, []);
  } catch (error) {
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'fallo.png') }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

module.exports = { verifyReader };
