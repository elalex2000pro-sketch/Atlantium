const assert = require('node:assert/strict');
require('../../desktop/identity.test.cjs');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function loadTs(relative, requireModule, globals = {}) {
  const file = path.join(__dirname, '..', relative);
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, { exports, require: requireModule, process: { env: {} }, ...globals }, { filename: file });
  return exports;
}

const versions = loadTs('src/lib/app-update.ts', id => {
  assert.equal(id, '../../package.json');
  return require('../package.json');
});

async function checkMetadata(payload,desktop=false,currentVersion='1.3.46',requests=[]) {
  const client=loadTs('src/lib/app-update.ts',()=>require('../package.json'),{
    process:{env:{NEXT_PUBLIC_APP_VERSION:currentVersion}}, // versión de origen del ensayo, independiente del candidato
    Headers,AbortController,URL,setTimeout,clearTimeout,
    navigator:{userAgent:desktop?'AcademicAutopilotDesktop/1.3.46':''},
    fetch:async url=>{requests.push(url);return {ok:true,json:async()=>payload};},
  });
  return (await client.checkForUpdates()).update;
}
const asset={name:'Academic-Autopilot-Setup.exe',size:12345,browser_download_url:'https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/download/v1.4.0/Academic-Autopilot-Setup.exe'};
test('la instalación utiliza los datos de la versión pública incluso si la web va por delante', async () => {
  const { getPublishedInstaller } = loadTs('src/lib/app-update.ts', () => require('../package.json'), {
    Headers, AbortController, URL, setTimeout, clearTimeout,
    fetch: async () => ({ ok: true, json: async () => releases }),
  });
  const compatible = { tag_name: 'v1.4.0', assets: [asset] };
  const releases = [
    { tag_name: 'v1.9.0', draft: true, assets: [asset] },
    { tag_name: 'v1.8.0', prerelease: true, assets: [asset] },
    compatible,
  ];
  const legacy = await getPublishedInstaller();
  assert.equal(legacy.version, '1.4.0');
  assert.equal(legacy.sizeBytes, asset.size);
  assert.equal(legacy.downloadUrl, asset.browser_download_url);
  assert.equal(legacy.releaseUrl, versions.GITHUB_RELEASES_URL + '/tag/v1.4.0');
  const current = {
    name: 'Atlantium-Setup.exe',
    browser_download_url: asset.browser_download_url.replace(asset.name, 'Atlantium-Setup.exe'),
  };
  compatible.assets.push(current);
  const preferred = await getPublishedInstaller();
  assert.equal(preferred.downloadUrl, current.browser_download_url);
  assert.equal(preferred.sizeBytes, null);
});
test('no ofrece una descarga directa sin un instalador publicado y fiable', async () => {
  for (const fetch of [
    async () => { throw new Error('sin conexión'); },
    async () => ({ ok: false, status: 403 }),
    async () => ({ ok: true, json: async () => [{ tag_name: 'v1.4.0', assets: [] }] }),
    async () => ({ ok: true, json: async () => [{ tag_name: 'v1.4.0', assets: [
      { ...asset, browser_download_url: 'https://example.com/Atlantium-Setup.exe' },
    ] }] }),
  ]) {
    const client = loadTs('src/lib/app-update.ts', () => require('../package.json'), {
      Headers, AbortController, URL, setTimeout, clearTimeout, fetch,
    });
    assert.equal(await client.getPublishedInstaller(), null);
  }
});
const publishedManifest=require('./fixtures/version-1.4.0.json');
test('el manifiesto publicado ofrece 1.4.0 a 1.3.46 con sus datos definitivos',async()=>{
  const update=await checkMetadata(publishedManifest);
  assert.equal(update.version,'1.4.0');
  assert.equal(update.sizeBytes,112773372);
  assert.equal(publishedManifest.publishedAt,'2026-11-15T19:11:05Z');
  assert.equal(publishedManifest.enabled,true);
});
test('el manifiesto publicado no ofrece actualizar una 1.4.0 ni una superior',async()=>{
  for(const installed of ['1.4.0','1.4.1','1.5.0'])assert.equal(await checkMetadata(publishedManifest,false,installed),null);
});
test('escritorio consulta GitHub y no el manifiesto web',async()=>{
  const requests=[];
  const update=await checkMetadata([{tag_name:'v1.4.0',assets:[{...asset,size:112773372}]}],true,'1.4.0',requests);
  assert.equal(update.version,'1.4.0'); // la versión instalada procede de Electron: 1.3.46
  assert.equal(update.channel,'desktop');
  assert.equal(requests.length,1);
  assert.match(requests[0],/^https:\/\/api\.github\.com\/repos\/elalex2000pro-sketch\/Atlantium-Releases\/releases/);
  assert.equal(versions.UPDATE_REPO,'elalex2000pro-sketch/Atlantium-Releases');
  assert.equal(versions.DESKTOP_DOWNLOAD_URL,'https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/latest/download/Atlantium-Setup.exe');
  assert.equal(versions.LEGACY_DESKTOP_INSTALLER_NAME,'Academic-Autopilot-Setup.exe');
  assert.equal(versions.GITHUB_LATEST_RELEASE_URL,'https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/latest');
  const preferredUrl='https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/download/v1.8.1/Atlantium-Setup.exe';
  const both=await checkMetadata([{tag_name:'v1.8.1',assets:[{...asset,size:100},{name:'Atlantium-Setup.exe',size:200,browser_download_url:preferredUrl}]}],true,'1.8.1');
  assert.equal(both.downloadUrl,preferredUrl);
});
test('ignora borradores y preliminares incluso si falta su bandera',async()=>{
  for(const release of [{tag_name:'v1.4.0',draft:true},{tag_name:'v1.4.0',prerelease:true},{tag_name:'v1.4.0-beta.1'}])assert.equal(await checkMetadata([{...release,assets:[asset]}],true),null);
  assert.equal(await checkMetadata({version:'1.4.0-beta.1'}),null);
});
test('no inventa instaladores si faltan metadatos o la URL no es válida',async()=>{
  for(const assets of [undefined,null,[],[{name:asset.name}],[{...asset,browser_download_url:'http://github.com/file'}],[{...asset,name:'otro.exe'}]])assert.equal(await checkMetadata([{tag_name:'v1.4.0',assets}],true),null);
  for(const manifest of [null,{}, {version:42}])assert.equal(await checkMetadata(manifest),null);
});
test('el nombre y la versión de la descarga deben coincidir con la publicación', async () => {
  for (const url of [
    asset.browser_download_url.replace('v1.4.0', 'v1.3.8'),
    asset.browser_download_url.replace(asset.name, 'otro.exe'),
    asset.browser_download_url + '?alternativa',
    asset.browser_download_url.replace('github.com', 'user@github.com'),
    asset.browser_download_url.replace('Atlantium-Releases', 'Otro'),
  ]) {
    assert.equal(await checkMetadata([{
      tag_name: 'v1.4.0', assets: [{ ...asset, browser_download_url: url }],
    }], true), null);
  }
});
test('el tamaño es real o desconocido, nunca simulado',async()=>{
  assert.equal((await checkMetadata([{tag_name:'v1.4.0',assets:[asset]}],true)).sizeBytes,12345);
  for(const size of [undefined,null,-1,0,Infinity,1.5]){
    assert.equal((await checkMetadata([{tag_name:'v1.4.0',assets:[{...asset,size}]}],true)).sizeBytes,null);
    assert.equal((await checkMetadata({version:'1.4.0',sizeBytes:size})).sizeBytes,null);
  }
});
test('notas opcionales ausentes no impiden una actualización válida',async()=>{
  assert.equal((await checkMetadata({version:'1.4.0'})).notes.length,0);
  assert.equal((await checkMetadata([{tag_name:'v1.4.0',assets:[asset]}],true)).version,'1.4.0');
  for (const tag of ['desktop-v1.4.0', 'desktop/v1.4.0']) {
    const url = asset.browser_download_url.replace('v1.4.0', encodeURIComponent(tag));
    const update = await checkMetadata([{tag_name:tag,assets:[{...asset,browser_download_url:url}]}],true);
    assert.equal(update.version, '1.4.0');
    assert.equal(update.downloadUrl, url);
  }
});
const { getDesktopUpdateStatus } = loadTs('src/lib/desktop-updater.ts', id => {
  assert.equal(id, '@/lib/app-update');
  return versions;
});

function snapshot(status, version) {
  return Object.freeze({ status, version, progress: 100, transferred: 1024, total: 1024,
    bytesPerSecond: 0, releaseNotes: 'Novedades', releaseDate: null, error: null });
}

test('una 1.3.46 ya instalada no anuncia descarga, progreso ni reinicio pendientes', () => {
  for (const status of ['available', 'downloading', 'ready']) {
    assert.equal(getDesktopUpdateStatus(snapshot(status, '1.3.46'), '1.3.46'), 'current');
    assert.equal(getDesktopUpdateStatus(snapshot(status, 'v1.3.46'), '1.3.46'), 'current');
  }
});

test('una versión anterior tampoco se ofrece como actualización', () => {
  for (const status of ['available', 'downloading', 'ready']) {
    assert.equal(getDesktopUpdateStatus(snapshot(status, '1.3.45'), '1.3.46'), 'current');
    assert.equal(getDesktopUpdateStatus(snapshot(status, '1.3.9'), '1.3.10'), 'current');
  }
});

test('una versión superior conserva los tres estados y sigue disponible', () => {
  for (const status of ['available', 'downloading', 'ready']) {
    assert.equal(getDesktopUpdateStatus(snapshot(status, '1.3.47'), '1.3.46'), status);
    assert.equal(getDesktopUpdateStatus(snapshot(status, '1.3.100'), '1.3.99'), status);
  }
});

test('no oculta errores, comprobaciones ni estados deshabilitados', () => {
  for (const status of ['idle', 'checking', 'current', 'error', 'disabled']) {
    assert.equal(getDesktopUpdateStatus(snapshot(status, '1.3.46'), '1.3.46'), status);
  }
});

test('metadatos incompletos o preliminares del puente no ofrecen reiniciar', () => {
  for(const version of [null,'','desconocida','1.4.0-beta.1'])for(const status of ['available','downloading','ready'])assert.equal(getDesktopUpdateStatus(snapshot(status,version),'1.3.46'),'error');
});

test('la validación no modifica ni persiste el estado recibido de Electron', () => {
  const state = snapshot('ready', '1.3.46');
  assert.equal(getDesktopUpdateStatus(state, '1.3.46'), 'current');
  assert.equal(state.status, 'ready');
  assert.equal(state.progress, 100);
  assert.equal(state.version, '1.3.46');
});


test('el manifiesto web actual respeta el estado del lanzamiento y la version instalada',async()=>{
  const manifest=require('../public/version.json');
  assert.equal(manifest.releaseUrl,`https://github.com/elalex2000pro-sketch/Atlantium-Releases/releases/tag/v${manifest.version}`);
  const installButton=fs.readFileSync(path.join(__dirname,'../src/components/install-app-button.tsx'),'utf8');
  assert.doesNotMatch(installButton,/academic-autopilot2\.0/);
  assert.match(installButton,/getPublishedInstaller/);
  assert.doesNotMatch(installButton,/DESKTOP_DOWNLOAD_URL|107 MB|WEB_APP_VERSION/);
  assert.match(installButton,/GITHUB_LATEST_RELEASE_URL/);
  if(manifest.enabled===false){
    assert.equal(await checkMetadata(manifest,false,'0.0.0'),null);
    return;
  }
  assert.ok(Number.isSafeInteger(manifest.sizeBytes)&&manifest.sizeBytes>0);
  assert.ok(Number.isFinite(Date.parse(manifest.publishedAt)));
  assert.equal((await checkMetadata(manifest,false,'0.0.0')).version,manifest.version);
  assert.equal(await checkMetadata(manifest,false,manifest.version),null);
  assert.equal(await checkMetadata(manifest,false,'999.0.0'),null);
});

test('prepareDesktopSafeRestart verifica Cuadernos, PDF, Pizarras y Academic Office y bloquea si alguno falla', async () => {
  const plain = (value) => JSON.parse(JSON.stringify(value));
  const store = new Map();
  const win = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };
  const desktopUpdater = loadTs(
    'src/lib/desktop-updater.ts',
    (id) => {
      assert.equal(id, '@/lib/app-update');
      return versions;
    },
    { window: win, Map, Promise, Date },
  );

  // Sin editores abiertos -> reinicio seguro permitido.
  desktopUpdater.bindDesktopSafeRestartGlobal();
  assert.equal(typeof win.__atlantiumPrepareSafeRestart, 'function');
  assert.equal(win.__miibooPrepareSafeRestart, win.__atlantiumPrepareSafeRestart);
  assert.deepEqual(plain(await win.__atlantiumPrepareSafeRestart()), { ok: true, blockers: [] });

  // Cuatro editores activos: Cuadernos y Office bloqueados, PDF y Pizarras limpios tras volcar.
  const flushed = [];
  const offNotebooks = desktopUpdater.registerDesktopRestartGuard('notebooks', async () => ({
    source: 'notebooks',
    message: 'Cuadernos: conflicto pendiente.',
  }));
  const offPdf = desktopUpdater.registerDesktopRestartGuard('pdf-reader', async () => {
    flushed.push('pdf');
    return null;
  });
  const offCanvas = desktopUpdater.registerDesktopRestartGuard('canvas-workspace', async () => {
    flushed.push('canvas');
    return null;
  });
  const offOffice = desktopUpdater.registerDesktopRestartGuard('academic-office', async () => ({
    source: 'office',
    message: 'Academic Office: cambios sin sincronizar.',
  }));

  const blocked = plain(await win.__atlantiumPrepareSafeRestart());
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blockers.length, 2);
  assert.deepEqual(flushed.sort(), ['canvas', 'pdf']);

  // Una excepción inesperada en un editor también bloquea en cerrado.
  offNotebooks();
  offOffice();
  const offThrowing = desktopUpdater.registerDesktopRestartGuard('throwing', async () => {
    throw new Error('fallo inesperado de escritura');
  });
  const failClosed = plain(await desktopUpdater.prepareDesktopSafeRestart());
  assert.equal(failClosed.ok, false);
  assert.equal(failClosed.blockers.length, 1);

  // Una vez guardados todos los editores -> desbloquea el reinicio.
  offThrowing();
  const clear = plain(await win.__atlantiumPrepareSafeRestart());
  assert.deepEqual(clear, { ok: true, blockers: [] });
  offPdf();
  offCanvas();
});

test('el aplazamiento de escritorio pospone la versión actual pero avisa si se publica una versión superior', () => {
  const store = new Map();
  const win = {
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
  };
  const desktopUpdater = loadTs(
    'src/lib/desktop-updater.ts',
    (id) => {
      assert.equal(id, '@/lib/app-update');
      return versions;
    },
    { window: win, Map, Promise, Date },
  );

  assert.equal(desktopUpdater.isDesktopUpdateSnoozed('1.8.0'), false);
  desktopUpdater.snoozeDesktopUpdate('v1.8.0', 24);
  assert.equal(desktopUpdater.isDesktopUpdateSnoozed('1.8.0'), true);
  assert.equal(desktopUpdater.isDesktopUpdateSnoozed('1.7.9'), true);
  // Si aparece una versión más nueva (1.8.1), no queda silenciada por el aplazamiento de 1.8.0.
  assert.equal(desktopUpdater.isDesktopUpdateSnoozed('1.8.1'), false);
  desktopUpdater.clearDesktopUpdateSnooze();
  assert.equal(desktopUpdater.isDesktopUpdateSnoozed('1.8.0'), false);
});

