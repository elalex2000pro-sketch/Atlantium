"use client";

import {useWorkspaceRefresh,useWorkspaceView} from "@/hooks/use-workspace-view";
import {apiRequest} from "@/lib/api";
import { announceUndo } from "@/lib/workspace";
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
  FolderPlus,
  Search,
  Trash2,
} from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { usePreferences } from "@/components/preferences-provider";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SelectMenu } from "@/components/ui/select-menu";
import { ViewToggle } from "@/components/ui/view-toggle";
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
  const [customFolders, setCustomFolders] = useState<string[]>([]);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [inlinePrompt, setInlinePrompt] = useState<{
    doc: OfficeDocument;
    move: boolean;
    value: string;
  } | null>(null);
  const [confirmDiscardKey, setConfirmDiscardKey] = useState<string | null>(null);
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

  useWorkspaceRefresh(()=>void refresh());
  useWorkspaceView(user?.id,"office",{order,folder},saved=>{
    setOrder(saved.order||"updated");setFolder(saved.folder||"");
  });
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

  async function openDoc(id: string) {
    await run(async () => {
      await onOpen(id);
      void apiRequest("/api/v1/workspace/office/"+id,{method:"POST",body:JSON.stringify({action:"open"})}).catch(()=>{});
      onClose();
    });
  }

  async function rename(doc: OfficeDocument, move = false) {
    setInlinePrompt({
      doc,
      move,
      value: move ? doc.folder || "" : doc.title,
    });
  }

  async function submitInlinePrompt() {
    if (!inlinePrompt) return;
    const { doc, move, value } = inlinePrompt;
    if (!move && !value.trim()) return;
    setInlinePrompt(null);
    await run(async () => {
      const full = await officeRequest<OfficeDocument>(`/${doc.id}`);
      const trimmed = value.trim();
      const result = await officeRequest<OfficeDocument>(`/${doc.id}`, "PUT", {
        title: move ? full.title : trimmed,
        kind: full.kind,
        content: full.content,
        settings: full.settings,
        schema_version: full.schema_version,
        folder: move ? trimmed || null : full.folder,
        revision: doc.revision,
        checkpoint: true,
      });
      if (move) announceUndo(userScope,[{id:doc.id,kind:"office"}],"move",[full.folder]);
      if (move && trimmed && !customFolders.includes(trimmed)) {
        setCustomFolders((prev) => [...prev, trimmed]);
      }
      if (active?.id === doc.id) onRestore(result);
    });
  }

  function handleCreateFolder() {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setCustomFolders((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setFolder(trimmed);
    setNewFolderName("");
    setNewFolderOpen(false);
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
    for (const name of customFolders) counts.set(name, 0);
    for (const d of docs) {
      if (d.folder) counts.set(d.folder, (counts.get(d.folder) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [docs, customFolders]);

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
      <PageHeader
        headingLevel={dashboard ? "h1" : "h2"}
        title={dashboard ? "Documentos y hojas" : "Mis documentos"}
        subtitle={
          isDetailed
            ? docs.length === 0
              ? "Sin archivos"
              : q || folder || type
                ? `${visibleDocs.length} de ${docs.length} ${docs.length === 1 ? "archivo" : "archivos"}`
                : `${docs.length} ${docs.length === 1 ? "archivo" : "archivos"}`
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onNew}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-primary px-3 text-[12px] font-medium text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Nuevo documento
            </button>
            {onNewSheet ? (
              <button
                type="button"
                onClick={onNewSheet}
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-white/75 px-3 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.04] dark:bg-white/[0.05] dark:hover:bg-white/[0.1]"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Nueva hoja
              </button>
            ) : null}
            {dashboard && onPc ? (
              <button
                type="button"
                onClick={onPc}
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-white/75 px-3 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.04] dark:bg-white/[0.05] dark:hover:bg-white/[0.1]"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Abrir desde el PC
              </button>
            ) : null}
            {!dashboard ? (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-white/75 px-3 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.04] dark:bg-white/[0.05] dark:hover:bg-white/[0.1]"
              >
                Volver al editor
              </button>
            ) : null}
          </div>
        }
      />

      {/* Barra de búsqueda, filtros y alternancia cuadrícula/lista */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[180px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            aria-label="Buscar documentos"
            placeholder="Buscar documentos…"
            className="h-8 w-full rounded-[7px] border border-[var(--ws-border)] bg-white/75 pl-8 pr-3 text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40 dark:bg-white/[0.04]"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>

        <SelectMenu
          value={order}
          onValueChange={setOrder}
          ariaLabel="Ordenar"
          options={[
            { value: "updated", label: "Última modificación" },
            { value: "created", label: "Fecha de creación" },
            { value: "title", label: "Nombre" },
          ]}
          triggerClassName="min-w-[10.5rem]"
        />

        <SelectMenu
          value={folder}
          onValueChange={setFolder}
          ariaLabel="Carpeta"
          options={[
            { value: "", label: "Todas las carpetas" },
            ...folders.map((f) => ({ value: f.name, label: f.name })),
          ]}
          triggerClassName="min-w-[10rem]"
        />

        <SelectMenu
          value={type}
          onValueChange={setType}
          ariaLabel="Filtrar por tipo"
          options={[
            { value: "", label: "Todos los tipos" },
            { value: "document", label: "Documentos" },
            { value: "sheet", label: "Hojas" },
          ]}
          triggerClassName="min-w-[8.75rem]"
        />

        <button
          type="button"
          onClick={() => setNewFolderOpen((v) => !v)}
          className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-white/75 px-2.5 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.04] dark:bg-white/[0.05] dark:hover:bg-white/[0.1]"
        >
          <FolderPlus className="h-3.5 w-3.5 text-muted-foreground" />
          <span className="hidden sm:inline">Nueva carpeta</span>
        </button>

        <ViewToggle
          value={grid ? "grid" : "list"}
          onChange={(next) => setViewGrid(next === "grid")}
          ariaLabel="Vista del explorador"
          layoutId="office-view-toggle"
        />
      </div>

      {newFolderOpen ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            handleCreateFolder();
          }}
          className="ws-surface flex flex-wrap items-center gap-2 p-2.5"
        >
          <FolderPlus className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            type="text"
            value={newFolderName}
            onChange={(event) => setNewFolderName(event.target.value)}
            placeholder="Nombre de la nueva carpeta…"
            aria-label="Nombre de la nueva carpeta"
            className="h-8 min-w-[180px] flex-1 rounded-[7px] border border-[var(--ws-border)] bg-background px-2.5 text-[12.5px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          <button
            type="submit"
            disabled={!newFolderName.trim()}
            className="inline-flex h-8 items-center rounded-[7px] bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-45"
          >
            Crear
          </button>
          <button
            type="button"
            onClick={() => {
              setNewFolderOpen(false);
              setNewFolderName("");
            }}
            className="inline-flex h-8 items-center rounded-[7px] px-2.5 text-[12px] font-medium text-muted-foreground hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.07]"
          >
            Cancelar
          </button>
        </form>
      ) : null}

      {inlinePrompt ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitInlinePrompt();
          }}
          className="ws-surface flex flex-wrap items-center gap-2 p-2.5"
        >
          <span className="text-[12px] font-medium text-muted-foreground">
            {inlinePrompt.move ? "Mover a carpeta:" : "Renombrar documento:"}
          </span>
          <input
            autoFocus
            type="text"
            value={inlinePrompt.value}
            onChange={(event) =>
              setInlinePrompt((curr) => (curr ? { ...curr, value: event.target.value } : null))
            }
            placeholder={inlinePrompt.move ? "Vacío para quitar carpeta" : "Título del documento"}
            className="h-8 min-w-[180px] flex-1 rounded-[7px] border border-[var(--ws-border)] bg-background px-2.5 text-[12.5px] text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          <button
            type="submit"
            className="inline-flex h-8 items-center rounded-[7px] bg-primary px-3 text-[12px] font-medium text-primary-foreground hover:bg-primary/90"
          >
            Guardar
          </button>
          <button
            type="button"
            onClick={() => setInlinePrompt(null)}
            className="inline-flex h-8 items-center rounded-[7px] px-2.5 text-[12px] font-medium text-muted-foreground hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.07]"
          >
            Cancelar
          </button>
        </form>
      ) : null}

      {/* Carpetas reales como accesos rápidos */}
      {folders.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" aria-label="Carpetas">
          <button
            type="button"
            onClick={() => setFolder("")}
            aria-pressed={folder === ""}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-2.5 text-[11.5px] font-medium transition-colors",
              folder === ""
                ? "border-black/[0.1] bg-black/[0.08] text-foreground dark:border-white/[0.16] dark:bg-white/[0.14] dark:text-white"
                : "border-[var(--ws-border)] bg-transparent text-muted-foreground hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]",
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
                "inline-flex h-7 items-center gap-1.5 rounded-[7px] border px-2.5 text-[11.5px] font-medium transition-colors",
                folder === item.name
                  ? "border-black/[0.1] bg-black/[0.08] text-foreground dark:border-white/[0.16] dark:bg-white/[0.14] dark:text-white"
                  : "border-[var(--ws-border)] bg-transparent text-muted-foreground hover:bg-black/[0.04] hover:text-foreground dark:hover:bg-white/[0.06]",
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
          className="ws-surface p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-muted-foreground">
              <Clock className="h-3.5 w-3.5" />
              Recientes
            </h3>
            <button
              type="button"
              onClick={toggleRecents}
              aria-expanded={!recentsCollapsed}
              aria-label={recentsCollapsed ? "Mostrar recientes" : "Ocultar recientes"}
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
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
                        className="flex min-w-0 items-start gap-2.5 rounded-lg border border-[var(--ws-border)] bg-white/60 p-2.5 text-left transition-colors hover:bg-black/[0.03] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]"
                        onClick={() => void openDoc(doc.id)}
                      >
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-black/[0.05] text-muted-foreground dark:bg-white/[0.08]">
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <strong className="block truncate text-[12.5px] font-semibold text-foreground">
                            {doc.title}
                          </strong>
                          {isDetailed ? (
                            <p className="mt-0.5 line-clamp-1 text-[11px] text-muted-foreground">
                              {doc.excerpt || "Sin contenido todavía"}
                            </p>
                          ) : null}
                          <p className="mt-0.5 text-[10.5px] text-muted-foreground/80">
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
        <h3 className="text-[12.5px] font-semibold text-muted-foreground">
          Mis documentos
        </h3>
      ) : null}

      {loading ? (
        <p role="status" className="text-xs text-muted-foreground">
          Cargando documentos…
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-rose-600 dark:text-rose-300">
          {error}
        </p>
      ) : null}

      {legacy.length > 0 ? (
        <section aria-label="Borradores locales" className="space-y-2">
          <h3 className="text-[12.5px] font-semibold text-foreground">
            Borradores locales ({legacy.length})
          </h3>
          <div className="space-y-2">
            {legacy.map((draft) => {
              const isSheet = draft.data.kind === "sheet";
              const confirming = confirmDiscardKey === draft.key;
              return (
                <div
                  key={draft.key}
                  className="ws-surface flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] bg-black/[0.04] text-muted-foreground dark:bg-white/[0.06]">
                      {isSheet ? (
                        <FileSpreadsheet className="h-4 w-4" />
                      ) : (
                        <FileText className="h-4 w-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-[13px] font-medium text-foreground">
                          {draft.data.title || (isSheet ? "Hoja sin título" : "Documento sin título")}
                        </p>
                        <span className="rounded-full border border-[var(--ws-border)] bg-black/[0.03] px-1.5 py-px text-[10.5px] font-medium text-muted-foreground dark:bg-white/[0.05]">
                          Borrador local
                        </span>
                      </div>
                      <p className="text-[11.5px] text-muted-foreground">
                        {isSheet ? "Hoja de cálculo" : "Documento de texto"} · Solo en este dispositivo
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      className="inline-flex h-7 items-center rounded-[6px] border border-[var(--ws-border)] bg-white/70 px-2.5 text-[11.5px] font-medium text-foreground transition-colors hover:bg-black/[0.04] dark:bg-white/[0.05] dark:hover:bg-white/[0.1]"
                      onClick={() =>
                        void run(async () => {
                          const doc = await officeRequest<OfficeDocument>("", "POST", {
                            ...draft.data,
                            import_key:
                              draft.import_key || draftImportKey(draft.key, draft.data.content),
                          });
                          localStorage.removeItem(draft.key);
                          setLegacy((items) => items.filter((i) => i.key !== draft.key));
                          onImported(doc);
                        })
                      }
                    >
                      Guardar en la app
                    </button>
                    {confirming ? (
                      <button
                        type="button"
                        onClick={() => {
                          localStorage.removeItem(draft.key);
                          setLegacy((items) => items.filter((i) => i.key !== draft.key));
                          setConfirmDiscardKey(null);
                        }}
                        className="inline-flex h-7 items-center rounded-[6px] bg-rose-600 px-2 text-[11px] font-medium text-white hover:bg-rose-700"
                      >
                        Confirmar
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`Descartar borrador ${draft.data.title}`}
                        title="Descartar borrador"
                        onClick={() => setConfirmDiscardKey(draft.key)}
                        className="flex h-7 w-7 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {!loading && visibleDocs.length === 0 ? (
        <EmptyState
          variant="dropzone"
          icon={<FileText className="h-5 w-5" strokeWidth={1.7} />}
          title={
            docs.length === 0
              ? "Aún no tienes documentos ni hojas"
              : "No hay archivos que coincidan"
          }
          description={
            docs.length === 0
              ? legacy.length > 0
                ? "Crea un documento nuevo, una hoja de cálculo o guarda tus borradores locales en la app."
                : "Crea un documento de texto, una hoja de cálculo o abre un archivo desde tu equipo."
              : "Prueba a cambiar la búsqueda o los filtros activos."
          }
          action={
            <button
              type="button"
              onClick={onNew}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] bg-primary px-3 text-[12px] font-medium text-primary-foreground shadow-sm hover:bg-primary/90"
            >
              <FilePlus2 className="h-3.5 w-3.5" />
              Nuevo documento
            </button>
          }
          secondaryAction={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onNewSheet ? (
                <button
                  type="button"
                  onClick={onNewSheet}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-white/75 px-3 text-[12px] font-medium text-foreground hover:bg-black/[0.04] dark:bg-white/[0.05] dark:hover:bg-white/[0.1]"
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Nueva hoja
                </button>
              ) : null}
              {dashboard && onPc ? (
                <button
                  type="button"
                  onClick={onPc}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--ws-border)] bg-white/75 px-3 text-[12px] font-medium text-foreground hover:bg-black/[0.04] dark:bg-white/[0.05] dark:hover:bg-white/[0.1]"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Abrir desde el PC
                </button>
              ) : null}
            </div>
          }
          className="min-h-[260px]"
        />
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
              onOpenTitle={() => void openDoc(doc.id)}
              onOpen={() => void openDoc(doc.id)}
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
                if (window.confirm(`¿Mover «${doc.title}» y su historial a la papelera durante 30 días?`)) {
                  void run(async () => {
                    await officeRequest(`/${doc.id}`, "DELETE");
      announceUndo(userScope,[{kind:"office",id:doc.id}]);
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
