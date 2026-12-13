"use strict";

const { documents, installation, preferences } = window.office;
const status = document.querySelector("#status");
const subtitle = document.querySelector("#subtitle");
const controls = document.querySelector("#controls");
const activeCard = document.querySelector("#active-card");
const recentsSection = document.querySelector("#recents-section");
const recentsList = document.querySelector("#recents");
const draftsSection = document.querySelector("#drafts-section");
const draftsList = document.querySelector("#drafts");
const error = document.querySelector("#error");

const PRIMARY_MODULES = [
  { id: "writer", label: "Writer" },
  { id: "calc", label: "Calc" },
  { id: "impress", label: "Impress" },
];
const SECONDARY_MODULES = [
  { id: "draw", label: "Draw" },
  { id: "math", label: "Math" },
  { id: "base", label: "Base" },
];
const moduleLabels = {
  writer: "Writer",
  calc: "Calc",
  impress: "Impress",
  draw: "Draw",
  base: "Base",
  math: "Math",
};
const detectionLabels = {
  idle: "Pendiente de comprobación",
  checking: "Buscando LibreOffice…",
  missing: "No instalado",
  incompatible: "Instalación incompatible o sin verificar",
  available: "Listo",
};
const phases = {
  checking: "Comprobando instalaciones…",
  downloading: "Descargando el instalador oficial…",
  verifying: "Verificando el instalador…",
  confirming: "Esperando confirmación…",
  installing: "Completa el asistente de Windows.",
  done: "LibreOffice instalado y detectado.",
  canceled: "Operación cancelada.",
};

let state;
let preference;
let problem;
let busy = false;
let refreshing = false;
let rendered;

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, fn, { disabled = false, variant = "secondary", title } = {}) {
  const node = el("button", label, "btn btn-" + variant);
  node.type = "button";
  node.disabled = disabled || busy;
  if (title) node.title = title;
  node.onclick = () => void run(fn);
  return node;
}

function formatTime(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" }).format(date);
  } catch {
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }
}

async function run(action) {
  if (busy) return;
  busy = true;
  problem = undefined;
  render();
  try {
    await action();
  } catch {
    problem = "No se pudo completar la operación de LibreOffice.";
  } finally {
    try { await refresh(); } catch { /* La vista puede haber cambiado. */ }
    busy = false;
    render();
  }
}

function renderActiveCard(active, available) {
  activeCard.replaceChildren();
  if (!active) {
    activeCard.hidden = true;
    return;
  }
  activeCard.hidden = false;

  const top = el("div", null, "active-top");
  const info = el("div", null, "active-info");
  const titleRow = el("div", null, "active-title-row");
  titleRow.append(
    el("span", moduleLabels[active.module] || active.module, "module-badge"),
    el("strong", active.name, "active-name"),
  );
  const pathLine = el("span", active.path, "active-path");
  pathLine.title = active.path;
  info.append(titleRow, pathLine);

  const savedPill = el("span", null, active.exists ? "live-pill live-ok" : "live-pill live-warn");
  savedPill.append(el("span", null, "live-dot"));
  if (!active.exists) {
    savedPill.append(el("span", "Archivo no encontrado"));
  } else {
    const savedTime = formatTime(active.lastSavedAt);
    savedPill.append(el("span", savedTime ? "Guardado a las " + savedTime : "Seguimiento activo"));
  }
  top.append(info, savedPill);

  const actions = el("div", null, "action-row");
  actions.append(
    button("Abrir en LibreOffice", () => documents.openRecent(active.path), {
      disabled: !available || !active.exists,
      variant: "primary",
    }),
    button("Mostrar en carpeta", () => documents.reveal(active.path), {
      disabled: !active.exists,
      variant: "ghost",
    }),
  );

  activeCard.append(top, actions);
}

function renderRecents(entries, available) {
  recentsList.replaceChildren();
  if (!entries.length) {
    recentsSection.hidden = true;
    return;
  }
  recentsSection.hidden = false;
  for (const item of entries) {
    const row = el("li", null, "list-item");
    const meta = el("div", null, "item-meta");
    const nameRow = el("div", null, "item-title-row");
    nameRow.append(
      el("span", moduleLabels[item.module] || item.module, "module-badge"),
      el("span", item.name, "item-name"),
    );
    const saved = formatTime(item.lastSavedAt);
    const sub = el("span", saved ? "Guardado a las " + saved : item.path, "item-sub");
    sub.title = item.path;
    meta.append(nameRow, sub);

    const actions = el("div", null, "item-actions");
    actions.append(
      button("Abrir", () => documents.openRecent(item.path), {
        disabled: !available,
        variant: "secondary",
      }),
      button("Mostrar en carpeta", () => documents.reveal(item.path), {
        variant: "ghost",
      }),
    );
    row.append(meta, actions);
    recentsList.append(row);
  }
}

function renderDrafts(entries, available) {
  draftsList.replaceChildren();
  if (!entries.length) {
    draftsSection.hidden = true;
    return;
  }
  draftsSection.hidden = false;
  for (const draft of entries) {
    const row = el("li", null, "list-item list-item-subtle");
    const meta = el("div", null, "item-meta");
    const nameRow = el("div", null, "item-title-row");
    nameRow.append(
      el("span", moduleLabels[draft.module] || draft.module, "module-badge"),
      el("span", draft.name, "item-name"),
    );
    meta.append(nameRow);

    const actions = el("div", null, "item-actions");
    actions.append(
      button("Abrir borrador", () => documents.recover(draft.id), {
        disabled: !available,
        variant: "secondary",
      }),
      button("Descartar", () => documents.discardDraft(draft.id), {
        variant: "ghost",
      }),
    );
    row.append(meta, actions);
    draftsList.append(row);
  }
}

function docControls() {
  const available = Boolean(state.version);
  const majorVersion = available ? Number.parseInt(state.version, 10) : 0;
  subtitle.textContent = "Ventana nativa";
  status.textContent = available
    ? "LibreOffice " + state.version
    : (detectionLabels[state.detection] || "Comprobando…");
  status.dataset.tone = available ? "ok" : state.detection === "checking" ? "neutral" : "warn";

  const quickBar = el("div", null, "quick-bar");
  const createGroup = el("div", null, "button-group");
  for (const mod of PRIMARY_MODULES) {
    createGroup.append(button(mod.label, () => documents.create(mod.id), {
      disabled: !available,
      variant: "secondary",
    }));
  }
  for (const mod of SECONDARY_MODULES) {
    const baseLocked = mod.id === "base" && available && majorVersion < 26;
    createGroup.append(button(mod.label, () => documents.create(mod.id), {
      disabled: !available || baseLocked,
      variant: "ghost",
      title: baseLocked ? "Base requiere LibreOffice 26 o posterior." : undefined,
    }));
  }

  const fileActions = el("div", null, "button-group");
  fileActions.append(button("Abrir archivo local", documents.open, {
    disabled: !available,
    variant: "primary",
  }));
  if (!available) {
    fileActions.append(button("Volver a detectar", documents.detect, { variant: "secondary" }));
  }

  quickBar.append(createGroup, fileActions);
  controls.append(quickBar);

  renderActiveCard(state.active, available);
  renderRecents(state.recents ?? [], available);
  renderDrafts(state.drafts ?? [], available);
}

function settingsControls() {
  const { progress, version, detection, supported } = state;
  const working = ["checking", "downloading", "verifying", "confirming", "installing"].includes(progress.phase);
  const disabled = working || state.busy;

  subtitle.textContent = "Ajustes de escritorio";
  status.textContent = version && detection === "available"
    ? "LibreOffice " + version
    : (detectionLabels[detection] || "Comprobando…");
  status.dataset.tone = detection === "available" ? "ok" : detection === "checking" ? "neutral" : "warn";

  activeCard.hidden = true;
  recentsSection.hidden = true;
  draftsSection.hidden = true;

  const toggleRow = el("label", null, "toggle-row");
  const toggle = el("input");
  toggle.type = "checkbox";
  toggle.checked = Boolean(preference.enabled);
  toggle.disabled = busy;
  toggle.onchange = () => {
    const enabled = toggle.checked;
    void run(() => preferences.set(enabled));
  };
  toggleRow.append(toggle, el("span", "Usar LibreOffice en Documentos"));
  controls.append(toggleRow);

  if (version && detection === "available" && Number.parseInt(version, 10) < 26) {
    controls.append(el("p", "Base requiere LibreOffice 26 o posterior.", "helper-note"));
  }

  const actions = el("div", null, "action-row");
  actions.append(
    button("Volver a detectar", installation.detect, { disabled, variant: "secondary" }),
    button("Seleccionar carpeta", installation.choose, { disabled, variant: "secondary" }),
  );
  if (detection === "missing" && supported) {
    actions.append(button("Descargar e instalar LibreOffice", installation.install, { disabled, variant: "primary" }));
  }
  if (["checking", "downloading", "verifying"].includes(progress.phase)) {
    actions.append(button("Cancelar", installation.cancel, { variant: "ghost" }));
  }
  if (detection !== "available") {
    actions.append(button("Sitio oficial de descarga", preferences.officialDownload, { variant: "ghost" }));
  }
  controls.append(actions);

  if (phases[progress.phase]) {
    controls.append(el("p", phases[progress.phase], "helper-note"));
  }
  if (progress.phase === "downloading") {
    const bar = el("progress", null, "download-progress");
    bar.setAttribute("aria-label", "Descarga de LibreOffice");
    if (progress.total) {
      bar.max = progress.total;
      bar.value = progress.received;
    }
    controls.append(bar);
  }
}

function render() {
  if (!state || (installation && !preference)) return;
  const snapshot = JSON.stringify([state, preference, problem, busy]);
  if (rendered === snapshot) return;
  rendered = snapshot;

  const focused = document.activeElement;
  const controlLabel = controls.contains(focused) && (focused.getAttribute("aria-label") || focused.textContent);

  controls.replaceChildren();
  if (documents) docControls();
  else settingsControls();

  const message = problem || state.error || state.progress?.error;
  error.textContent = message || "";
  error.hidden = !message;

  if (controlLabel) {
    [...controls.querySelectorAll("button, input")].find(node => !node.disabled &&
      (node.getAttribute("aria-label") || node.textContent) === controlLabel)?.focus({ preventScroll: true });
  }
}

async function refresh() {
  if (documents) state = await documents.status();
  else [state, preference] = await Promise.all([installation.status(), preferences.status()]);
  render();
}

async function start() {
  await refresh();
  if (state.detection === "idle") {
    await run(() => (documents ?? installation).detect());
  }
}

let started = false;
setInterval(() => {
  if (busy || refreshing) return;
  refreshing = true;
  void (started ? refresh() : start().then(() => { started = true; })).catch(() => {})
    .finally(() => { refreshing = false; });
}, 500);
