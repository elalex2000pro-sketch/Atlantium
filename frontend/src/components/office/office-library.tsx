"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  ChevronUp,
  Clock,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  LayoutGrid,
  List,
  Search,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import { animationDuration, motionAllowed } from "@/lib/interface-preferences";
import { buildDocumentHtml, safeFileName } from "@/lib/office-doc";
import { saveOfficeFile } from "@/lib/office-file-actions";
import {
  OfficeData,
  OfficeDocument,
  OfficeVersion,
  draftImportKey,
  officeDraftKey,
  officeRequest,
} from "@/lib/office-storage";
import { cn } from "@/lib/utils";
import { OfficeDocumentCard } from "./office-document-card";
import { OfficeVersionHistory } from "./office-version-history";

const VIEW_MODE_KEY_PREFIX = "atlantium:office:view-mode:";
const RECENTS_COLLAPSED_KEY_PREFIX = "atlantium:office:recents-collapsed:";

function readStorage(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* Sin almacenamiento persistente seguimos en memoria. */
  }
}

export function OfficeLibrary({
  active,
  onOpen,
  onNew,
  onClose,
  onRestore,
  onImported,
  dashboard = false,
  onNewSheet,
  onPc,
}: {
  dashboard?: boolean;
  onNewSheet?: () => void;
  onPc?: () => void;
  active: OfficeDocument | null;
  onOpen: (id: string) => Promise<void>;
  onNew: () => void;
  onClose: () => void;
  onRestore: (doc: OfficeDocument) => void;
  onImported: (doc: OfficeDocument) => void;
}) {
  const { user } = useAuth();
  const {
    density,
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
    animationSpeed,
  } = usePreferences();

  const [loading, setLoading] = useState(true);
  const [type, setType] = useState("");
  const [grid, setGrid] = useState(true);
  const [recentsCollapsed, setRecentsCollapsed] = useState(false);
  const [historyDoc, setHistoryDoc] = useState<OfficeDocument | null>(null);
  const [docs, setDocs] = useState<OfficeDocument[]>([]);
  const [q, setQ] = useState("");
  const [order, setOrder] = useState("updated");
  const [folder, setFolder] = useState("");
  const [error, setError] = useState("");
  const [versions, setVersions] = useState<OfficeVersion[] | null>(null);
  const [legacy, setLegacy] = useState<
    { key: string; data: OfficeData; import_key?: string }[]
  >([]);

  const userScope = user?.id ? String(user.id) : "local";
  const isDetailed = density === "detailed";
  const allowPanelMotion = motionAllowed(
    animationLevel,
    systemReducedMotion,
    effectivePerformanceProfile,
    panelMotion,
  );
  const panelDuration = allowPanelMotion ? animationDuration(0.18, animationSpeed) : 0;

  useEffect(() => {
    const savedMode = readStorage(`${VIEW_MODE_KEY_PREFIX}${userScope}`);
    setGrid(savedMode !== "list");
    const savedRecents = readStorage(`${RECENTS_COLLAPSED_KEY_PREFIX}${userScope}`);
    setRecentsCollapsed(savedRecents === "1");
  }, [userScope]);

  const setViewGrid = useCallback(
    (next: boolean) => {
      setGrid(next);
      writeStorage(`${VIEW_MODE_KEY_PREFIX}${userScope}`, next ? "grid" : "list");
    },
    [userScope],
  );

  const toggleRecents = useCallback(() => {
    setRecentsCollapsed((current) => {
      const next = !current;
      writeStorage(`${RECENTS_COLLAPSED_KEY_PREFIX}${userScope}`, next ? "1" : "0");
      return next;
    });
  }, [userScope]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setDocs(await officeRequest(`?q=${encodeURIComponent(q)}&order=${order}`));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sin conexión");
    } finally {
      setLoading(false);
    }
  }, [q, order]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const drafts: { key: string; data: OfficeData; import_key?: string }[] = [];
    for (const kind of ["document", "sheet"] as const) {
      const key = `academic-office-${kind}-v1`;
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const old = JSON.parse(raw);
        drafts.push({
          key,
          data: {
            title: old.name || "Borrador recuperado",
            kind,
            content: kind === "document" ? old.html || "" : JSON.stringify(old.cells || {}),
            schema_version: 1,
            settings: {},
            folder: null,
          },
        });
      } catch {
        setError("No se pudo leer un borrador antiguo. Se conserva en este dispositivo.");
      }
    }
    try {
      const raw = localStorage.getItem(officeDraftKey("new"));
      if (raw) {
        const parsed = JSON.parse(raw);
        drafts.push({
          key: officeDraftKey("new"),
          data: parsed.data,
          import_key: parsed.import_key,
        });
      }
    } catch {
      /* conservar */
    }
    setLegacy(drafts);
  }, []);

  async function run(action: () => Promise<void>) {
    try {
      await action();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudo completar la operación");
    }
  }

  async function rename(doc: OfficeDocument, move = false) {
    const value = window.prompt(
      move ? "Carpeta (vacío para quitarla)" : "Nombre del documento",
      move ? doc.folder || "" : doc.title,
    );
    if (value === null || (!move && !value.trim())) return;
    const full = await officeRequest<OfficeDocument>(`/${doc.id}`);
    const result = await officeRequest<OfficeDocument>(`/${doc.id}`, "PUT", {
      title: move ? full.title : value.trim(),
      kind: full.kind,
      content: full.content,
      settings: full.settings,
      schema_version: full.schema_version,
      folder: move ? value.trim() || null : full.folder,
      revision: doc.revision,
      checkpoint: true,
    });
    if (active?.id === doc.id) onRestore(result);
  }

  async function savePc(doc: OfficeDocument) {
    const full = await officeRequest<OfficeDocument>(`/${doc.id}`);
    const blob = new Blob(
      [full.kind === "document" ? buildDocumentHtml(full.title, full.content) : full.content],
      {
        type:
          full.kind === "document" ? "text/html;charset=utf-8" : "application/json",
      },
    );
    const name = `${safeFileName(full.title)}.${full.kind === "document" ? "html" : "json"}`;
    const result = await saveOfficeFile(name, blob);
    if (!result.ok && !result.canceled) throw new Error(result.error);
  }

  const folders = useMemo(() => {
    const counts = new Map<string, number>();
    for (const d of docs) {
      if (d.folder) counts.set(d.folder, (counts.get(d.folder) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [docs]);

  const recentDocs = useMemo(
    () =>
      [...docs]
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .slice(0, 4),
    [docs],
  );

  const visibleDocs = useMemo(
    () =>
      docs.filter(
        (d) => (!folder || d.folder === folder) && (!type || d.kind === type),
      ),
    [docs, folder, type],
  );

  return (
    <section
      data-office-library
      data-density={density}
      className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-auto p-4 sm:p-5"
      aria-label="Mis documentos"
    >
      {/* Cabecera compacta del explorador */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold tracking-[-0.02em] text-slate-900 dark:text-white sm:text-xl">
            {dashboard ? "Academic Office" : "Mis documentos"}
          </h2>
          {isDetailed ? (
            <p className="text-[11.5px] text-slate-500 dark:text-white/50">
              {visibleDocs.length} de {docs.length}{" "}
              {docs.length === 1 ? "archivo" : "archivos"}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onNew}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-[12px] font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-white dark:text-slate-950 dark:hover:bg-white/90"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            Nuevo documento
          </button>
          {onNewSheet ? (
            <button
              type="button"
              onClick={onNewSheet}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white/75 px-3 text-[12px] font-medium text-slate-700 transition-colors hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.12]"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Nueva hoja
            </button>
          ) : null}
          {dashboard && onPc ? (
            <button
              type="button"
              onClick={onPc}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white/75 px-3 text-[12px] font-medium text-slate-700 transition-colors hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.12]"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Abrir desde el PC
            </button>
          ) : null}
          {!dashboard ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white/75 px-3 text-[12px] font-medium text-slate-700 transition-colors hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.12]"
            >
              Volver al editor
            </button>
          ) : null}
        </div>
      </div>

      {/* Barra de búsqueda, filtros y alternancia cuadrícula/lista */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-white/40" />
          <input
            aria-label="Buscar documentos"
            placeholder="Buscar documentos…"
            className="h-9 w-full rounded-lg border border-black/[0.08] bg-white/75 pl-8 pr-3 text-[12.5px] text-slate-900 outline-none focus:border-slate-400 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <select
          aria-label="Ordenar"
          value={order}
          onChange={(e) => setOrder(e.target.value)}
          className="h-9 rounded-lg border border-black/[0.08] bg-white/75 px-2.5 text-[12px] font-medium text-slate-700 outline-none dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/85"
        >
          <option value="updated" className="text-slate-900">
            Última modificación
          </option>
          <option value="created" className="text-slate-900">
            Fecha de creación
          </option>
          <option value="title" className="text-slate-900">
            Nombre
          </option>
        </select>

        <select
          aria-label="Carpeta"
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          className="h-9 rounded-lg border border-black/[0.08] bg-white/75 px-2.5 text-[12px] font-medium text-slate-700 outline-none dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/85"
        >
          <option value="" className="text-slate-900">
            Todas las carpetas
          </option>
          {folders.map((f) => (
            <option key={f.name} value={f.name} className="text-slate-900">
              {f.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por tipo"
          value={type}
          onChange={(e) => setType(e.target.value)}
          className="h-9 rounded-lg border border-black/[0.08] bg-white/75 px-2.5 text-[12px] font-medium text-slate-700 outline-none dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/85"
        >
          <option value="" className="text-slate-900">
            Todos los tipos
          </option>
          <option value="document" className="text-slate-900">
            Documentos
          </option>
          <option value="sheet" className="text-slate-900">
            Hojas
          </option>
        </select>

        <div
          role="group"
          aria-label="Vista del explorador"
          className="inline-flex items-center gap-0.5 rounded-lg border border-black/[0.08] bg-white/60 p-0.5 dark:border-white/[0.1] dark:bg-white/[0.05]"
        >
          <button
            type="button"
            aria-label="Cuadrícula"
            aria-pressed={grid}
            onClick={() => setViewGrid(true)}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors",
              grid
                ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                : "text-slate-600 hover:bg-black/[0.05] dark:text-white/65 dark:hover:bg-white/10",
            )}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Cuadrícula</span>
          </button>
          <button
            type="button"
            aria-label="Lista"
            aria-pressed={!grid}
            onClick={() => setViewGrid(false)}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors",
              !grid
                ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950"
                : "text-slate-600 hover:bg-black/[0.05] dark:text-white/65 dark:hover:bg-white/10",
            )}
          >
            <List className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Lista</span>
          </button>
        </div>
      </div>

      {/* Carpetas reales como accesos rápidos */}
      {folders.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Carpetas">
          <button
            type="button"
            onClick={() => setFolder("")}
            aria-pressed={folder === ""}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors",
              folder === ""
                ? "border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-950"
                : "border-black/[0.08] bg-white/60 text-slate-600 hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-white/70",
            )}
          >
            Todas ({docs.length})
          </button>
          {folders.map((item) => (
            <button
              key={item.name}
              type="button"
              onClick={() => setFolder(folder === item.name ? "" : item.name)}
              aria-pressed={folder === item.name}
              className={cn(
                "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors",
                folder === item.name
                  ? "border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-950"
                  : "border-black/[0.08] bg-white/60 text-slate-600 hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-white/70",
              )}
            >
              <Folder className="h-3 w-3" />
              {item.name}
              <span className="opacity-70">{item.count}</span>
            </button>
          ))}
        </div>
      ) : null}

      {/* Recientes plegables basados en datos reales */}
      {!q && recentDocs.length > 0 ? (
        <div
          data-office-recents
          className="rounded-xl border border-black/[0.07] bg-white/50 p-3 dark:border-white/[0.08] dark:bg-white/[0.03]"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-white/55">
              <Clock className="h-3.5 w-3.5" />
              Recientes
            </h3>
            <button
              type="button"
              onClick={toggleRecents}
              aria-expanded={!recentsCollapsed}
              aria-label={recentsCollapsed ? "Mostrar recientes" : "Ocultar recientes"}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-slate-600 transition-colors hover:bg-black/[0.05] dark:text-white/65 dark:hover:bg-white/10"
            >
              {recentsCollapsed ? "Mostrar" : "Ocultar"}
              {recentsCollapsed ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
          <AnimatePresence initial={false}>
            {!recentsCollapsed ? (
              <motion.div
                key="office-recents-grid"
                initial={allowPanelMotion ? { opacity: 0, height: 0 } : false}
                animate={{ opacity: 1, height: "auto" }}
                exit={allowPanelMotion ? { opacity: 0, height: 0 } : { opacity: 0 }}
                transition={{ duration: panelDuration, ease: [0.22, 1, 0.36, 1] }}
                className="overflow-hidden"
              >
                <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {recentDocs.map((doc) => {
                    const Icon = doc.kind === "sheet" ? FileSpreadsheet : FileText;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        className="flex min-w-0 items-start gap-2.5 rounded-lg border border-black/[0.07] bg-white/80 p-2.5 text-left transition-colors hover:border-black/[0.15] hover:bg-white dark:border-white/[0.08] dark:bg-white/[0.05] dark:hover:bg-white/[0.09]"
                        onClick={() => void run(() => onOpen(doc.id))}
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-black/[0.05] text-slate-600 dark:bg-white/[0.08] dark:text-white/75">
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <strong className="block truncate text-[12.5px] font-semibold text-slate-900 dark:text-white">
                            {doc.title}
                          </strong>
                          {isDetailed ? (
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-500 dark:text-white/50">
                              {doc.excerpt || "Sin contenido todavía"}
                            </p>
                          ) : null}
                          <p className="mt-0.5 text-[10.5px] text-slate-400 dark:text-white/40">
                            {new Date(doc.updated_at).toLocaleString("es")}
                          </p>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      ) : null}

      {dashboard ? (
        <h3 className="text-[13px] font-semibold uppercase tracking-[0.05em] text-slate-500 dark:text-white/55">
          Mis documentos
        </h3>
      ) : null}

      {loading ? (
        <p role="status" className="text-xs text-slate-500 dark:text-white/50">
          Cargando documentos…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">
          {error}
        </p>
      ) : null}

      {legacy.map((draft) => (
        <div
          key={draft.key}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/25 bg-amber-400/10 px-3 py-2.5 text-xs text-amber-950 dark:text-amber-200"
        >
          <span>Borrador de este dispositivo: {draft.data.title}</span>
          <button
            type="button"
            className="rounded-md font-semibold underline"
            onClick={() =>
              void run(async () => {
                const doc = await officeRequest<OfficeDocument>("", "POST", {
                  ...draft.data,
                  import_key:
                    draft.import_key || draftImportKey(draft.key, draft.data.content),
                });
                // Solo retirar el borrador tras respuesta de éxito del servidor.
                localStorage.removeItem(draft.key);
                setLegacy((items) => items.filter((i) => i.key !== draft.key));
                onImported(doc);
              })
            }
          >
            Guardar en la app
          </button>
        </div>
      ))}

      {!loading && visibleDocs.length === 0 ? (
        <p className="rounded-xl border border-dashed border-black/[0.1] px-4 py-8 text-center text-xs text-slate-500 dark:border-white/[0.12] dark:text-white/45">
          Aquí aparecerán tus documentos y hojas. Crea uno o recupera tu borrador.
        </p>
      ) : null}

      <AnimatePresence mode="wait">
        <motion.div
          key={`${grid}-${type}-${folder}`}
          data-office-list
          data-view-mode={grid ? "grid" : "list"}
          initial={allowPanelMotion ? { opacity: 0 } : false}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: panelDuration }}
          className={
            grid
              ? "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"
              : "flex flex-col gap-2"
          }
        >
          {visibleDocs.map((doc) => (
            <OfficeDocumentCard
              key={doc.id}
              doc={doc}
              viewMode={grid ? "grid" : "list"}
              density={density}
              onOpenTitle={() =>
                void run(async () => {
                  await onOpen(doc.id);
                  onClose();
                })
              }
              onOpen={() => void run(() => onOpen(doc.id))}
              onSavePc={() => void run(() => savePc(doc))}
              onRename={() => void run(() => rename(doc))}
              onMove={() => void run(() => rename(doc, true))}
              onDuplicate={() =>
                void run(async () => {
                  await officeRequest(`/${doc.id}/duplicate`, "POST");
                })
              }
              onHistory={() =>
                void run(async () => {
                  setHistoryDoc(await officeRequest<OfficeDocument>(`/${doc.id}`));
                  setVersions(await officeRequest(`/${doc.id}/versions`));
                })
              }
              onDelete={() => {
                if (window.confirm(`¿Borrar «${doc.title}» y su historial?`)) {
                  void run(async () => {
                    await officeRequest(`/${doc.id}`, "DELETE");
                    if (active?.id === doc.id) onNew();
                  });
                }
              }}
            />
          ))}
        </motion.div>
      </AnimatePresence>

      {versions ? (
        <OfficeVersionHistory
          versions={versions}
          onClose={() => setVersions(null)}
          onRestore={(v) =>
            void run(async () => {
              const target = historyDoc || active;
              if (!target) return;
              const restored = await officeRequest<OfficeDocument>(
                `/${target.id}/versions/${v.id}/restore`,
                "POST",
                { revision: target.revision },
              );
              onRestore(restored);
              setVersions(null);
            })
          }
        />
      ) : null}
    </section>
  );
}
