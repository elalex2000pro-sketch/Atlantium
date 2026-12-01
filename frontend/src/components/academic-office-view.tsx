"use client";

// Academic Office conserva la edición local y sincroniza documentos privados con la API.
import { pickOfficeFile, saveOfficeFile } from "@/lib/office-file-actions";
import { OfficeLibrary } from "@/components/office/office-library";
import { useOfficeStorage } from "@/components/office/use-office-storage";
import { OfficeData } from "@/lib/office-storage";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Loader2,
  Save,
} from "lucide-react";

import { SheetEditor } from "@/components/office/sheet-editor";
import { usePreferences } from "@/components/preferences-provider";
import {
  buildDocumentHtml,
  downloadFile,
  exportDocumentAsHtml,
  printDocumentAsPdf,
  safeFileName,
} from "@/lib/office-doc";
import {
  SHEET_COLS,
  SHEET_ROWS,
  evaluateSheet,
  parseCsv,
  sheetToCsv,
  sheetToSpreadsheetMl,
  type CellMap,
} from "@/lib/office-sheet";
import { cn } from "@/lib/utils";

type OfficeModule = "document" | "sheet";

// CKEditor 5 necesita el DOM: se carga solo en cliente y en su propio chunk.
const WriterEditor = dynamic(
  () =>
    import("@/components/office/writer-editor").then((module) => ({
      default: module.WriterEditor,
    })),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Cargando motor ofimático...
      </div>
    ),
  },
);

const DEFAULT_DOC = `<h1>Documento sin título</h1><p>Empieza a escribir aquí. Puedes dar formato con la barra superior y exportar a Word, HTML o PDF.</p><p></p>`;

function OfficeActionButton({
  label,
  onClick,
  children,
  primary = false,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  primary?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-medium transition-colors disabled:opacity-50",
        primary
          ? "border-slate-900 bg-slate-900 text-white hover:bg-slate-800 dark:border-white dark:bg-white dark:text-slate-950 dark:hover:bg-white/90"
          : "border-black/[0.08] bg-white/75 text-slate-700 hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/80 dark:hover:bg-white/[0.12]",
      )}
    >
      {children}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

export function AcademicOfficeView({
  consumeCreateRequest,
  documentId,
}: {
  consumeCreateRequest?: () => OfficeModule | null;
  documentId?: string;
}) {
  const router = useRouter();
  const { density } = usePreferences();
  const isDetailed = density === "detailed";
  const [loadError, setLoadError] = useState("");
  const [module, setModule] = useState<OfficeModule>("document");
  const [docName, setDocName] = useState("Documento sin título");
  const [docHtml, setDocHtml] = useState(DEFAULT_DOC);
  const [sheetName, setSheetName] = useState("Hoja sin título");
  const [cells, setCells] = useState<CellMap>({});
  const [library, setLibrary] = useState(true);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [folder, setFolder] = useState<string | null>(null);
  const [toolbarCollapsed, setToolbarCollapsed] = useState(false);

  const openRef = useRef<HTMLInputElement>(null);

  const data: OfficeData = {
    title: module === "document" ? docName : sheetName,
    kind: module,
    content: module === "document" ? docHtml : JSON.stringify(cells),
    schema_version: 1,
    settings,
    folder,
  };
  const storage = useOfficeStorage(data, (doc) => {
    setModule(doc.kind);
    setSettings(doc.settings);
    setFolder(doc.folder);
    if (doc.kind === "document") {
      setDocName(doc.title);
      setDocHtml(doc.content);
    } else {
      setSheetName(doc.title);
      try {
        setCells(JSON.parse(doc.content));
      } catch {
        setCells({});
      }
    }
  });
  const openDocument = storage.open;
  useEffect(() => {
    if (documentId) {
      void openDocument(documentId)
        .then(() => setLibrary(false))
        .catch((e) => setLoadError(e.message));
    }
  }, [documentId, openDocument]);
  useEffect(() => {
    if (documentId && storage.active && storage.active.id !== documentId) {
      router.replace(`/office/${storage.active.id}`);
    }
  }, [documentId, storage.active, router]);

  const saving = storage.status === "Guardando";
  const savedAt = storage.savedAt;
  function saveNow(nameOverride?: string) {
    if (nameOverride) void storage.copy(nameOverride);
    else void storage.save();
  }
  useEffect(() => {
    const requested = consumeCreateRequest?.();
    if (requested) void createNew(requested);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consumeCreateRequest]);

  async function createNew(kind: OfficeModule) {
    await storage.fresh({
      title: kind === "document" ? "Documento sin título" : "Hoja sin título",
      kind,
      content: kind === "document" ? DEFAULT_DOC : "{}",
      schema_version: 1,
      settings: {},
      folder: null,
    });
    setLibrary(false);
  }
  async function showLibrary() {
    await storage.save(true);
    if (documentId) router.push("/office");
    else setLibrary(true);
  }
  async function openFromPc() {
    if (module === "sheet") {
      openRef.current?.click();
      return;
    }
    const result = await pickOfficeFile();
    if (!result) {
      openRef.current?.click();
      return;
    }
    if (!result.ok) {
      if (result.error) window.alert(result.error);
      return;
    }
    if (result.file) await openFile(result.file);
  }
  async function saveToPc(kind: "html" | "txt") {
    const element = document.createElement("div");
    element.innerHTML = docHtml;
    const text =
      kind === "html"
        ? buildDocumentHtml(docName, docHtml)
        : element.innerText || element.textContent || "";
    const name = `${safeFileName(docName)}.${kind}`;
    const blob = new Blob([text], {
      type: kind === "html" ? "text/html;charset=utf-8" : "text/plain;charset=utf-8",
    });
    const result = await saveOfficeFile(name, blob);
    if (!result.ok && !result.canceled)
      window.alert(result.error || "No se pudo guardar el archivo");
  }

  const computed = evaluateSheet(cells);
  const filledCells = Object.keys(cells).length;

  function newDocument() {
    void createNew(module);
  }

  async function openFile(file: File) {
    if (file.size > 5 * 1024 * 1024) {
      window.alert("El archivo supera el límite de 5 MB.");
      return;
    }
    if (module === "document") {
      try {
        const { readOfficeFile } = await import("@/lib/office-docx");
        const result = await readOfficeFile(file);
        if (!result) return;
        await storage.fresh({
          title: file.name.replace(/\.[^.]+$/, ""),
          kind: "document",
          content: result.html,
          schema_version: 1,
          settings: result.settings,
          folder: null,
        });
        setLibrary(false);
      } catch (e) {
        window.alert(e instanceof Error ? e.message : "No se pudo importar el documento");
      }
    } else {
      const text = await file.text();
      await storage.fresh({
        title: file.name,
        kind: "sheet",
        content: JSON.stringify(parseCsv(text)),
        schema_version: 1,
        settings: {},
        folder: null,
      });
      setLibrary(false);
    }
  }

  function exportDocument(kind: "docx" | "html" | "pdf") {
    const name = safeFileName(docName);
    if (kind === "docx")
      void import("@/lib/office-docx")
        .then((m) => m.saveDocx(name, docHtml, settings))
        .catch((e) => window.alert(e.message));
    else if (kind === "html") exportDocumentAsHtml(name, docHtml);
    else printDocumentAsPdf(name, docHtml);
  }

  function exportSheet(kind: "csv" | "xls") {
    const name = safeFileName(sheetName);
    if (kind === "csv") {
      const csv = `\uFEFF${sheetToCsv(computed, SHEET_ROWS, SHEET_COLS)}`;
      downloadFile(`${name}.csv`, new Blob([csv], { type: "text/csv;charset=utf-8" }));
    } else {
      const xml = sheetToSpreadsheetMl(computed, sheetName, SHEET_ROWS, SHEET_COLS);
      downloadFile(
        `${name}.xls`,
        new Blob([xml], { type: "application/vnd.ms-excel" }),
      );
    }
  }

  return (
    <div
      data-office-view
      data-density={density}
      className="academic-office-panel glass-card relative flex h-[calc(100dvh-10rem)] min-h-[480px] flex-col overflow-hidden rounded-2xl border border-black/[0.08] dark:border-white/[0.09] sm:min-h-[560px]"
    >
      {/* Barra superior compacta y sobria */}
      <header className="relative z-10 flex flex-wrap items-center gap-2 border-b border-black/[0.07] bg-white/70 px-3 py-2 backdrop-blur-xl dark:border-white/[0.08] dark:bg-white/[0.04] sm:px-4">
        <OfficeActionButton
          label={documentId ? "Volver a Office" : "Mis documentos"}
          onClick={() => void showLibrary()}
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </OfficeActionButton>

        <span
          role="status"
          className="rounded-md bg-black/[0.045] px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:bg-white/[0.08] dark:text-white/65"
        >
          {storage.status}
        </span>

        {!toolbarCollapsed ? (
          <div className="order-3 flex w-full gap-1 rounded-lg border border-black/[0.07] bg-black/[0.03] p-0.5 sm:order-none sm:ml-2 sm:w-auto dark:border-white/[0.08] dark:bg-white/[0.04]">
            {(
              [
                { id: "document", label: "Documento", icon: FileText },
                { id: "sheet", label: "Hoja de cálculo", icon: FileSpreadsheet },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (tab.id !== module) void createNew(tab.id);
                }}
                aria-pressed={module === tab.id}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors sm:flex-none",
                  module === tab.id
                    ? "bg-white text-slate-950 shadow-sm dark:bg-white/15 dark:text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-white/60 dark:hover:text-white",
                )}
              >
                <tab.icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            ))}
          </div>
        ) : null}

        <div className="ml-auto flex items-center gap-1.5">
          {!toolbarCollapsed ? (
            <input
              value={module === "document" ? docName : sheetName}
              onChange={(event) =>
                module === "document"
                  ? setDocName(event.target.value)
                  : setSheetName(event.target.value)
              }
              aria-label="Nombre del archivo"
              className="hidden h-8 w-44 rounded-lg border border-black/[0.08] bg-white/80 px-2.5 text-[12px] font-medium text-slate-900 outline-none focus:border-slate-400 dark:border-white/10 dark:bg-white/[0.06] dark:text-white sm:block"
            />
          ) : null}

          {module === "sheet" && !toolbarCollapsed ? (
            <>
              <OfficeActionButton label="Nuevo" onClick={newDocument}>
                <FilePlus2 className="h-3.5 w-3.5" />
              </OfficeActionButton>
              <OfficeActionButton label="Abrir" onClick={() => openRef.current?.click()}>
                <FolderOpen className="h-3.5 w-3.5" />
              </OfficeActionButton>
              <OfficeActionButton label="Guardar" onClick={() => saveNow()} primary>
                <Save className="h-3.5 w-3.5" />
              </OfficeActionButton>
            </>
          ) : null}

          {!library ? (
            <button
              type="button"
              onClick={() => setToolbarCollapsed((value) => !value)}
              aria-expanded={!toolbarCollapsed}
              aria-label={
                toolbarCollapsed ? "Mostrar barra de herramientas" : "Plegar barra de herramientas"
              }
              title={
                toolbarCollapsed ? "Mostrar barra de herramientas" : "Plegar barra de herramientas"
              }
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-black/[0.08] bg-white/75 text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-white/70 dark:hover:bg-white/[0.12] dark:hover:text-white"
            >
              {toolbarCollapsed ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" />
              )}
            </button>
          ) : null}
        </div>

        <input
          ref={openRef}
          type="file"
          className="hidden"
          accept={module === "document" ? ".docx,.html,.htm,.txt,.md" : ".csv,.txt"}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void openFile(file);
            event.target.value = "";
          }}
        />
      </header>

      {/* Barra de exportación para hojas de cálculo (plegable sin remontar el editor) */}
      {module === "sheet" && !library && !toolbarCollapsed ? (
        <div className="relative z-10 flex flex-wrap items-center gap-1.5 border-b border-black/[0.06] bg-white/50 px-3 py-1.5 dark:border-white/[0.08] dark:bg-white/[0.02] sm:px-4">
          <span className="mr-1 flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-white/50">
            <Download className="h-3.5 w-3.5" /> Exportar
          </span>
          <OfficeActionButton label="CSV" onClick={() => exportSheet("csv")}>
            <Download className="h-3.5 w-3.5" />
          </OfficeActionButton>
          <OfficeActionButton label="Excel (.xls)" onClick={() => exportSheet("xls")}>
            <FileSpreadsheet className="h-3.5 w-3.5" />
          </OfficeActionButton>
          <span className="ml-auto flex items-center gap-1 text-[11px] text-slate-500 dark:text-white/50">
            {saving ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" /> Guardando...
              </>
            ) : savedAt ? (
              <>
                <Check className="h-3 w-3 text-emerald-500" /> Guardado en este dispositivo
              </>
            ) : (
              "Los cambios se guardan solos"
            )}
          </span>
        </div>
      ) : null}

      {storage.error ? (
        <div
          role="alert"
          className="relative z-10 flex items-center justify-between gap-2 bg-amber-400/15 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <span>{storage.error}</span>
          <button
            type="button"
            className="rounded-md underline"
            onClick={() => void storage.copy(`${docName} (recuperado)`)}
          >
            Guardar como copia
          </button>
        </div>
      ) : null}

      {/* Área de trabajo: conserva instancias de WriterEditor y SheetEditor */}
      <div className="relative z-10 flex min-h-0 flex-1 flex-col">
        {documentId && library ? (
          <p role="status" className="p-6 text-sm text-slate-500 dark:text-white/55">
            {loadError || "Cargando documento…"}
          </p>
        ) : library ? (
          <OfficeLibrary
            active={storage.active}
            onOpen={storage.open}
            onNew={() => void createNew("document")}
            onNewSheet={() => void createNew("sheet")}
            onClose={() => setLibrary(false)}
            onRestore={(doc) => storage.install(doc, doc)}
            onImported={(doc) => storage.install(doc, doc)}
          />
        ) : module === "document" ? (
          <WriterEditor
            key={storage.active?.id || "new"}
            initialSettings={settings}
            onSettingsChange={setSettings}
            onSaveToPc={(kind) => void saveToPc(kind)}
            html={docHtml}
            documentName={docName}
            saving={saving}
            savedAt={savedAt}
            onChange={setDocHtml}
            onNew={newDocument}
            onOpen={() => void openFromPc()}
            onSave={() => saveNow()}
            onSaveAs={(name) => saveNow(name)}
            onExport={exportDocument}
          />
        ) : (
          <SheetEditor cells={cells} onChange={setCells} />
        )}
      </div>

      {module === "sheet" && !library && isDetailed ? (
        <footer className="relative z-10 flex flex-wrap items-center gap-x-4 border-t border-black/[0.06] px-4 py-1.5 text-[10.5px] text-slate-500 dark:border-white/[0.08] dark:text-white/45">
          <span>Academic Office · biblioteca privada</span>
          <span className="ml-auto">{filledCells} celdas · CSV y Excel</span>
        </footer>
      ) : null}
    </div>
  );
}
