// Pruebas E2E para AUD-08 (Fase 1):
// - Ciclo de carga de <Document> y cambio rápido de libro/cuenta sin fugas de callbacks/timers/outline.
// - Limpieza de PdfThumbnail (reinicio de failed, cleanup de PDFPageProxy, ignorar cancelaciones).
// - Importación segura en importPdf (PDF corrupto destruye loadingTask sin bloquear futuras importaciones).
// - Medición objetiva de memoria vía CDP (Performance.getMetrics) y conteo de <canvas>/DOM en 4 hitos
//   con un PDF sintético multipágina generado al vuelo (80 páginas).
const assert = require('node:assert/strict');

function buildMultipagePdf(label, pageCount, outlineTitle) {
  const font = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  const pageId = (page) => 6 + (page - 1) * 2;
  const targetOutlinePage = Math.min(pageCount, 2);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>',
    '<< /Type /Pages /Count ' +
      pageCount +
      ' /Kids [' +
      Array.from({ length: pageCount }, (_, index) => pageId(index + 1) + ' 0 R').join(' ') +
      '] >>',
    font,
    '<< /Type /Outlines /First 5 0 R /Last 5 0 R /Count 1 >>',
    '<< /Title (' + outlineTitle + ') /Parent 4 0 R /Dest [' + pageId(targetOutlinePage) + ' 0 R /Fit] >>',
  ];

  for (let page = 1; page <= pageCount; page += 1) {
    const body = [
      'BT /F1 14 Tf 0.12 0.24 0.42 rg 48 770 Td (' + label + ' - Pagina ' + page + ' de ' + pageCount + ') Tj ET',
      '0.88 0.92 0.96 rg 48 620 495 110 re f',
      '0.22 0.45 0.72 rg 72 650 380 44 re f',
      'BT /F1 12 Tf 0.15 0.2 0.28 rg 48 585 Td (Bloque sintetico de medicion AUD-08 para verificar ciclo de vida.) Tj ET',
      'BT /F1 11 Tf 0.2 0.25 0.34 rg 48 560 Td (Contenido de prueba pagina ' + page + ' sin binarios en repositorio.) Tj ET',
    ].join('\n');
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
        (pageId(page) + 1) +
        ' 0 R >>',
      '<< /Length ' + Buffer.byteLength(body, 'latin1') + ' >>\nstream\n' + body + '\nendstream',
    );
  }

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((value, index) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += index + 1 + ' 0 obj\n' + value + '\nendobj\n';
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf +=
    'xref\n0 ' +
    offsets.length +
    '\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((offset) => String(offset).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    'trailer\n<< /Size ' +
    offsets.length +
    ' /Root 1 0 R >>\nstartxref\n' +
    xref +
    '\n%%EOF\n';
  return Buffer.from(pdf, 'latin1');
}

async function importPdfViaUi(page, WEB, name, buffer) {
  if (!page.url().startsWith(WEB + '/library')) {
    await page.goto(WEB + '/library', { waitUntil: 'domcontentloaded' });
  }
  await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
  await page.locator('input[type=file]').setInputFiles({
    name: `${name}.pdf`,
    mimeType: 'application/pdf',
    buffer,
  });
  const link = page.locator('a[href^="/library/"]:visible').filter({ hasText: name }).first();
  await link.waitFor({ timeout: 60000 });
  return (await link.getAttribute('href')).split('/').at(-1);
}

async function collectMetrics(page, cdp, label) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const map = Object.fromEntries(metrics.map((entry) => [entry.name, entry.value]));
  const dom = await page.evaluate(() => {
    const allCanvases = Array.from(document.querySelectorAll('canvas'));
    const pageCanvases = Array.from(document.querySelectorAll('.pdf-reader-pages canvas'));
    const thumbCanvases = Array.from(document.querySelectorAll('.pdf-reader-thumbnails canvas'));
    const totalPixels = allCanvases.reduce((acc, c) => acc + c.width * c.height, 0);
    const failedThumbs = Array.from(document.querySelectorAll('.pdf-reader-thumbnail')).filter(
      (btn) => btn.textContent && btn.textContent.includes('—'),
    ).length;
    return {
      domElements: document.getElementsByTagName('*').length,
      canvasesTotal: allCanvases.length,
      canvasesPages: pageCanvases.length,
      canvasesThumbs: thumbCanvases.length,
      canvasPixelsMB: Number(((totalPixels * 4) / (1024 * 1024)).toFixed(2)),
      failedThumbs,
    };
  });
  const jsHeapUsedBytes = Math.round(map.JSHeapUsedSize || 0);
  const jsHeapUsedMB = Number((jsHeapUsedBytes / (1024 * 1024)).toFixed(2));
  const cdpNodes = Math.round(map.Nodes || 0);
  return {
    label,
    jsHeapUsedBytes,
    jsHeapUsedMB,
    cdpNodes,
    ...dom,
  };
}

async function verifyReaderLifecycle(browser, { WEB, request }) {
  const password = 'ReaderLifecycleAud08!2026';
  const ts = Date.now();

  async function createAccount(tag) {
    const email = `aud08-${tag}-${ts}@example.com`;
    const { access_token: token } = await request('/auth/register', null, 'POST', {
      email,
      password,
      full_name: `Estudiante AUD08 ${tag}`,
    });
    const user = await request('/auth/me', token);
    return { email, token, user };
  }

  const accA = await createAccount('A');
  const accB = await createAccount('B');

  // Viewport 1000x860 (< 1024) para que el panel lateral arranque cerrado y
  // permita medir por separado el Hito 1/2 (páginas) frente al Hito 3 (miniaturas).
  const context = await browser.newContext({
    viewport: { width: 1000, height: 860 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Performance.enable');

  const consoleErrors = [];
  const pageErrors = [];
  let ignoreExpectedCorruptImportError = false;
  let isNavigatingAway = false;
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (ignoreExpectedCorruptImportError && /InvalidPDFException|Invalid PDF/i.test(text)) {
        return;
      }
      if (isNavigatingAway && /TypeError:\s*Failed to fetch/i.test(text)) {
        return;
      }
      if (/Failed to fetch RSC payload for .*Falling back to browser navigation\./.test(text)) {
        return;
      }
      consoleErrors.push(text);
    }
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  async function loginViaUi(email) {
    isNavigatingAway = true;
    try {
      await page.goto(WEB + '/login', { waitUntil: 'networkidle' });
      await page.locator('input[type=email]').fill(email);
      await page.locator('input[type=password]').fill(password);
      await page.getByRole('button', { name: 'Entrar', exact: true }).click();
      await page.waitForURL(WEB + '/', { timeout: 30000 });
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => undefined);
      await page.evaluate(() => localStorage.setItem('hasCompletedOnboarding_v1', 'true'));
    } finally {
      isNavigatingAway = false;
    }
  }

  async function navigateTo(url, options) {
    isNavigatingAway = true;
    try {
      await page.goto(url, options);
    } finally {
      isNavigatingAway = false;
    }
  }

  const milestones = [];

  try {
    await loginViaUi(accA.email);
    await navigateTo(WEB + '/library', { waitUntil: 'domcontentloaded' });
    await page.locator('[data-library-view]').waitFor({ timeout: 30000 });

    // =========================================================================
    // 1. Importación de PDF corrupto: debe fallar controladamente y destruir
    //    loadingTask sin bloquear importaciones válidas posteriores.
    // =========================================================================
    ignoreExpectedCorruptImportError = true;
    await page.locator('input[type=file]').setInputFiles({
      name: 'corrupto-aud08.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\nCORRUPT_PAYLOAD_AUD08', 'latin1'),
    });
    await page.waitForTimeout(800);
    ignoreExpectedCorruptImportError = false;
    assert.equal(pageErrors.length, 0, 'Un PDF corrupto no debe lanzar pageerror');

    // =========================================================================
    // 2. Importar PDF sintético de 80 páginas y un segundo PDF de 6 páginas.
    // =========================================================================
    const largePages = 80;
    const smallPages = 6;
    const largeBookId = await importPdfViaUi(
      page,
      WEB,
      'Manual AUD08 80p',
      buildMultipagePdf('Manual AUD08', largePages, 'Indice Manual 80p'),
    );
    const smallBookId = await importPdfViaUi(
      page,
      WEB,
      'Resumen AUD08 6p',
      buildMultipagePdf('Resumen AUD08', smallPages, 'Indice Resumen 6p'),
    );

    // =========================================================================
    // 3. Hito 1: Abrir el PDF de 80 páginas en página 1.
    // =========================================================================
    await page.goto(`${WEB}/library/${largeBookId}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.pdf-reader-pages [data-page="1"] canvas').waitFor({ timeout: 60000 });
    await page.waitForFunction(
      (expected) => document.body.innerText.includes(`/ ${expected}`),
      largePages,
      { timeout: 30000 },
    );
    await page.waitForTimeout(600);
    const m1 = await collectMetrics(page, cdp, 'Hito 1: Abrir PDF 80p en pagina 1');
    milestones.push(m1);
    assert.ok(m1.canvasesPages >= 1, 'Debe haber al menos 1 canvas de página renderizado en Hito 1');

    // =========================================================================
    // 4. Hito 2: Scroll progresivo hasta la última página (página 80).
    // =========================================================================
    for (let target = 3; target <= largePages; target += 3) {
      const shell = page.locator(`.pdf-reader-pages [data-page="${target}"]`);
      await shell.scrollIntoViewIfNeeded();
      await page.waitForTimeout(80);
    }
    const lastShell = page.locator(`.pdf-reader-pages [data-page="${largePages}"]`);
    await lastShell.scrollIntoViewIfNeeded();
    await lastShell.locator('canvas').waitFor({ timeout: 30000 });
    await page.waitForTimeout(600);
    const m2 = await collectMetrics(page, cdp, 'Hito 2: Tras scroll progresivo hasta pagina 80');
    milestones.push(m2);
    assert.ok(
      m2.canvasesPages >= 1 && m2.canvasesPages <= 12,
      `La ventana deslizante debe limitar canvasesPages a <= 12 en Hito 2 (recibido: ${m2.canvasesPages})`,
    );
    assert.ok(
      m2.canvasPixelsMB < 70,
      `Los píxeles RGBA de canvas deben mantenerse < 70 MB en Hito 2 (recibido: ${m2.canvasPixelsMB} MB)`,
    );

    // =========================================================================
    // 5. Hito 3: Abrir panel de miniaturas y desplazarse hasta el final.
    // =========================================================================
    const openSidebarBtn = page.getByRole('button', { name: 'Mostrar panel lateral' });
    if (await openSidebarBtn.isVisible()) {
      await openSidebarBtn.click();
    }
    const thumbsTab = page.getByRole('button', { name: 'Miniaturas' });
    await thumbsTab.waitFor({ timeout: 15000 });
    await thumbsTab.click();
    await page.locator('.pdf-reader-thumbnails .pdf-reader-thumbnail').first().waitFor({ timeout: 20000 });

    const scrollSteps = 10;
    for (let step = 0; step <= scrollSteps; step += 1) {
      await page.evaluate(
        ({ current, total }) => {
          const container = document.querySelector('.pdf-reader-sidebar-content');
          if (!container) return;
          const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
          container.scrollTop = Math.round((maxScroll * current) / total);
        },
        { current: step, total: scrollSteps },
      );
      await page.waitForTimeout(200);
    }
    await page.waitForTimeout(600);
    const m3 = await collectMetrics(page, cdp, 'Hito 3: Tras abrir miniaturas y recorrerlas');
    milestones.push(m3);
    assert.ok(
      m3.canvasesThumbs >= 1 && m3.canvasesThumbs <= 28,
      `La ventana deslizante debe limitar canvasesThumbs a 1..28 en Hito 3 (recibido: ${m3.canvasesThumbs})`,
    );
    assert.ok(
      m3.canvasPixelsMB < 90,
      `Los píxeles RGBA de canvas deben mantenerse < 90 MB en Hito 3 (recibido: ${m3.canvasPixelsMB} MB)`,
    );
    assert.equal(m3.failedThumbs, 0, 'Ninguna miniatura debe quedar en estado fallido por cancelaciones');

    // =========================================================================
    // 5B. Recorrido de vuelta a página 1 + subrayado + zoom (+10%) + re-montaje:
    //     verifica que una página desmontada vuelve a renderizarse limpiamente,
    //     mantiene sus subrayados visibles y no descontrola la página activa.
    // =========================================================================
    const closeSidebarBtn = page.getByRole('button', { name: 'Ocultar panel lateral' });
    if (await closeSidebarBtn.isVisible()) {
      await closeSidebarBtn.click();
    }
    const pageInput = page.getByRole('spinbutton', { name: 'Ir a la página' });
    await pageInput.fill('1');
    await pageInput.press('Enter');
    const firstPageShell = page.locator('.pdf-reader-pages [data-page="1"]');
    await firstPageShell.locator('canvas').waitFor({ timeout: 30000 });
    await page.waitForFunction(
      () => document.querySelector('input[aria-label="Ir a la página"]')?.value === '1',
      null,
      { timeout: 15000 },
    );

    // Crear un subrayado por región en página 1 y comprobar visibilidad.
    await page.getByRole('button', { name: 'Subrayar texto' }).click();
    const firstBox = await firstPageShell.locator('canvas').boundingBox();
    assert.ok(firstBox && firstBox.width > 100 && firstBox.height > 100, 'La página 1 debe tener dimensiones válidas');
    await page.mouse.move(firstBox.x + 80, firstBox.y + 180);
    await page.mouse.down();
    await page.mouse.move(firstBox.x + 240, firstBox.y + 220, { steps: 6 });
    await page.mouse.up();
    const page1Marks = firstPageShell.locator('.pdf-highlight:not(.pdf-highlight-draft)');
    await page1Marks.first().waitFor({ timeout: 15000 });
    await page.getByRole('button', { name: 'Subrayar texto' }).click();

    // Cambiar zoom (+10%) y comprobar que la página 1 sigue activa, renderizada y con subrayado.
    await page.getByRole('button', { name: 'Aumentar zoom' }).click();
    await page.waitForFunction(
      () => document.querySelector('.pdf-reader-zoom')?.textContent?.trim() === '110%',
      null,
      { timeout: 15000 },
    );
    await page.waitForTimeout(450);
    await firstPageShell.locator('canvas').waitFor({ timeout: 20000 });
    assert.equal(
      await pageInput.inputValue(),
      '1',
      'Cambiar zoom (+10%) en página 1 no debe descontrolar la página activa',
    );
    assert.ok(
      (await page1Marks.count()) >= 1,
      'El subrayado de página 1 debe permanecer visible tras cambiar zoom',
    );

    // Saltar lejos para desmontar página 1 y volver para verificar re-render + subrayado.
    await pageInput.fill('40');
    await pageInput.press('Enter');
    await page.locator('.pdf-reader-pages [data-page="40"] canvas').waitFor({ timeout: 30000 });
    await firstPageShell.locator('canvas').waitFor({ state: 'detached', timeout: 15000 });
    await pageInput.fill('1');
    await pageInput.press('Enter');
    await firstPageShell.locator('canvas').waitFor({ timeout: 30000 });
    await page1Marks.first().waitFor({ timeout: 15000 });
    assert.equal(
      await pageInput.inputValue(),
      '1',
      'Al volver a página 1 tras desmontarla la página activa debe ser 1',
    );

    // =========================================================================
    // 6. Cambio rápido de libro (80p -> 6p) y Hito 4A/4B.
    //    Verificamos que no quedan callbacks/timers/outline del libro anterior.
    // =========================================================================
    // Disparamos navegación rápida al libro grande y enseguida cambiamos al pequeño.
    await navigateTo(`${WEB}/library/${largeBookId}`, { waitUntil: 'commit' });
    await navigateTo(`${WEB}/library/${smallBookId}`, { waitUntil: 'domcontentloaded' });
    await page.locator('.pdf-reader-pages [data-page="1"] canvas').waitFor({ timeout: 45000 });
    await page.waitForFunction(
      (expected) => document.body.innerText.includes(`/ ${expected}`),
      smallPages,
      { timeout: 20000 },
    );
    // Esperar más de 500 ms (duración de pageRestoreTimer/pageLockTimer) para confirmar
    // que ningún timer rezagado del libro anterior altera el estado del libro actual.
    await page.waitForTimeout(700);
    const titleSmall = await page.locator('.pdf-reader-title h1').innerText();
    assert.match(titleSmall, /Resumen AUD08 6p/, 'El título debe corresponder al segundo libro');
    assert.equal(
      await page.locator('.pdf-reader-pages [data-page]').count(),
      smallPages,
      'Solo deben montarse las 6 páginas del segundo libro',
    );

    // Comprobar que el índice (buildOutline) pertenece al libro pequeño y no al grande.
    const openSidebarBtnSmall = page.getByRole('button', { name: 'Mostrar panel lateral' });
    if (await openSidebarBtnSmall.isVisible()) {
      await openSidebarBtnSmall.click();
    }
    await page.getByRole('button', { name: 'Índice' }).click();
    await page.getByRole('button', { name: /Indice Resumen 6p/ }).waitFor({ timeout: 15000 });
    assert.equal(
      await page.getByRole('button', { name: /Indice Manual 80p/ }).count(),
      0,
      'El índice del libro anterior no debe contaminar al libro actual',
    );

    const m4Switch = await collectMetrics(page, cdp, 'Hito 4A: Tras cambiar a segundo libro (6p)');
    milestones.push(m4Switch);

    // Volver a /library (Hito 4B).
    await page.getByRole('link', { name: 'Volver a la biblioteca' }).click();
    await page.locator('[data-library-view]').waitFor({ timeout: 30000 });
    await page.waitForTimeout(600);
    const m4Library = await collectMetrics(page, cdp, 'Hito 4B: Tras volver a /library');
    milestones.push(m4Library);
    assert.equal(m4Library.canvasesPages, 0, 'Al volver a /library no deben quedar canvas del lector');
    assert.equal(m4Library.canvasesThumbs, 0, 'Al volver a /library no deben quedar miniaturas del lector');

    // =========================================================================
    // 7. Aislamiento entre cuentas: iniciar sesión con Cuenta B y comprobar
    //    que no accede ni se contamina con los libros de Cuenta A.
    // =========================================================================
    await loginViaUi(accB.email);
    await navigateTo(`${WEB}/library/${largeBookId}`, { waitUntil: 'domcontentloaded' });
    await page.getByText('Este PDF no está guardado en este dispositivo.').waitFor({ timeout: 30000 });
    assert.equal(
      await page.locator('.pdf-reader-pages canvas').count(),
      0,
      'La cuenta B no debe renderizar ningún canvas del libro de la cuenta A',
    );

    assert.deepEqual(consoleErrors, [], 'No debe haber console.error en el ciclo de vida del lector');
    assert.deepEqual(pageErrors, [], 'No debe haber pageerror en el ciclo de vida del lector');

    console.log('AUD08_MEMORY_METRICS=' + JSON.stringify(milestones));
  } finally {
    await cdp.detach().catch(() => undefined);
    await context.close();
  }
}

module.exports = { verifyReaderLifecycle };
