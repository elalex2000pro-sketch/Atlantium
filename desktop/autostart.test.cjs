const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");

const source = fs.readFileSync(path.join(__dirname, "main.js"), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));

function createAutostartContext({
  platform = "win32",
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlantium-autostart-")),
  initialLoginSettings = { openAtLogin: false, executableWillLaunchAtLogin: false },
  smoke = false,
  nativeOffice = false,
} = {}) {
  const loginCalls = [];
  let loginState = { ...initialLoginSettings };

  const app = {
    getPath: (name) => {
      assert.equal(name, "userData");
      return userDataDir;
    },
    getLoginItemSettings: (opts) => {
      loginCalls.push({ method: "get", opts });
      return { ...loginState };
    },
    setLoginItemSettings: (opts) => {
      loginCalls.push({ method: "set", opts });
      loginState = {
        openAtLogin: Boolean(opts?.openAtLogin),
        executableWillLaunchAtLogin: Boolean(opts?.openAtLogin),
      };
    },
  };

  const context = vm.createContext({
    fs,
    path,
    console,
    process: { platform, argv: ["Atlantium.exe"], versions: { chrome: "120.0.0.0" } },
    app,
    SMOKE: smoke,
    NATIVE_OFFICE: nativeOffice,
    setLoginStateForTest: (next) => {
      loginState = { ...loginState, ...next };
    },
  });

  const block = source.slice(
    source.indexOf('const AUTOSTART_ARG = "--autostart";'),
    source.indexOf("function getWindowFrame("),
  );
  vm.runInContext(block, context);

  return { context, userDataDir, loginCalls };
}

test("el experimento no lee ni modifica el inicio automático de Windows", () => {
  const { context, userDataDir, loginCalls } = createAutostartContext({ nativeOffice: true });
  try {
    assert.deepEqual(plain(context.getAutostartState()), {
      supported: false,
      openAtLogin: false,
      startMinimized: false,
    });
    assert.equal(context.setAutostartState({ openAtLogin: true, startMinimized: true }).ok, false);
    assert.equal(context.shouldStartWindowMinimized(["Atlantium.exe", "--autostart"]), false);
    assert.deepEqual(loginCalls, []);
    assert.deepEqual(fs.readdirSync(userDataDir), []);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("guardar el marco conserva la ventana, las preferencias de arranque y el marco exigido por LibreOffice", () => {
  const { context, userDataDir } = createAutostartContext();
  try {
    const mainFrame = {};
    const webContents = { mainFrame };
    const win = { webContents };
    const event = { sender: webContents, senderFrame: mainFrame };
    Object.assign(context, {
      mainWindow: win,
      BrowserWindow: { fromWebContents: () => win },
      isTrustedRenderer: () => true,
    });
    vm.runInContext(`
      windowFrames.set(mainWindow, { effectiveCustomTitlebar: false, requiresNativeFrame: true });
    `, context);
    vm.runInContext(source.slice(
      source.indexOf("function getWindowFrame("),
      source.indexOf("function registerWindowControls("),
    ), context);

    context.writeWindowPreferences({ openAtLogin: true, startMinimized: true });
    assert.deepEqual(plain(context.saveCustomTitlebar(event, false)), {
      ok: true, effectiveCustomTitlebar: false, preferredCustomTitlebar: false,
      requiresNativeFrame: true, useCustomTitlebar: false,
    });
    assert.equal(context.saveCustomTitlebar(event, true).preferredCustomTitlebar, true);
    assert.equal(context.getWindowTitlebarState(event).effectiveCustomTitlebar, false);
    assert.deepEqual(plain(context.readWindowPreferences()), {
      useCustomTitlebar: true, openAtLogin: true, startMinimized: true,
    });
    assert.equal(context.saveCustomTitlebar(event, "false").ok, false);
    assert.throws(() => context.saveCustomTitlebar({ ...event, senderFrame: {} }, false), /Origen no autorizado/);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("nueva instalación: autostart y startMinimized desactivados por defecto", () => {
  const { context, userDataDir } = createAutostartContext();
  try {
    const prefs = plain(context.readWindowPreferences());
    assert.deepEqual(prefs, {
      useCustomTitlebar: true,
      openAtLogin: false,
      startMinimized: false,
    });
    assert.deepEqual(plain(context.getAutostartState()), {
      supported: true,
      openAtLogin: false,
      startMinimized: false,
    });
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("instalación actualizada: conserva useCustomTitlebar previo y añade defaults seguros", () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlantium-autostart-upgrade-"));
  try {
    fs.writeFileSync(
      path.join(userDataDir, "window-preferences.json"),
      JSON.stringify({ useCustomTitlebar: false }, null, 2),
      "utf8",
    );
    const { context } = createAutostartContext({ userDataDir });
    assert.deepEqual(plain(context.readWindowPreferences()), {
      useCustomTitlebar: false,
      openAtLogin: false,
      startMinimized: false,
    });
    // Actualizar solo useCustomTitlebar después no borra openAtLogin ni startMinimized.
    context.setAutostartState({ openAtLogin: true, startMinimized: true });
    context.writeWindowPreferences({ useCustomTitlebar: true });
    assert.deepEqual(plain(context.readWindowPreferences()), {
      useCustomTitlebar: true,
      openAtLogin: true,
      startMinimized: true,
    });
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("activación, desactivación, estado real del sistema y persistencia entre reinicios", () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlantium-autostart-persist-"));
  try {
    const firstRun = createAutostartContext({ userDataDir });
    const enabled = plain(
      firstRun.context.setAutostartState({
        openAtLogin: true,
        startMinimized: true,
      }),
    );
    assert.deepEqual(enabled, {
      ok: true,
      supported: true,
      openAtLogin: true,
      startMinimized: true,
    });
    assert.deepEqual(plain(firstRun.loginCalls.at(-2)), {
      method: "set",
      opts: { openAtLogin: true, args: ["--autostart"] },
    });

    // Nuevo arranque simulado leyendo el mismo perfil de usuario.
    const secondRun = createAutostartContext({
      userDataDir,
      initialLoginSettings: { openAtLogin: true, executableWillLaunchAtLogin: true },
    });
    assert.deepEqual(plain(secondRun.context.getAutostartState()), {
      supported: true,
      openAtLogin: true,
      startMinimized: true,
    });

    // Si Windows desactiva el arranque desde el Administrador de tareas, refleja el estado real.
    secondRun.context.setLoginStateForTest({
      openAtLogin: true,
      executableWillLaunchAtLogin: false,
    });
    assert.equal(secondRun.context.getAutostartState().openAtLogin, false);

    // Desactivar desde Ajustes limpia los argumentos nativos y persiste.
    const disabled = plain(secondRun.context.setAutostartState({ openAtLogin: false }));
    assert.deepEqual(disabled, {
      ok: true,
      supported: true,
      openAtLogin: false,
      startMinimized: true,
    });
    assert.deepEqual(plain(secondRun.loginCalls.at(-2)), {
      method: "set",
      opts: { openAtLogin: false, args: [] },
    });
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("inicio minimizado solo cuando se ejecuta con --autostart y preferencia activa", () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlantium-autostart-min-"));
  try {
    const { context } = createAutostartContext({ userDataDir });
    context.setAutostartState({ openAtLogin: true, startMinimized: true });

    assert.equal(context.shouldStartWindowMinimized(["Atlantium.exe", "--autostart"]), true);
    assert.equal(context.shouldStartWindowMinimized(["Atlantium.exe"]), false);

    context.setAutostartState({ startMinimized: false });
    assert.equal(context.shouldStartWindowMinimized(["Atlantium.exe", "--autostart"]), false);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("createWindow minimiza en ready-to-show solo con startMinimized y muestra normal en apertura manual", () => {
  const readyStart = source.indexOf('  win.once("ready-to-show", () => {');
  const readyEnd = source.indexOf('  win.webContents.on("did-finish-load"', readyStart);
  const readyBlock = source.slice(readyStart, readyEnd);

  const runReadyToShow = ({ startMinimized }) => {
    const events = [];
    const win = new EventEmitter();
    win.minimize = () => events.push("minimize");
    win.maximize = () => events.push("maximize");
    win.setFullScreen = () => events.push("fullscreen");
    win.show = () => events.push("show");

    const ctx = vm.createContext({
      win,
      SMOKE: false,
      startMinimized,
      maximized: false,
      fullScreen: false,
    });
    vm.runInContext(readyBlock, ctx);
    win.emit("ready-to-show");
    return events;
  };

  assert.deepEqual(runReadyToShow({ startMinimized: true }), ["minimize"]);
  assert.deepEqual(runReadyToShow({ startMinimized: false }), ["show"]);
});

test("entornos no compatibles devuelven supported=false y no modifican login items", () => {
  const { context, userDataDir, loginCalls } = createAutostartContext({ platform: "linux" });
  try {
    assert.deepEqual(plain(context.getAutostartState()), {
      supported: false,
      openAtLogin: false,
      startMinimized: false,
    });
    assert.deepEqual(plain(context.setAutostartState({ openAtLogin: true, startMinimized: true })), {
      ok: false,
      error: "El inicio automático solo es compatible con Windows.",
      supported: false,
      openAtLogin: false,
      startMinimized: false,
    });
    assert.equal(context.shouldStartWindowMinimized(["atlantium", "--autostart"]), false);
    assert.equal(loginCalls.length, 0);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("cambiar solo startMinimized no reactiva autostart si Windows lo desactivó", () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlantium-autostart-tm-"));
  try {
    // El usuario activó autostart antes, pero luego lo desactivó en el Administrador de tareas.
    fs.writeFileSync(
      path.join(userDataDir, "window-preferences.json"),
      JSON.stringify({ useCustomTitlebar: true, openAtLogin: true, startMinimized: false }),
      "utf8",
    );
    const { context, loginCalls } = createAutostartContext({
      userDataDir,
      initialLoginSettings: { openAtLogin: true, executableWillLaunchAtLogin: false },
    });

    const result = plain(context.setAutostartState({ startMinimized: true }));
    assert.deepEqual(result, {
      ok: true,
      supported: true,
      openAtLogin: false,
      startMinimized: true,
    });
    // No se debe haber llamado a setLoginItemSettings ni reactivado autostart.
    assert.equal(loginCalls.some((c) => c.method === "set"), false);
    assert.equal(context.readWindowPreferences().openAtLogin, false);
    assert.equal(context.readWindowPreferences().startMinimized, true);
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test("si falla la escritura en window-preferences.json, devuelve ok=false y revierte login item", () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlantium-autostart-ioerr-"));
  try {
    const loginCalls = [];
    let loginState = { openAtLogin: false, executableWillLaunchAtLogin: false };
    const failingFs = {
      ...fs,
      writeFileSync: () => {
        throw new Error("EACCES: permission denied");
      },
    };
    const context = vm.createContext({
      fs: failingFs,
      path,
      console: { ...console, error: () => {} },
      process: { platform: "win32", argv: ["Atlantium.exe"], versions: { chrome: "120.0.0.0" } },
      app: {
        getPath: () => userDataDir,
        getLoginItemSettings: (opts) => {
          loginCalls.push({ method: "get", opts });
          return { ...loginState };
        },
        setLoginItemSettings: (opts) => {
          loginCalls.push({ method: "set", opts });
          loginState = {
            openAtLogin: Boolean(opts?.openAtLogin),
            executableWillLaunchAtLogin: Boolean(opts?.openAtLogin),
          };
        },
      },
      SMOKE: false,
      NATIVE_OFFICE: false,
    });
    const block = source.slice(
      source.indexOf('const AUTOSTART_ARG = "--autostart";'),
      source.indexOf("function getWindowFrame("),
    );
    vm.runInContext(block, context);

    const res = plain(context.setAutostartState({ openAtLogin: true, startMinimized: true }));
    assert.equal(res.ok, false);
    assert.equal(typeof res.error, "string");
    assert.equal(res.openAtLogin, false);
    assert.equal(res.startMinimized, false);
    // Se intentó activar y luego revertir a false tras fallar el guardado.
    assert.deepEqual(
      loginCalls.filter((c) => c.method === "set").map((c) => c.opts.openAtLogin),
      [true, false],
    );
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
