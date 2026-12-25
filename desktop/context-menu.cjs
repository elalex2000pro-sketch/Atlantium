"use strict";

const MAX_SUGGESTIONS = 6;
const MAX_SPELLCHECK_LANGUAGES = 4;
const FALLBACK_SPELLCHECK_LANGUAGES = ["es-ES", "es", "en-US"];
const SAFE_EXTERNAL_PROTOCOLS = new Set(["https:", "http:", "mailto:"]);
const attachedWebContents = new WeakSet();

function isSafeExternalUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) return false;
  try {
    const parsed = new URL(rawUrl);
    return SAFE_EXTERNAL_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

function normalizeLanguageTag(tag) {
  return String(tag || "").trim().replace(/_/g, "-").toLowerCase();
}

function findMatchingAvailableLanguage(candidate, availableLanguages) {
  const normalized = normalizeLanguageTag(candidate);
  if (!normalized) return null;

  const exact = availableLanguages.find(
    (available) => normalizeLanguageTag(available) === normalized,
  );
  if (exact) return exact;

  const base = normalized.split("-")[0];
  if (!base) return null;

  return (
    availableLanguages.find((available) => {
      const availableNorm = normalizeLanguageTag(available);
      return availableNorm === base || availableNorm.startsWith(`${base}-`);
    }) || null
  );
}

function resolveSpellCheckerLanguages(preferredLanguages, availableLanguages) {
  if (!Array.isArray(availableLanguages) || availableLanguages.length === 0) {
    return [];
  }

  const chosen = [];
  const addMatch = (candidate) => {
    if (chosen.length >= MAX_SPELLCHECK_LANGUAGES) return;
    const match = findMatchingAvailableLanguage(candidate, availableLanguages);
    if (match && !chosen.includes(match)) {
      chosen.push(match);
    }
  };

  if (Array.isArray(preferredLanguages)) {
    for (const lang of preferredLanguages) {
      addMatch(lang);
    }
  }

  if (chosen.length === 0) {
    for (const fallback of FALLBACK_SPELLCHECK_LANGUAGES) {
      addMatch(fallback);
    }
  }

  return chosen;
}

function buildContextMenuTemplate(params, webContents, options = {}) {
  if (!params || typeof params !== "object") return [];

  const { clipboard, openExternal } = options;
  const editFlags = params.editFlags || {};
  const isEditable = Boolean(params.isEditable);
  const misspelledWord =
    typeof params.misspelledWord === "string" ? params.misspelledWord.trim() : "";
  const suggestions = Array.isArray(params.dictionarySuggestions)
    ? params.dictionarySuggestions
        .filter((item) => typeof item === "string" && item.trim().length > 0)
        .slice(0, MAX_SUGGESTIONS)
    : [];
  const hasSelection =
    typeof params.selectionText === "string" && params.selectionText.trim().length > 0;
  const hasSafeLink = isSafeExternalUrl(params.linkURL);
  const isImage = params.mediaType === "image";

  const sections = [];

  if (isEditable && misspelledWord) {
    const spellItems = [];
    if (suggestions.length > 0) {
      for (const suggestion of suggestions) {
        spellItems.push({
          label: suggestion,
          click: () => {
            if (typeof webContents?.replaceMisspelling === "function") {
              webContents.replaceMisspelling(suggestion);
            }
          },
        });
      }
    } else {
      spellItems.push({
        label: "Sin sugerencias",
        enabled: false,
      });
    }

    if (typeof webContents?.session?.addWordToSpellCheckerDictionary === "function") {
      spellItems.push({
        label: "Añadir al diccionario",
        click: () => {
          webContents.session.addWordToSpellCheckerDictionary(misspelledWord);
        },
      });
    }

    sections.push(spellItems);
  }

  if (hasSafeLink) {
    const linkItems = [];
    if (typeof openExternal === "function") {
      linkItems.push({
        label: "Abrir enlace en el navegador",
        click: () => openExternal(params.linkURL),
      });
    }
    if (typeof clipboard?.writeText === "function") {
      linkItems.push({
        label: "Copiar enlace",
        click: () => clipboard.writeText(params.linkURL),
      });
    }
    if (linkItems.length > 0) {
      sections.push(linkItems);
    }
  }

  if (isImage && typeof webContents?.copyImageAt === "function") {
    sections.push([
      {
        label: "Copiar imagen",
        click: () => {
          webContents.copyImageAt(Number(params.x) || 0, Number(params.y) || 0);
        },
      },
    ]);
  }

  if (isEditable) {
    sections.push([
      { label: "Deshacer", role: "undo", enabled: Boolean(editFlags.canUndo) },
      { label: "Rehacer", role: "redo", enabled: Boolean(editFlags.canRedo) },
    ]);
    sections.push([
      { label: "Cortar", role: "cut", enabled: Boolean(editFlags.canCut) },
      { label: "Copiar", role: "copy", enabled: Boolean(editFlags.canCopy) },
      { label: "Pegar", role: "paste", enabled: Boolean(editFlags.canPaste) },
      {
        label: "Pegar sin formato",
        role: "pasteAndMatchStyle",
        enabled: Boolean(editFlags.canPaste),
      },
      { label: "Eliminar", role: "delete", enabled: Boolean(editFlags.canDelete) },
    ]);
    sections.push([
      {
        label: "Seleccionar todo",
        role: "selectAll",
        enabled: Boolean(editFlags.canSelectAll),
      },
    ]);
  } else if (hasSelection) {
    sections.push([
      { label: "Copiar", role: "copy", enabled: Boolean(editFlags.canCopy) },
      {
        label: "Seleccionar todo",
        role: "selectAll",
        enabled: Boolean(editFlags.canSelectAll),
      },
    ]);
  }

  if (sections.length === 0) return [];

  const template = [];
  sections.forEach((items, index) => {
    if (index > 0) {
      template.push({ type: "separator" });
    }
    template.push(...items);
  });

  return template;
}

function attachContextMenu(webContents, deps = {}) {
  if (!webContents || typeof webContents.on !== "function") return false;
  if (attachedWebContents.has(webContents)) return false;

  const { BrowserWindow, Menu, clipboard, openExternal } = deps;
  if (!Menu || typeof Menu.buildFromTemplate !== "function") return false;

  attachedWebContents.add(webContents);

  webContents.on("context-menu", (_event, params) => {
    const template = buildContextMenuTemplate(params, webContents, {
      clipboard,
      openExternal,
    });
    if (template.length === 0) return;

    const owner =
      typeof BrowserWindow?.fromWebContents === "function"
        ? BrowserWindow.fromWebContents(webContents)
        : undefined;
    const popupOptions = owner && !owner.isDestroyed?.() ? { window: owner } : undefined;
    Menu.buildFromTemplate(template).popup(popupOptions);
  });

  return true;
}

module.exports = {
  isSafeExternalUrl,
  resolveSpellCheckerLanguages,
  buildContextMenuTemplate,
  attachContextMenu,
};
