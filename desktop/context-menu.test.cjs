"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const {
  isSafeExternalUrl,
  resolveSpellCheckerLanguages,
  buildContextMenuTemplate,
  attachContextMenu,
} = require("./context-menu.cjs");

function createMockWebContents() {
  const replaced = [];
  const addedWords = [];
  const copiedImages = [];
  const webContents = Object.assign(new EventEmitter(), {
    replaceMisspelling(word) {
      replaced.push(word);
    },
    copyImageAt(x, y) {
      copiedImages.push([x, y]);
    },
    session: {
      addWordToSpellCheckerDictionary(word) {
        addedWords.push(word);
      },
    },
  });
  return { webContents, replaced, addedWords, copiedImages };
}

test("campo editable con palabra mal escrita muestra sugerencias, añadir al diccionario y edición", () => {
  const { webContents, replaced, addedWords } = createMockWebContents();
  const template = buildContextMenuTemplate(
    {
      isEditable: true,
      misspelledWord: "correjir",
      dictionarySuggestions: ["corregir", "corregirá", "corregido", "d", "e", "f", "g"],
      editFlags: {
        canUndo: true,
        canRedo: false,
        canCut: true,
        canCopy: true,
        canPaste: true,
        canDelete: true,
        canSelectAll: true,
      },
    },
    webContents,
  );

  // Máximo 6 sugerencias
  const labels = template.filter((item) => item.label).map((item) => item.label);
  assert.deepEqual(labels.slice(0, 6), ["corregir", "corregirá", "corregido", "d", "e", "f"]);
  assert.equal(labels.includes("g"), false);
  assert.equal(labels.includes("Añadir al diccionario"), true);

  template[0].click();
  assert.deepEqual(replaced, ["corregir"]);

  const addWordItem = template.find((item) => item.label === "Añadir al diccionario");
  addWordItem.click();
  assert.deepEqual(addedWords, ["correjir"]);

  const roles = template.filter((item) => item.role).map((item) => [item.role, item.enabled]);
  assert.deepEqual(roles, [
    ["undo", true],
    ["redo", false],
    ["cut", true],
    ["copy", true],
    ["paste", true],
    ["pasteAndMatchStyle", true],
    ["delete", true],
    ["selectAll", true],
  ]);
});

test("campo editable con palabra mal escrita sin sugerencias muestra aviso deshabilitado", () => {
  const { webContents, addedWords } = createMockWebContents();
  const template = buildContextMenuTemplate(
    {
      isEditable: true,
      misspelledWord: "xyzabc",
      dictionarySuggestions: [],
      editFlags: {},
    },
    webContents,
  );

  assert.equal(template[0].label, "Sin sugerencias");
  assert.equal(template[0].enabled, false);
  const addWordItem = template.find((item) => item.label === "Añadir al diccionario");
  assert.ok(addWordItem);
  addWordItem.click();
  assert.deepEqual(addedWords, ["xyzabc"]);
});

test("campo editable sin errores respeta editFlags", () => {
  const { webContents } = createMockWebContents();
  const template = buildContextMenuTemplate(
    {
      isEditable: true,
      editFlags: {
        canUndo: false,
        canRedo: true,
        canCut: false,
        canCopy: false,
        canPaste: true,
        canDelete: false,
        canSelectAll: true,
      },
    },
    webContents,
  );

  assert.equal(template.some((item) => item.label === "Añadir al diccionario"), false);
  const byRole = Object.fromEntries(template.filter((i) => i.role).map((i) => [i.role, i.enabled]));
  assert.deepEqual(byRole, {
    undo: false,
    redo: true,
    cut: false,
    copy: false,
    paste: true,
    pasteAndMatchStyle: true,
    delete: false,
    selectAll: true,
  });
});

test("texto seleccionado no editable ofrece copiar y seleccionar todo", () => {
  const { webContents } = createMockWebContents();
  const template = buildContextMenuTemplate(
    {
      isEditable: false,
      selectionText: "Texto de prueba",
      editFlags: { canCopy: true, canSelectAll: true },
    },
    webContents,
  );

  assert.deepEqual(
    template.map((item) => item.role),
    ["copy", "selectAll"],
  );
});

test("enlaces seguros ofrecen abrir y copiar; esquemas inseguros se ignoran", () => {
  assert.equal(isSafeExternalUrl("https://example.com"), true);
  assert.equal(isSafeExternalUrl("http://example.com"), true);
  assert.equal(isSafeExternalUrl("mailto:test@example.com"), true);
  assert.equal(isSafeExternalUrl("javascript:alert(1)"), false);
  assert.equal(isSafeExternalUrl("file:///etc/passwd"), false);

  const opened = [];
  const copied = [];
  const { webContents } = createMockWebContents();
  const template = buildContextMenuTemplate(
    {
      isEditable: false,
      linkURL: "https://atlantium.vercel.app/docs",
    },
    webContents,
    {
      openExternal: (url) => opened.push(url),
      clipboard: { writeText: (text) => copied.push(text) },
    },
  );

  assert.deepEqual(
    template.map((item) => item.label),
    ["Abrir enlace en el navegador", "Copiar enlace"],
  );
  template[0].click();
  template[1].click();
  assert.deepEqual(opened, ["https://atlantium.vercel.app/docs"]);
  assert.deepEqual(copied, ["https://atlantium.vercel.app/docs"]);

  const unsafeTemplate = buildContextMenuTemplate(
    { isEditable: false, linkURL: "javascript:alert(1)" },
    webContents,
    {
      openExternal: (url) => opened.push(url),
      clipboard: { writeText: (text) => copied.push(text) },
    },
  );
  assert.deepEqual(unsafeTemplate, []);
});

test("imagen ofrece copiar imagen en las coordenadas indicadas", () => {
  const { webContents, copiedImages } = createMockWebContents();
  const template = buildContextMenuTemplate(
    {
      isEditable: false,
      mediaType: "image",
      x: 120,
      y: 240,
    },
    webContents,
  );

  assert.equal(template.length, 1);
  assert.equal(template[0].label, "Copiar imagen");
  template[0].click();
  assert.deepEqual(copiedImages, [[120, 240]]);
});

test("zona vacía devuelve lista vacía y attachContextMenu es idempotente", () => {
  const { webContents } = createMockWebContents();
  const popups = [];
  const built = [];
  const mockMenu = {
    buildFromTemplate(tpl) {
      built.push(tpl);
      return {
        popup(opts) {
          popups.push(opts);
        },
      };
    },
  };
  const ownerWindow = { isDestroyed: () => false };
  const mockBrowserWindow = { fromWebContents: () => ownerWindow };

  assert.equal(attachContextMenu(webContents, { BrowserWindow: mockBrowserWindow, Menu: mockMenu }), true);
  assert.equal(attachContextMenu(webContents, { BrowserWindow: mockBrowserWindow, Menu: mockMenu }), false);

  webContents.emit("context-menu", {}, { isEditable: false, selectionText: "   " });
  assert.equal(built.length, 0);
  assert.equal(popups.length, 0);

  webContents.emit("context-menu", {}, { isEditable: true, editFlags: { canPaste: true } });
  assert.equal(built.length, 1);
  assert.equal(popups.length, 1);
  assert.equal(popups[0].window, ownerWindow);
});

test("resolveSpellCheckerLanguages prioriza preferencias del sistema y normaliza prefijos", () => {
  const available = ["es-ES", "en-US", "fr-FR", "de-DE"];
  assert.deepEqual(resolveSpellCheckerLanguages(["es-419", "en-GB", "es-ES"], available), [
    "es-ES",
    "en-US",
  ]);
  assert.deepEqual(resolveSpellCheckerLanguages(["ja-JP"], available), ["es-ES", "en-US"]);
  assert.deepEqual(resolveSpellCheckerLanguages(["en-US"], ["pt-BR"]), []);
  assert.deepEqual(resolveSpellCheckerLanguages(["es-ES"], []), []);
});
