"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { EventEmitter } = require("node:events");
const { mkdtemp, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const { dockBounds, isLocalSender, readEnabled, registerSurface } = require("./surface.cjs");
const { registerNativeOffice } = require("./host.cjs");

test("el panel local exige su propio WebContents, URL exacta y frame principal", async () => {
  const origin = "https://atlantium.vercel.app";
  const remoteFrame = { url: origin + "/documents" };
  const remote = { mainFrame: remoteFrame, getURL: () => remoteFrame.url };
  const win = { webContents: remote, isDestroyed: () => false };
  const url = "file:///atlantium/libreoffice/panel.html?page=documents";
  const frame = { url };
  const contents = { mainFrame: frame, isDestroyed: () => false };
  const surface = { win, contents, url, visible: true };
  const local = { sender: contents, senderFrame: frame };
  const spoof = { sender: remote, senderFrame: { url } };
  const handlers = new Map();
  registerNativeOffice({
    ipcMain: { handle: (channel, handler) => handlers.set(channel, handler) },
    getWindow: () => win, origin, dialog: {}, isLocalSender,
    getSurface: page => page === "/documents" ? surface : null,
  });
  const command = handlers.get("libreoffice:experiment");
  assert.equal((await command(local, "status")).enabled, true);
  for (const event of [spoof, { sender: contents, senderFrame: { url } }, { sender: remote, senderFrame: remoteFrame }]) {
    await assert.rejects(command(event, "status"), /no autorizado/);
    await assert.rejects(handlers.get("libreoffice:installation")(event, "install"), /no autorizado/);
  }
  frame.url += "#changed";
  await assert.rejects(command(local, "status"), /no autorizado/);
  frame.url = url;
  surface.visible = false;
  await assert.rejects(command(local, "status"), /no autorizado/);
  surface.visible = true;
  remoteFrame.url = origin + "/settings";
  await assert.rejects(command(local, "status"), /no autorizado/);
});

test("recorta el borde inferior del panel y rechaza coordenadas fuera del contenido", () => {
  assert.deepEqual(dockBounds([200, 300, 1060, 1000], [1200, 900], 1),
    { x: 200, y: 300, width: 860, height: 600 });
  assert.deepEqual(dockBounds([200, 300, 800, 700], [1200, 900], 1.25),
    { x: 250, y: 375, width: 750, height: 500 });
  assert.equal(dockBounds([-1, 200, 1000, 900], [1200, 900], 1), null);
  assert.equal(dockBounds([200, 850, 1000, 900], [1200, 900], 1), null);
});

test("el interruptor en Ajustes activa y desactiva LibreOffice en vivo sin reiniciar y sincroniza resize", async () => {
  const userData = await mkdtemp(join(tmpdir(), "atlantium-lo-surface-"));
  const origin = "https://atlantium.vercel.app";
  const handlers = new Map();
  let dockRect = [100, 120, 900, 620];
  let contentSize = [1200, 900];
  let enabled = false;

  const winEmitter = new EventEmitter();
  const webEmitter = new EventEmitter();
  const remoteFrame = {
    url: origin + "/documents",
    executeJavaScript: async () => ({ rect: dockRect, dark: false, font: 14 }),
  };
  const remoteContents = Object.assign(webEmitter, {
    mainFrame: remoteFrame,
    getURL: () => remoteFrame.url,
    getZoomFactor: () => 1,
  });
  const childViews = [];
  const win = Object.assign(winEmitter, {
    webContents: remoteContents,
    isDestroyed: () => false,
    isMinimized: () => false,
    getContentSize: () => contentSize,
    contentView: {
      addChildView: view => childViews.push(view),
      removeChildView: view => {
        const idx = childViews.indexOf(view);
        if (idx >= 0) childViews.splice(idx, 1);
      },
    },
  });

  class FakeWebContentsView {
    constructor() {
      this.bounds = { x: 0, y: 0, width: 0, height: 0 };
      this.visible = false;
      this.loadedUrl = "";
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: { url: "" },
        isDestroyed: () => false,
        setWindowOpenHandler: () => {},
        loadURL: async url => {
          this.loadedUrl = url;
          this.webContents.mainFrame.url = url;
        },
        getURL: () => this.loadedUrl,
        executeJavaScript: async () => {},
        close: () => {},
      });
    }
    getBounds() { return this.bounds; }
    setBounds(next) { this.bounds = next; }
    setVisible(next) { this.visible = next; }
  }

  const fakeSession = {
    fromPartition: () => ({
      setPermissionCheckHandler: () => {},
      setPermissionRequestHandler: () => {},
      on: () => {},
      webRequest: { onBeforeRequest: () => {} },
    }),
  };

  try {
    const getSurface = registerSurface({
      app: { getPath: () => userData },
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      WebContentsView: FakeWebContentsView,
      session: fakeSession,
      shell: { openExternal: async () => {} },
      getWindow: () => win,
      origin,
      enabled: () => enabled,
      onEnabledChange: next => { enabled = Boolean(next); },
    });

    registerNativeOffice({
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      dialog: {},
      getWindow: () => win,
      getSurface,
      isLocalSender,
      origin,
      editorEnabled: () => enabled,
    });

    const panelHandler = handlers.get("libreoffice:panel");
    const prefsHandler = handlers.get("libreoffice:preferences");
    const docsEvent = { sender: remoteContents, senderFrame: remoteFrame };

    // Inicialmente desactivado en /documents
    assert.deepEqual(await panelHandler(docsEvent, "status"), { enabled: false });

    // En /settings se muestra el panel y se activa en vivo
    remoteFrame.url = origin + "/settings";
    const settingsEvent = { sender: remoteContents, senderFrame: remoteFrame };
    assert.deepEqual(await panelHandler(settingsEvent, "show"), { enabled: true });
    const settingsSurface = getSurface("/settings");
    assert.ok(settingsSurface);
    await new Promise(resolve => setTimeout(resolve, 160));
    assert.equal(settingsSurface.visible, true);

    const localSettingsEvent = {
      sender: settingsSurface.contents,
      senderFrame: settingsSurface.contents.mainFrame,
    };
    const toggledOn = await prefsHandler(localSettingsEvent, "set", true);
    assert.deepEqual(toggledOn, { enabled: true, applied: true });
    assert.equal(readEnabled(userData), true);
    assert.equal(enabled, true);

    // Sin reiniciar, /documents ahora reporta enabled: true y acepta comandos
    await panelHandler(settingsEvent, "hide");
    remoteFrame.url = origin + "/documents";
    assert.deepEqual(await panelHandler(docsEvent, "status"), { enabled: true });
    await panelHandler(docsEvent, "show");
    const docsSurface = getSurface("/documents");
    assert.ok(docsSurface);

    // Sincronización inmediata al emitir resize y maximize
    dockRect = [80, 100, 1080, 700];
    contentSize = [1440, 900];
    win.emit("resize");
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(docsSurface.view.getBounds(), { x: 80, y: 100, width: 1000, height: 600 });

    const localDocsEvent = {
      sender: docsSurface.contents,
      senderFrame: docsSurface.contents.mainFrame,
    };
    assert.equal((await handlers.get("libreoffice:experiment")(localDocsEvent, "status")).enabled, true);

    // Limpieza de listeners al ocultar
    await panelHandler(docsEvent, "hide");
    assert.equal(getSurface("/documents"), null);
    assert.equal(win.listenerCount("resize"), 0);
    assert.equal(win.listenerCount("maximize"), 0);
    assert.equal(win.listenerCount("unmaximize"), 0);
    assert.equal(win.listenerCount("restore"), 0);
  } finally {
    await rm(userData, { force: true, recursive: true });
  }
});
