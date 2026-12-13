"use strict";

const { contextBridge, ipcRenderer } = require("electron");
const documents = new URL(location.href).searchParams.get("page") === "documents";

function operations(channel, names) {
  return Object.fromEntries(names.map(name => [name, (...args) => ipcRenderer.invoke(channel, name, ...args)]));
}

contextBridge.exposeInMainWorld("office", documents ? {
  documents: operations("libreoffice:experiment", [
    "status", "detect", "create", "open", "openRecent", "reveal", "recover", "discardDraft", "close",
  ]),
} : {
  installation: operations("libreoffice:installation", ["status", "detect", "choose", "install", "cancel"]),
  preferences: operations("libreoffice:preferences", ["status", "set", "officialDownload"]),
});
