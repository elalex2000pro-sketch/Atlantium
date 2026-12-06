"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { dockBounds, isLocalSender } = require("./surface.cjs");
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
