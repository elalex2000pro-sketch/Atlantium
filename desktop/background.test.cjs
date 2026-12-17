const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");

function fixture(prefs = { background: true }) {
  const calls = [];
  const frame = {};
  const mainWindow = {
    webContents: { mainFrame: frame },
    isDestroyed: () => false, isMinimized: () => false,
    isVisible: () => false,
    hide: () => calls.push("hide"), show: () => calls.push("show"), focus() {},
  };
  class Tray extends EventEmitter {
    constructor() { super(); calls.push("tray"); }
    setToolTip() {}
    setContextMenu(items) { this.items = items; }
    destroy() { calls.push("destroy"); }
  }
  class Notification extends EventEmitter {
    static isSupported() { return true; }
    show() { calls.push("notice"); }
  }
  let preference;
  const ctx = vm.createContext({
    Tray, Notification, mainWindow, process: { platform: "win32" },
    app: { quit: () => calls.push("quit") }, Menu: { buildFromTemplate: items => items },
    SMOKE: false, NATIVE_OFFICE: false, ICON_PATH: "", console: { warn() {} },
    readWindowPreferences: () => prefs,
    writeWindowPreferences: patch => Object.assign(prefs, patch),
    ipcMain: { handle: (_, fn) => { preference = fn; } }, isTrustedRenderer: e => e.trusted,
  });
  const block = (start, end) => source.slice(source.indexOf(start), source.indexOf(end));
  vm.runInContext(block("let tray =", "const AUTOSTART_ARG") +
    block('ipcMain.handle("background:preference"', 'ipcMain.handle("autostart:get"'), ctx);
  const event = { sender: mainWindow.webContents, senderFrame: frame, trusted: true };
  const close = () => ctx.closeToTray({ preventDefault: () => calls.push("prevent") });
  return { calls, ctx, event, close, preference };
}

for (const platform of ["win32", "darwin", "linux"]) {
  test(`${platform}: solo una preferencia explícita activa la bandeja`, () => {
    for (const prefs of [{}, { backgroundExplained: true }, { background: "true" },
      { background: false }, { background: true }]) {
      const { calls, ctx, close, event, preference } = fixture(prefs);
      ctx.process.platform = platform;
      const enabled = prefs.background === true;
      assert.equal(preference(event), enabled);
      close();
      assert.equal(calls.includes("prevent"), enabled);
      assert.equal(calls.includes("tray"), enabled);
    }
  });
}

test("reutiliza la bandeja, explica una vez y permite abrir y salir", () => {
  const { calls, ctx, close } = fixture();
  close();
  const tray = vm.runInContext("tray", ctx);
  tray.emit("click");
  close();
  tray.items[0].click();
  tray.items[2].click();
  vm.runInContext("quitting = true", ctx);
  close();
  assert.deepEqual(calls, ["tray","prevent","hide","notice","show","prevent","hide","show","quit"]);
});

test("solo el marco principal de confianza cambia el ajuste y desactivar recupera la ventana", () => {
  const { calls, event, preference, close } = fixture();
  assert.equal(preference(event), true);
  assert.throws(() => preference({ ...event, trusted: false }, false));
  assert.throws(() => preference({ ...event, senderFrame: {} }, false));
  assert.throws(() => preference(event, "false"));
  close();
  assert.equal(preference(event, false), false);
  close();
  assert.deepEqual(calls, ["tray","prevent","hide","notice","show","destroy"]);
});

test("si falla la bandeja se conserva el cierre normal", () => {
  const { calls, ctx, close } = fixture();
  ctx.Tray = class { constructor() { throw Error("unavailable"); } };
  close();
  assert.deepEqual(calls, []);
});

test("reiniciar y cambiar el marco conserva segundo plano y el inicio automático", () => {
  let saved;
  const ctx = vm.createContext({
    app: { getPath: () => "/test" }, path,
    fs: {
      readFileSync: () => saved,
      writeFileSync: (_, data) => { saved = data; },
    },
  });
  vm.runInContext(source.slice(source.indexOf("function windowPreferencesPath("),
    source.indexOf("function isAutostartSupported(")), ctx);
  ctx.writeWindowPreferences({ openAtLogin: true, startMinimized: true });
  ctx.writeWindowPreferences({ background: false, backgroundExplained: true });
  ctx.writeWindowPreferences({ useCustomTitlebar: false });
  assert.deepEqual(JSON.parse(saved), {
    openAtLogin: true, startMinimized: true, useCustomTitlebar: false,
    background: false, backgroundExplained: true,
  });
  assert.equal(ctx.readWindowPreferences().background, false);
});
