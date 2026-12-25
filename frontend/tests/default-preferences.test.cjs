const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadInterfacePrefs() {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/lib/interface-preferences.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  vm.runInNewContext(outputText, { exports });
  return exports;
}

test("valores predeterminados seguros y normalización ante entradas inválidas (ATL-082)", () => {
  const prefs = loadInterfacePrefs();
  assert.equal(prefs.APPEARANCE_DEFAULTS.density, "detailed");
  assert.equal(prefs.APPEARANCE_DEFAULTS.textScale, 100);
  assert.equal(prefs.APPEARANCE_DEFAULTS.typography, "default");
  assert.equal(prefs.APPEARANCE_DEFAULTS.accentColor, "");
  assert.equal(prefs.EFFECT_DEFAULTS.animationSpeed, 100);
  assert.equal(prefs.EFFECT_DEFAULTS.crystalIntensity, 100);
  assert.equal(prefs.EFFECT_DEFAULTS.batterySaver, false);
  assert.equal(prefs.EFFECT_DEFAULTS.backgroundEffectsReduced, true);

  const normalized = prefs.normalizeVisualPreferences({
    density: "essential",
    accentColor: "#10b981",
    typography: "freesans",
    textScale: 115,
    animationSpeed: 125,
    crystalIntensity: 70,
    navigationMotion: false,
    batterySaver: true,
    backgroundEffectsReduced: false,
  });
  assert.equal(normalized.density, "essential");
  assert.equal(normalized.accentColor, "#10b981");
  assert.equal(normalized.typography, "freesans");
  assert.equal(normalized.textScale, 115);
  assert.equal(normalized.animationSpeed, 125);
  assert.equal(normalized.crystalIntensity, 70);
  assert.equal(normalized.navigationMotion, false);
  assert.equal(normalized.batterySaver, true);
  assert.equal(normalized.backgroundEffectsReduced, false);

  const fallback = prefs.normalizeVisualPreferences({
    accentColor: "not-a-color",
    typography: "comic-sans",
    textScale: 999,
    animationSpeed: -50,
    crystalIntensity: NaN,
  });
  assert.equal(fallback.accentColor, "");
  assert.equal(fallback.typography, "default");
  assert.equal(fallback.textScale, 125);
  assert.equal(fallback.animationSpeed, 50);
  assert.equal(fallback.crystalIntensity, 100);
});

test("SystemNotifications no solicita permiso automático al montar (ATL-082)", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/components/system-notifications.tsx"),
    "utf8",
  );
  assert.doesNotMatch(source, /ensureSystemNotificationPermission/);
  assert.match(source, /systemNotificationPermission\(\)\s*===\s*"granted"/);
});

test("ensureSystemNotificationPermission avisa al conceder permiso (ATL-082)", async () => {
  const source = fs.readFileSync(
    path.join(__dirname, "../src/lib/system-notifications.ts"),
    "utf8",
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const events = [];
  class Registration { showNotification() {} }
  const Notification = { permission: "default", async requestPermission() { return "granted"; } };
  const exports = {};
  vm.runInNewContext(outputText, {
    exports,
    Notification,
    Event: class { constructor(type) { this.type = type; } },
    ServiceWorkerRegistration: Registration,
    navigator: { serviceWorker: {} },
    window: {
      Notification,
      isSecureContext: true,
      dispatchEvent(ev) { events.push(ev.type); },
    },
  });
  assert.equal(await exports.ensureSystemNotificationPermission(), true);
  assert.deepEqual(events, ["atlantium-task-reminder-changed"]);
});
