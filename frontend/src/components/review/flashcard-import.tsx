"use client";

import { useId, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api";
import type { Flashcard, Notebook } from "@/lib/types";
import { cn } from "@/lib/utils";

import {
  CARD_SEPARATORS,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_CARDS,
  SEPARATOR_NAMES,
  importCardKey,
  previewImport,
  validateImportRow,
  type CardSeparator,
  type ImportFormat,
  type ImportRow,
} from "./flashcard-import-parser";

const PAGE_SIZE = 20;
const field = "inset-field w-full min-w-0 rounded-xl border border-border bg-background/65 px-3 py-2 text-[13px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";
let importInProgress = false;

function deckKeys(cards: Flashcard[], notebookId: string | null) {
  return new Set(cards.filter((card) => card.notebook_id === notebookId)
    .map((card) => importCardKey(card.front, card.back)));
}

function inspectRows(rows: ImportRow[], cards: Flashcard[], notebookId: string | null) {
  const existing = deckKeys(cards, notebookId);
  const seen = new Set<string>();
  return rows.map((row) => {
    const key = importCardKey(row.front, row.back);
    const invalid = validateImportRow(row);
    const duplicate = !invalid && (existing.has(key) ? "Ya está en el mazo de destino."
      : seen.has(key) ? "Esta tarjeta se repite en el lote." : undefined);
    if (!invalid && !row.excluded) seen.add(key);
    return { ...row, invalid, duplicate };
  });
}

export function FlashcardImport({
  defaultNotebook,
  cards,
  notebooks,
  detailed,
  disabled,
  refresh,
}: {
  cards: Flashcard[];
  defaultNotebook: string;
  notebooks: Notebook[];
  detailed: boolean;
  disabled: boolean;
  refresh: () => Promise<Flashcard[]>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const running = useRef(false);
  const [source, setSource] = useState("");
  const [format, setFormat] = useState<ImportFormat>("auto");
  const [separator, setSeparator] = useState<CardSeparator | "auto">("auto");
  const [header, setHeader] = useState<"auto" | "yes" | "no">("auto");
  const [preview, setPreview] = useState<ReturnType<typeof previewImport> | null>(null);
  const [notebook, setNotebook] = useState("");
  const [page, setPage] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [recovery, setRecovery] = useState<"uncertain" | number | null>(null);

  const destination = notebook || null;
  const destinationTitle = notebooks.find((item) => item.id === notebook)?.title;
  const rows = useMemo(() => inspectRows(preview?.rows ?? [], cards, destination), [preview, cards, destination]);
  const selected = rows.filter((row) => !row.excluded);
  const invalidCount = selected.filter((row) => row.invalid).length;
  const duplicateCount = selected.filter((row) => row.duplicate).length;
  const pageCount = Math.ceil(rows.length / PAGE_SIZE);
  const canConfirm = selected.length > 0 && selected.length <= MAX_IMPORT_CARDS
    && !invalidCount && !duplicateCount && (!notebook || !!destinationTitle);

  function invalidatePreview() {
    setPreview(null);
    setConfirming(false);
    setError("");
    setMessage("");
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || running.current) return;
    if (!/\.(csv|tsv|txt|json)$/i.test(file.name) || file.size > MAX_IMPORT_BYTES) {
      setError("Selecciona un archivo CSV, TSV, TXT o JSON de hasta 3 MB.");
      return;
    }

    running.current = true;
    setWorking(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      setSource(text);
      if (/\.json$/i.test(file.name)) {
        setFormat("json");
      } else if (format === "json") {
        setFormat("auto");
      }
      invalidatePreview();
    } catch {
      setError("No se pudo leer el archivo. Guárdalo con codificación UTF-8 y vuelve a seleccionarlo.");
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  function buildPreview() {
    setConfirming(false);
    setMessage("");
    setError("");
    try {
      setPreview(previewImport(source, separator, header, format));
      setPage(0);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "No se pudo leer el texto.");
    }
  }

  function excludeFlaggedRows() {
    setConfirming(false);
    setError("");
    const flagged = new Set(rows.filter((row) => !row.excluded && (row.invalid || row.duplicate)).map((row) => row.line));
    if (!flagged.size) return;
    setPreview((current) => current && {
      ...current,
      rows: current.rows.map((row) => flagged.has(row.line) ? { ...row, excluded: true } : row),
    });
  }

  function editRow(line: number, patch: Partial<ImportRow>) {
    setConfirming(false);
    setError("");
    setPreview((current) => current && {
      ...current,
      rows: current.rows.map((row) => row.line === line ? { ...row, ...patch } : row),
    });
  }

  function complete(count: number) {
    setPreview(null);
    setSource("");
    setFormat("auto");
    setMessage(count === 1 ? "Se ha importado 1 tarjeta." : `Se han importado ${count} tarjetas.`);
  }

  async function saveBatch() {
    let latest: Flashcard[];
    try {
      latest = await refresh();
    } catch {
      setError("No se pudo comprobar el mazo. Vuelve a confirmar cuando haya conexión.");
      return;
    }

    const existing = deckKeys(latest, destination);
    const batch = selected.map(({ front, back }) => ({ front: front.trim(), back: back.trim(), notebook_id: destination }));
    if (batch.some(({ front, back }) => existing.has(importCardKey(front, back)))) {
      setError("Hay tarjetas repetidas en el mazo actualizado. Revisa las filas marcadas.");
      return;
    }

    try {
      const saved = await api.importFlashcards(batch);
      if (saved?.created !== batch.length || saved.source !== "manual" || saved.flashcards?.length !== batch.length) {
        throw new Error("Respuesta incompleta.");
      }
    } catch (reason) {
      if (reason instanceof ApiError && [400, 401, 403, 404, 409, 413, 415, 422, 429].includes(reason.status)) {
        const detail = reason.status === 401 ? "La sesión ha caducado."
          : reason.status === 413 ? "El lote es demasiado grande." : reason.message;
        setError(`No se pudo importar el lote. ${detail}`);
      } else {
        setRecovery("uncertain");
        setError("Se perdió la confirmación del servidor. Actualiza los mazos antes de volver a importar.");
      }
      return;
    }

    try {
      await refresh();
      complete(batch.length);
    } catch {
      setRecovery(batch.length);
      setError("Las tarjetas se guardaron. Actualiza los mazos para ver el resultado.");
    }
  }

  async function confirmImport() {
    if (!confirming || !canConfirm || recovery !== null || running.current) return;
    setConfirming(false);
    if (importInProgress) {
      setError("Ya hay una importación en curso.");
      return;
    }
    importInProgress = true;
    running.current = true;
    setWorking(true);
    setError("");
    try {
      if (navigator.locks) {
        await navigator.locks.request("atlantium:flashcard-import", { ifAvailable: true }, async (lock) => {
          if (lock) await saveBatch();
          else setError("Ya hay una importación en curso en otra pestaña.");
        });
      } else {
        await saveBatch();
      }
    } catch {
      setError("No se pudo iniciar la importación. Vuelve a confirmar para continuar.");
    } finally {
      importInProgress = false;
      running.current = false;
      setWorking(false);
    }
  }

  async function recover() {
    if (running.current || recovery === null) return;
    running.current = true;
    setWorking(true);
    try {
      await refresh();
      setRecovery(null);
      setError("");
      if (typeof recovery === "number") complete(recovery);
      else setMessage("Mazos actualizados. Revisa si las tarjetas aparecen como duplicadas antes de confirmar otro envío.");
    } catch {
      setError("No se pudieron actualizar los mazos. Comprueba la conexión y vuelve a intentarlo.");
    } finally {
      running.current = false;
      setWorking(false);
    }
  }

  function close() {
    if (running.current) return;
    setConfirming(false);
    dialog.current?.close();
  }

  return (
    <>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => {
        // Al reabrir una importación a medias conservar su destino y las filas revisadas.
        if (!source && !preview && recovery === null) setNotebook(defaultNotebook);
        dialog.current?.showModal();
      }}>
        <Upload className="h-4 w-4" aria-hidden /> Importar tarjetas
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onCancel={(event) => { event.preventDefault(); close(); }}
        className="fixed inset-0 m-auto w-[min(94vw,48rem)] max-w-none overflow-clip rounded-3xl bg-transparent p-0 text-foreground shadow-xl backdrop:bg-black/40"
      >
        <div className="app-glass flex max-h-[88dvh] flex-col overflow-clip">
          <h2 id={headingId} className="shrink-0 border-b border-border px-4 py-3 text-lg font-semibold sm:px-5">
            Importar tarjetas
          </h2>
          <div className={cn("min-h-0 overflow-y-auto px-4 py-3 sm:px-5", detailed ? "space-y-4" : "space-y-3")}>
            <fieldset disabled={working || recovery !== null} className="min-w-0 space-y-3">
              {preview ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-muted-foreground">
                      {preview.format === "json"
                        ? "JSON"
                        : preview.separator ? SEPARATOR_NAMES[preview.separator] : "CSV"}
                      {preview.headerLine !== undefined && ` · Cabecera en la fila ${preview.headerLine}`}
                    </p>
                    <Button type="button" variant="ghost" size="sm" onClick={invalidatePreview}>Cambiar origen o formato</Button>
                  </div>
                  <label className="block space-y-1 text-sm">
                    <span>Mazo de destino</span>
                    <select className={field} value={notebook} onChange={(event) => {
                      setNotebook(event.target.value);
                      setConfirming(false);
                      setError("");
                    }}>
                      <option value="">Sin cuaderno</option>
                      {notebooks.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
                    </select>
                  </label>
                  {notebook && !destinationTitle && <p role="alert" className="text-sm text-destructive">Selecciona un cuaderno disponible.</p>}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p role="status" className="text-sm text-muted-foreground">
                      {selected.length} de {rows.length} filas seleccionadas
                      {invalidCount > 0 && ` · ${invalidCount} con errores`}
                      {duplicateCount > 0 && ` · ${duplicateCount} duplicadas`}
                    </p>
                    {(invalidCount > 0 || duplicateCount > 0) && (
                      <Button type="button" variant="ghost" size="sm" onClick={excludeFlaggedRows}>
                        Excluir con errores o duplicadas
                      </Button>
                    )}
                  </div>
                  {selected.length > MAX_IMPORT_CARDS && (
                    <p role="alert" className="text-sm text-destructive">El máximo es de 100 tarjetas. Excluye filas para continuar.</p>
                  )}
                  <ol className={detailed ? "space-y-3" : "space-y-2"} aria-label="Vista previa de tarjetas">
                    {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((row) => (
                      <li key={row.line} className="min-w-0 rounded-xl border border-border bg-foreground/[0.025] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                          <span className="font-medium">Fila {row.line}</span>
                          <label className="flex items-center gap-2">
                            <input type="checkbox" className="h-4 w-4 accent-primary" checked={!row.excluded}
                              aria-label={`Incluir fila ${row.line}`}
                              onChange={(event) => editRow(row.line, { excluded: !event.target.checked })} />
                            Incluir
                          </label>
                        </div>
                        {(row.invalid || row.duplicate) && (
                          <p className="mt-1 text-sm text-destructive">{row.invalid ?? row.duplicate}</p>
                        )}
                        <div className="mt-2 grid min-w-0 gap-2 sm:grid-cols-2">
                          {(["front", "back"] as const).map((key) => {
                            const label = key === "front" ? "Pregunta" : "Respuesta";
                            return (
                              <label key={key} className="block min-w-0 space-y-1 text-xs text-muted-foreground">
                                <span>{label}</span>
                                <textarea className={`${field} min-h-16`} rows={2} value={row[key]} disabled={row.excluded}
                                  aria-label={`${label} de la fila ${row.line}`}
                                  onChange={(event) => editRow(row.line, { [key]: event.target.value, formatError: undefined })} />
                              </label>
                            );
                          })}
                        </div>
                      </li>
                    ))}
                  </ol>
                  {pageCount > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <Button type="button" variant="outline" size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Anterior</Button>
                      <span role="status">Página {page + 1} de {pageCount}</span>
                      <Button type="button" variant="outline" size="sm" disabled={page + 1 === pageCount} onClick={() => setPage(page + 1)}>Siguiente</Button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <label className="block space-y-1 text-sm">
                    <span>Archivo CSV, TSV, TXT o JSON (UTF-8, hasta 3 MB)</span>
                    <input type="file" accept=".csv,.tsv,.txt,.json" className={field} onChange={(event) => void readFile(event)} />
                  </label>
                  <label className="block space-y-1 text-sm">
                    <span>Texto de las tarjetas</span>
                    <textarea className={field} rows={5} value={source}
                      placeholder={'Pregunta;Respuesta\n"¿Qué estudia la botánica?";"Las plantas"\n\nO JSON: [{"front": "Mitocondria", "back": "Produce ATP"}]'}
                      onChange={(event) => { setSource(event.target.value); setError(""); setMessage(""); }} />
                  </label>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="space-y-1 text-sm">
                      <span>Formato</span>
                      <select className={field} value={format} onChange={(event) => setFormat(event.target.value as ImportFormat)}>
                        <option value="auto">Detectar automáticamente</option>
                        <option value="csv">CSV / TSV / Texto</option>
                        <option value="json">JSON</option>
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span>Separador</span>
                      <select className={field} disabled={format === "json"} value={separator} onChange={(event) => setSeparator(event.target.value as typeof separator)}>
                        <option value="auto">Detectar automáticamente</option>
                        {CARD_SEPARATORS.map((item) => <option key={item} value={item}>{SEPARATOR_NAMES[item]}</option>)}
                      </select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span>Cabecera</span>
                      <select className={field} disabled={format === "json"} value={header} onChange={(event) => setHeader(event.target.value as typeof header)}>
                        <option value="auto">Detectar «Pregunta / Respuesta»</option>
                        <option value="yes">La primera fila es cabecera</option>
                        <option value="no">Sin cabecera</option>
                      </select>
                    </label>
                  </div>
                </>
              )}
            </fieldset>
          </div>
          <footer className="shrink-0 space-y-2 border-t border-border px-4 py-3 sm:px-5">
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {message && <p role="status" className="text-sm">{message}</p>}
            {working && <p role="status" className="text-sm text-muted-foreground">Procesando…</p>}
            {confirming && (
              <p role="status" className="break-words text-sm">
                ¿Guardar {selected.length} {selected.length === 1 ? "tarjeta" : "tarjetas"} en «{destinationTitle ?? "Sin cuaderno"}»?
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" disabled={working} onClick={close}>Cerrar</Button>
              {recovery !== null ? (
                <Button type="button" disabled={working} onClick={() => void recover()}>Actualizar mazos</Button>
              ) : !preview ? (
                <Button type="button" disabled={working || !source} onClick={buildPreview}>Ver vista previa</Button>
              ) : confirming ? (
                <Button type="button" disabled={working || !canConfirm} onClick={() => void confirmImport()}>Confirmar importación</Button>
              ) : (
                <Button type="button" disabled={working || !canConfirm} onClick={() => setConfirming(true)}>Revisar importación</Button>
              )}
            </div>
          </footer>
        </div>
      </dialog>
    </>
  );
}
