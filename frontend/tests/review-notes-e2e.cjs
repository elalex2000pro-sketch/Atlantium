// Requires the isolated smoke servers. Exercises the real deterministic endpoints.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright-core');

const API = process.env.SMOKE_API || 'http://127.0.0.1:8000';
const WEB = process.env.SMOKE_WEB || 'http://localhost:3000';
const notes = [
  'Mitocondria: produce ATP por respiración celular.',
  'Ribosoma: sintetiza proteínas.',
  'Núcleo: conserva el material genético.',
  'Cloroplasto: realiza la fotosíntesis.',
].join('\n');

async function main() {
  const health = await fetch(API + '/health');
  assert.equal((await health.json()).environment, 'isolated-chat-test');
  const output = process.env.REVIEW_OUTPUT;
  if (output) await fs.mkdir(output, { recursive: true });

  const channel = process.env.SMOKE_BROWSER_CHANNEL || 'chromium';
  const browser = await chromium.launch({ headless: true, ...(channel === 'chromium' ? {} : { channel }) });
  try {
    for (const width of [1440, 390]) {
      let token;
      async function request(route, method = 'GET', body) {
        const response = await fetch(API + '/api/v1' + route, {
          method,
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
        assert.ok(response.ok, route + ': ' + response.status);
        return response.json();
      }
      ({ access_token: token } = await request('/auth/register', 'POST', {
        email: `review-${width}-${Date.now()}@example.com`,
        password: 'ReviewBrowser123',
        full_name: 'Prueba Repaso',
      }));
      const user = await request('/auth/me');
      for (const kind of ['notes', 'attached', 'empty']) {
        const note = await request('/notebooks', 'POST', { title: kind, content: kind === 'notes' ? notes : '' });
        const sourcesPath = `/notebooks/${note.id}/sources`;
        if (kind === 'attached') {
          const form = new FormData();
          form.set('file', new Blob([notes], { type: 'text/plain' }), 'celulas.txt');
          const response = await fetch(API + '/api/v1/files', {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
            body: form,
          });
          assert.ok(response.ok);
          const file = await response.json();
          await request(sourcesPath, 'POST', { document_id: file.id });
        }

        const context = await browser.newContext({ viewport: { width, height: 960 }, serviceWorkers: 'block' });
        try {
          await context.addInitScript(({ token, user }) => {
            localStorage.setItem('autopilot_token', token);
            localStorage.setItem('autopilot_user', JSON.stringify(user));
            localStorage.setItem('hasCompletedOnboarding_v1', 'true');
          }, { token, user });
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror', error => errors.push(error.message));
          page.on('request', request => {
            const pathname = new URL(request.url()).pathname;
            if (request.method() === 'POST' && /\/api\/v1\/(files(?:\/|$)|notebooks\/[^/]+\/(?:chat|sources)$)/.test(pathname)) {
              errors.push(pathname);
            }
          });

          await page.goto(WEB + '/review?notebook=' + note.id);
          const material = page.getByRole('region', { name: 'Material', exact: true });
          await material.waitFor();
          assert.equal(await page.getByLabel('Pregunta al cuaderno').count(), 0);
          for (const [label, resource] of [['Tarjetas', 'flashcards'], ['Cuestionario', 'quizzes']]) {
            const pending = page.waitForResponse(response => response.url().endsWith(`/api/v1/${resource}/generate`));
            await material.getByRole('button', { name: label, exact: true }).click();
            const response = await pending;
            assert.equal(response.status(), kind === 'notes' ? 201 : 400);
            if (kind === 'notes') assert.equal((await response.json()).source, 'heuristic');
          }
          assert.equal((await request(sourcesPath)).length, kind === 'attached' ? 1 : 0);
          assert.deepEqual(errors, []);
          if (output) await page.screenshot({ path: path.join(output, `${width}-${kind}.png`), animations: 'disabled' });
          console.log('PASS', width, kind);
        } finally {
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
