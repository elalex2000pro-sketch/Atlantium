const test = require('node:test');
require('./robustness.test.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const config = require('./package.json');
const source = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8');

test('el perfil legado se fija antes del actualizador, nombre y sesiones', () => {
  const paths = {}, events = [];
  const app = {
    getPath(name) { assert.equal(name, 'appData'); return '/isolated/app-data'; },
    setPath(name, value) { paths[name] = value; events.push(name); },
    setName(name) { assert.equal(name, 'MiiBoo'); events.push('name'); },
  };
  vm.runInNewContext(source.slice(0, source.indexOf('// electron-updater')), {
    URL,
    process: { env: {} },
    require(name) {
      if (name === 'electron') return { app };
      if (name === 'node:path') return path;
      if (name === './libreoffice/host.cjs') return { isLocalExperiment: () => false };
      if (name === 'node:fs') return { mkdirSync(value) { assert.equal(value, path.join('/isolated/app-data', 'academic-autopilot-desktop')); } };
      throw Error(name);
    },
  });
  assert.equal(paths.userData, path.join('/isolated/app-data', 'academic-autopilot-desktop'));
  assert.equal(paths.sessionData, paths.userData);
  assert.deepEqual(events, ['userData', 'sessionData', 'name']);
  assert.match(source, /const PARTITION = NATIVE_OFFICE \? "atlantium-libreoffice-experiment" : "persist:academic-autopilot"/);
  assert.match(source, /partition: PARTITION/);
  assert.match(source, /setAppUserModelId\("com\.academicautopilot\.desktop\.iconfix1"\)/);
  assert.match(source, /process\.env\.AUTOPILOT_APP_URL \|\| "https:\/\/academicautopilot\.vercel\.app"/);
  assert.match(source, /TRUSTED_ORIGINS = new Set\(\[APP_ORIGIN, "https:\/\/academicautopilot\.vercel\.app", "https:\/\/atlantium\.vercel\.app"\]\)/);
});

test('el feed público cambia a Atlantium-Releases sin cambiar identidad ni instaladores', () => {
  assert.equal(config.name, 'academic-autopilot-desktop');
  assert.equal(config.version, require('../frontend/package.json').version);
  assert.equal(config.build.productName, 'MiiBoo');
  assert.equal(config.build.appId, 'com.academicautopilot.desktop.iconfix1');
  assert.equal(config.build.win.executableName, 'Academic Autopilot 1310');
  assert.equal(config.build.win.artifactName, 'Academic-Autopilot-Setup.exe');
  assert.equal(config.build.mac.artifactName, 'Academic-Autopilot-${version}-mac.${ext}');
  assert.equal(config.build.nsis.guid, '7D4A2C91-3B6E-4F8A-9C1D-2E5B7A9F4C60');
  assert.equal(config.build.nsis.shortcutName, 'MiiBoo');
  assert.equal(config.description, 'App de escritorio de MiiBoo');
  assert.equal(config.author, 'MiiBoo');
  assert.equal(config.build.copyright, 'Copyright © 2026 MiiBoo');
  assert.equal(config.build.nsis.deleteAppDataOnUninstall, false);
  assert.deepEqual(config.build.publish, [{ provider: 'github', owner: 'elalex2000pro-sketch', repo: 'Atlantium-Releases', releaseType: 'release' }]);
});

test('los iconos de escritorio e instalador coinciden con la marca MiiBoo', () => {
  const webIcon = fs.readFileSync(path.join(__dirname, '../frontend/public/icons/icon-512.png'));
  const desktopAssetIcon = fs.readFileSync(path.join(__dirname, 'assets/icon.png'));
  const desktopBuildIcon = fs.readFileSync(path.join(__dirname, 'build/icon.png'));
  const desktopIco = fs.readFileSync(path.join(__dirname, 'build/icon.ico'));
  const desktopSvg = fs.readFileSync(path.join(__dirname, 'build/icon.svg'), 'utf8');

  assert.equal(desktopAssetIcon.equals(webIcon), true);
  assert.equal(desktopBuildIcon.equals(webIcon), true);
  assert.equal(desktopIco.readUInt16LE(0), 0);
  assert.equal(desktopIco.readUInt16LE(2), 1);
  assert.ok(desktopIco.readUInt16LE(4) >= 6, 'icon.ico debe incluir múltiples resoluciones');
  assert.match(desktopSvg, /M42 32L37 40\.66L27 40\.66L22 32L27 23\.34L37 23\.34Z/);
});
