"use strict";

const { documents, installation, preferences } = window.office;
const status = document.querySelector("#status");
const controls = document.querySelector("#controls");
const drafts = document.querySelector("#drafts");
const error = document.querySelector("#error");
const slot = document.querySelector("[data-libreoffice-experiment-slot]");
const modules = { writer: "Writer", calc: "Calc", impress: "Impress", draw: "Draw", base: "Base", math: "Math" };
const detectionLabels = {
  idle: "Pendiente de comprobación", checking: "Buscando LibreOffice…", missing: "No instalado",
  incompatible: "Instalación incompatible o sin verificar", available: "Disponible",
};
const phases = {
  checking: "Comprobando instalaciones…", downloading: "Descargando el instalador oficial…",
  verifying: "Verificando el instalador…", confirming: "Esperando confirmación…",
  installing: "Completa el asistente de Windows.", done: "LibreOffice instalado y detectado.",
  canceled: "Operación cancelada.",
};
let state;
let choice = "writer";
let preference;
let problem;
let busy = false;
let refreshing = false;
let rendered;

function el(tag, label) {
  const node = document.createElement(tag);
  if (label) node.textContent = label;
  return node;
}

function button(label, fn, disabled = false) {
  const node = el("button", label);
  node.type = "button";
  node.disabled = disabled || busy;
  node.onclick = () => void run(fn);
  return node;
}

async function run(action) {
  if (busy) return;
  busy = true;
  problem = undefined;
  render();
  try { await action(); }
  catch { problem = "No se pudo completar la operación de LibreOffice."; }
  finally {
    try { await refresh(); } catch { /* La vista puede haber cambiado. */ }
    busy = false;
    render();
  }
}

function docControls() {
  slot.hidden = state.module === undefined;
  const entries = state.drafts ?? [];
  drafts.hidden = Boolean(state.module) || !entries.length;
  if (state.module) {
    status.textContent = modules[state.module] + " · " + (state.ready ? state.name : "Iniciando…") +
      (state.dirty ? " · Cambios pendientes" : "");
    controls.append(button("Guardar", documents.save, !state.ready),
      button("Guardar como", documents.saveAs, !state.ready), button("Cerrar documento", documents.close));
  } else {
    status.textContent = detectionLabels[state.detection] + (state.version ? " · " + state.version : "");
    const select = el("select");
    select.setAttribute("aria-label", "Módulo de LibreOffice");
    for (const [value, label] of Object.entries(modules)) select.add(new Option(label, value));
    select.value = choice;
    select.onchange = () => { choice = select.value; };
    controls.append(select, button("Crear documento", () => documents.create(choice), !state.version),
      button("Abrir archivo", documents.open, !state.version));
    if (!state.version) controls.append(button("Volver a detectar", documents.detect));
    for (const draft of entries) {
      const item = el("li");
      item.append(el("span", modules[draft.module] + " · " + draft.name),
        button("Recuperar", () => documents.recover(draft.id), !state.version),
        button("Descartar borrador", () => documents.discardDraft(draft.id)));
      drafts.append(item);
    }
  }
}

function settingsControls() {
  const { progress, version, detection, supported, documentOpen } = state;
  const working = ["checking", "downloading", "verifying", "confirming", "installing"].includes(progress.phase);
  const disabled = working || state.busy || documentOpen;
  status.textContent = detectionLabels[detection] + (version ? " · " + version : "");
  const toggle = el("input");
  toggle.type = "checkbox";
  toggle.checked = preference.enabled;
  toggle.disabled = busy;
  toggle.onchange = () => { const enabled = toggle.checked; void run(() => preferences.set(enabled)); };
  const label = el("label");
  label.append(toggle, " Usar LibreOffice en Documentos");
  controls.append(label);
  if (preference.enabled !== preference.applied) controls.append(el("span", "Cierra y vuelve a abrir Atlantium para aplicar el cambio."));
  if (version && detection === "available" && Number.parseInt(version, 10) < 26) {
    controls.append(el("span", "Base requiere LibreOffice 26 o posterior."));
  }
  controls.append(button("Volver a detectar", installation.detect, disabled),
    button("Seleccionar carpeta", installation.choose, disabled));
  if (detection === "missing" && supported) {
    controls.append(button("Descargar e instalar LibreOffice", installation.install, disabled));
  }
  if (["checking", "downloading", "verifying"].includes(progress.phase)) {
    controls.append(button("Cancelar", installation.cancel));
  }
  if (detection !== "available") controls.append(button("Sitio oficial de descarga", preferences.officialDownload));
  if (phases[progress.phase]) controls.append(el("span", phases[progress.phase]));
  if (progress.phase === "downloading") {
    const bar = el("progress");
    bar.setAttribute("aria-label", "Descarga de LibreOffice");
    if (progress.total) { bar.max = progress.total; bar.value = progress.received; }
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
  drafts.replaceChildren();
  if (documents) docControls();
  else settingsControls();
  const message = problem || state.error || state.progress?.error;
  error.textContent = message || "";
  error.hidden = !message;
  if (controlLabel) {
    [...controls.querySelectorAll("button, select")].find(node => !node.disabled &&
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
}, 400);
