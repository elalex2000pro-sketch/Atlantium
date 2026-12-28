const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const source = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');
const origins = ['https://academicautopilot.vercel.app', 'https://atlantium.vercel.app'];
const context = vm.createContext({ URL, Set, path, setImmediate, __dirname, APP_URL: origins[0], SMOKE: false, TRUSTED_ORIGINS: new Set(origins) });
vm.runInContext(source.slice(source.indexOf('function isAppUrl('), source.indexOf('function openExternal(')), context);
vm.runInContext(source.slice(source.indexOf('function attachLoadFailureHandlers('), source.indexOf('function createWindow(')), context);
vm.runInContext(source.slice(source.indexOf('function isTrustedRenderer('), source.indexOf('function registerUpdaterControls(')), context);

test('pantalla dividida con marco personalizado, nativo y LibreOffice', () => {
  const create = source.slice(source.indexOf('function createWindow('), source.indexOf('const AUTOSTART_ARG'));
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = Object.assign(new EventEmitter(), { setUserAgent() {}, setWindowOpenHandler() {} });
    }
    setMenuBarVisibility() {}
    loadURL() {}
  }
  for (const platform of ['win32', 'darwin', 'linux']) {
    for (const useCustomTitlebar of [true, false]) {
      const fixture = vm.createContext({
        path, __dirname, process: { platform }, BrowserWindow, windowFrames: new WeakMap(),
        readWindowPreferences: () => ({ useCustomTitlebar }), nativeTheme: { shouldUseDarkColors: false },
        ICON_PATH: '', PARTITION: 'test', CHROME_UA: '', APP_URL: origins[0],
        Menu: { setApplicationMenu() {} }, attachLoadFailureHandlers() {},
        NATIVE_OFFICE: false, LOCAL_OFFICE_PANEL: false,
      });
      vm.runInContext(create, fixture);
      for (const nativeOfficeEnabled of [true, false]) {
        const { options } = fixture.createWindow({ nativeOfficeEnabled });
        assert.deepEqual([options.minWidth, options.minHeight], [480, 440], platform);
        assert.equal(options.frame, nativeOfficeEnabled || !useCustomTitlebar);
        assert.equal(options.transparent, !options.frame);
      }
    }
  }
});

function windowFixture() {
  const files = [], urls = [], reloads = [], webContents = new EventEmitter();
  webContents.reloadIgnoringCache = () => reloads.push(true);
  const win = { webContents, isDestroyed: () => false, loadFile: async (...args) => files.push(args), loadURL: async url => urls.push(url) };
  context.attachLoadFailureHandlers(win);
  return { files, urls, reloads, webContents };
}
test('HTTP 404 o un fallo de red normal muestran offline una sola vez y permiten reintento manual', () => {
  for (const kind of ['http', 'network']) {
    const w = windowFixture();
    const fail = () => kind === 'http' ? w.webContents.emit('did-navigate', {}, origins[0], 404) : w.webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', origins[0], true);
    fail(); fail(); fail();
    assert.equal(w.files.length, 1);
    w.webContents.emit('did-start-navigation', {}, origins[0], false, true);
    fail();
    assert.equal(w.files.length, 2);
  }
});
test('ERR_FAILED al abrir la URL inicial reintenta una vez sin limpiar el perfil', async () => {
  const w = windowFixture();
  const url = origins[0] + '/';
  const fail = () => w.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', url, true);
  fail();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(w.reloads.length, 1);
  assert.equal(w.files.length, 0);
  fail();
  assert.equal(w.files.length, 1);
});
test('ERR_FAILED después de arrancar mantiene el tratamiento habitual', () => {
  const w = windowFixture();
  const url = origins[0] + '/';
  w.webContents.emit('did-navigate', {}, url, 200);
  w.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', url, true);
  assert.equal(w.reloads.length, 0);
  assert.equal(w.files.length, 1);
});
test('si falla offline, el mensaje mínimo se intenta una sola vez, incluso si también falla', () => {
  const w = windowFixture();
  w.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', origins[0], true);
  for (let i = 0; i < 5; i++) w.webContents.emit('did-fail-load', {}, -6, 'ERR_FILE_NOT_FOUND', 'file:///app/offline.html', true);
  assert.equal(w.files.length, 1);
  assert.equal(w.urls.length, 1);
  w.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', w.urls[0], true);
  assert.equal(w.urls.length, 1);
});
test('aborto de navegación y fallos de subrecursos no activan offline', () => {
  const w = windowFixture();
  w.webContents.emit('did-fail-load', {}, -3, 'ERR_ABORTED', origins[0], true);
  w.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', origins[0], false);
  assert.equal(w.files.length, 0);
});
test('will-navigate confía en ambos orígenes HTTPS y bloquea otros', () => {
  const start = source.indexOf('win.webContents.on("will-navigate"');
  const handler = source.slice(start, source.indexOf('win.webContents.setWindowOpenHandler', start));
  let navigate;
  const external = [];
  context.win = { webContents: { on: (_name, fn) => { navigate = fn; } } };
  context.openExternal = url => external.push(url);
  vm.runInContext(handler, context);
  for (const origin of origins) {
    let blocked = false;
    navigate({ preventDefault() { blocked = true; } }, origin + '/login');
    assert.equal(blocked, false);
    assert.equal(context.isAppOrigin(origin), true);
    assert.equal(context.isTrustedRenderer({ senderFrame: { url: origin + '/login' } }), true);
  }
  for (const url of ['https://evil.test/', 'https://atlantium.vercel.app.evil.test/', 'http://atlantium.vercel.app/']) {
    let blocked = false;
    navigate({ preventDefault() { blocked = true; } }, url);
    assert.equal(blocked, true);
    assert.equal(context.isTrustedRenderer({ senderFrame: { url } }), false);
  }
  assert.equal(external.length, 3);
});

const flushMicrotasks = () => new Promise(resolve => setImmediate(() => setImmediate(resolve)));

function assetWindowFixture({ url = origins[0] + '/', results = [], session } = {}) {
  const files = [], urls = [], reloads = [], cleared = [];
  let idx = 0;
  const webContents = new EventEmitter();
  webContents.getURL = () => url;
  webContents.reloadIgnoringCache = () => reloads.push(true);
  webContents.executeJavaScript = async () => results[idx++] ?? { missingCss: false };
  webContents.session = session ?? {
    clearCache: async () => { cleared.push('cache'); },
    clearStorageData: async opts => { cleared.push(opts); },
  };
  const win = { webContents, isDestroyed: () => false, loadFile: async (...args) => files.push(args), loadURL: async next => urls.push(next) };
  context.attachLoadFailureHandlers(win);
  return { files, urls, reloads, cleared, webContents };
}

test('CSS ausente en did-finish-load limpia solo caché/SW y recarga una sola vez', async () => {
  const w = assetWindowFixture({ results: [{ missingCss: true }, { missingCss: false }] });
  w.webContents.emit('did-finish-load');
  await flushMicrotasks();
  assert.deepEqual(JSON.parse(JSON.stringify(w.cleared)), ['cache', { storages: ['serviceworkers', 'cachestorage'] }]);
  assert.equal(w.reloads.length, 1);
  assert.equal(w.files.length, 0);
  w.webContents.emit('did-finish-load');
  await flushMicrotasks();
  assert.equal(w.reloads.length, 1);
  assert.equal(w.files.length, 0);
});

test('CSS ausente persistente tras recuperación muestra offline sin bucles y permite reintento', async () => {
  const w = assetWindowFixture({ results: [{ missingCss: true }, { missingCss: true }, { missingCss: true }] });
  w.webContents.emit('did-finish-load');
  await flushMicrotasks();
  assert.equal(w.reloads.length, 1);
  assert.equal(w.files.length, 0);
  w.webContents.emit('did-start-navigation', {}, origins[0] + '/', false, true);
  w.webContents.emit('did-finish-load');
  await flushMicrotasks();
  assert.equal(w.reloads.length, 1);
  assert.equal(w.files.length, 1);
  w.webContents.emit('did-start-navigation', {}, origins[0] + '/', false, true);
  w.webContents.emit('did-finish-load');
  await flushMicrotasks();
  assert.equal(w.reloads.length, 2);
});

test('página con CSS cargado no limpia caché ni recarga', async () => {
  const w = assetWindowFixture({ results: [{ missingCss: false }] });
  w.webContents.emit('did-finish-load');
  await flushMicrotasks();
  assert.equal(w.cleared.length, 0);
  assert.equal(w.reloads.length, 0);
  assert.equal(w.files.length, 0);
});

