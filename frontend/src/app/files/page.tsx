"use client";
import {useWorkspaceRefresh} from "@/hooks/use-workspace-view";
import { announceUndo } from "@/lib/workspace";
import { apiRequest } from "@/lib/api";


import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Download,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  ArrowDownUp,
  Trash2,
  Upload,
} from "lucide-react";

import { HistoricalMaterials } from "@/components/files/historical-materials";
import { PendingStudioRecovery } from "@/components/files/pending-studio-recovery";
import { StorageUsageCard } from "@/components/files/storage-usage-card";
import { useAuth } from "@/components/auth-provider";
import { AddToNotebookButton } from "@/components/add-to-notebook";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useRealtime } from "@/components/realtime-provider";
import { api, ApiError, tokenStore } from "@/lib/api";
import { currentStudioUserKey } from "@/lib/studio-pending";
import { normalizeFilename } from "@/lib/filename";
import {
  checkUploadFits,
  createCoalescedRunner,
  formatBytes,
  sortFiles,
  type SortDirection,
  type SortKey,
} from "@/lib/storage-usage";
import { uploadFileInChunks, type UploadProgress } from "@/lib/upload";
import type { Course, DocumentFile, StorageUsage } from "@/lib/types";

const ACCEPT =
  ".pdf,.epub,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv,.png,.jpg,.jpeg,.gif";

const getSessionUserId = () => currentStudioUserKey(tokenStore.get());
const getServerSessionUserId = () => null;

const BOOK_EXTENSIONS = new Set(["pdf", "epub", "docx", "txt", "md"]);

function extensionOf(filename: string): string {
  const parts = filename.toLowerCase().split(".");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

export default function FilesPage() {
  const router = useRouter();
  const { user } = useAuth();
  const sessionUserId = useSyncExternalStore(tokenStore.subscribe, getSessionUserId, getServerSessionUserId);
  const archiveUserId = user?.id === sessionUserId ? sessionUserId : null;
  const [courses, setCourses] = useState<Course[]>([]);
  const [files, setFiles] = useState<DocumentFile[]>([]);
  const [selected, setSelected] = useState<string | null>(null); // null = General
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [convertingId, setConvertingId] = useState<string | null>(null);
  // Cada dato de cuota va etiquetado con la cuenta que lo pidió; nunca se muestra el de otra.
  const [usageEntry, setUsageEntry] = useState<{ owner: string; data: StorageUsage } | null>(null);
  const [usageFailure, setUsageFailure] = useState<{ owner: string; message: string } | null>(null);
  const [usageLoading, setUsageLoading] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const inputRef = useRef<HTMLInputElement>(null);
  const uploadLock = useRef(false);
  const realtimeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const usage = usageEntry && usageEntry.owner === sessionUserId ? usageEntry.data : null;
  const usageError = usageFailure && usageFailure.owner === sessionUserId ? usageFailure.message : null;

  // Consulta la cuota real del servidor. Las llamadas simultáneas se fusionan en una
  // ejecución posterior y se descartan las respuestas de una sesión que ya no está activa.
  const refreshUsage = useMemo(
    () =>
      createCoalescedRunner(async (): Promise<StorageUsage | null> => {
        if (realtimeTimer.current) {
          clearTimeout(realtimeTimer.current);
          realtimeTimer.current = null;
        }
        const owner = getSessionUserId();
        if (!owner) return null;
        setUsageLoading(true);
        try {
          const fresh = await api.storageUsage();
          if (getSessionUserId() !== owner) return null;
          setUsageEntry({ owner, data: fresh });
          setUsageFailure(null);
          return fresh;
        } catch (e) {
          if (getSessionUserId() === owner) setUsageFailure({ owner, message: errorMessage(e) });
          return null;
        } finally {
          if (getSessionUserId() === owner) setUsageLoading(false);
        }
      }),
    [],
  );

  useWorkspaceRefresh(()=>{void load();void refreshUsage()});
  const load = useCallback(async () => {
    const [cs, fs] = await Promise.all([api.courses(), api.files()]);
    setCourses(cs);
    setFiles(fs);
  }, []);

  useEffect(() => {
    load()
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));
  }, [load]);

  useEffect(() => {
    if (sessionUserId) void refreshUsage();
  }, [sessionUserId, refreshUsage]);

  useEffect(
    () => () => {
      if (realtimeTimer.current) clearTimeout(realtimeTimer.current);
    },
    [],
  );

  useRealtime((event) => {
    if (event.event === "files" || event.event === "courses") {
      load().catch(() => undefined);
      // Los eventos suelen llegar en ráfagas: se agrupan en una sola consulta de cuota.
      if (realtimeTimer.current) clearTimeout(realtimeTimer.current);
      realtimeTimer.current = setTimeout(() => {
        realtimeTimer.current = null;
        void refreshUsage();
      }, 300);
    }
  });

  const countsByCourse = useMemo(() => {
    const counts = new Map<string | null, number>();
    for (const file of files) {
      const key = file.course_id ?? null;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [files]);

  const visibleFiles = useMemo(
    () => sortFiles(files.filter((f) => (f.course_id ?? null) === selected), sortKey, sortDirection),
    [files, selected, sortKey, sortDirection],
  );

  const selectedCourse = useMemo(
    () => courses.find((c) => c.id === selected) ?? null,
    [courses, selected],
  );

  async function onFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    // Bloqueo síncrono: evita subidas simultáneas mientras se comprueba el espacio.
    if (uploadLock.current) return;
    uploadLock.current = true;
    setUploading(true);
    setError(null);
    try {
      // Datos frescos del servidor. Si la consulta falla no se bloquea la subida con
      // cifras antiguas: la decisión definitiva es siempre del backend.
      const fresh = await refreshUsage();
      const problem = fresh ? checkUploadFits(file, fresh) : null;
      if (problem) {
        setError(problem);
        return;
      }
      setProgress({ uploadedBytes: 0, totalBytes: file.size, percent: 0 });
      // Subida por trozos reanudable; el limite por archivo lo fija el servidor.
      await uploadFileInChunks(file, {
        courseId: selected,
        onProgress: setProgress,
      });
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      uploadLock.current = false;
      setUploading(false);
      setProgress(null);
      void refreshUsage();
    }
  }

  const remove = useCallback(
    async (file: DocumentFile) => {
      try {
        if (!archiveUserId) return;
        await apiRequest("/api/v1/workspace/file/" + file.id, {method:"POST",body:JSON.stringify({action:"trash"})});
        announceUndo(archiveUserId,[{kind:"file",id:file.id}]);
        await load();
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        void refreshUsage();
      }
    },
    [load, refreshUsage, archiveUserId],
  );

  const download = useCallback(async (file: DocumentFile) => {
    try {
      await api.downloadFile(file.id, file.filename);
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  const convertToBook = useCallback(
    async (file: DocumentFile) => {
      const filename = normalizeFilename(file.filename);
      if (!BOOK_EXTENSIONS.has(extensionOf(filename))) {
        setError("Para convertirlo en libro usa PDF, EPUB, DOCX, TXT o Markdown.");
        return;
      }
      setConvertingId(file.id);
      setError(null);
      try {
        await api.importBook({
          document_id: file.id,
          title: filename.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "),
          course_id: file.course_id,
        });
        router.push("/library");
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setConvertingId(null);
      }
    },
    [router],
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Archivos</h1>
        <p className="text-sm text-muted-foreground">
          Sube PDFs y apuntes ({usage ? `hasta ${formatBytes(usage.max_file_bytes)} por archivo, ` : ""}con subida
          reanudable). Cada asignatura
          tiene su propia carpeta; lo que no asignes va a &quot;General&quot;. Desde aquí puedes
          añadir cualquier archivo como fuente de un cuaderno o convertirlo en libro.
        </p>
      </header>
      {archiveUserId && <PendingStudioRecovery key={archiveUserId} userId={archiveUserId} />}
      {archiveUserId && <HistoricalMaterials key={archiveUserId} userId={archiveUserId} />}

      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm">
          {error}
        </div>
      )}

      <StorageUsageCard
        usage={usage}
        loading={usageLoading}
        error={usageError}
        onRetry={() => void refreshUsage()}
      />

      <div className="grid gap-6 md:grid-cols-[260px_1fr]">
        {/* Carpetas */}
        <Card className="reading-surface">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm text-muted-foreground">Carpetas</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1">
            <FolderButton
              active={selected === null}
              icon={<FolderOpen className="h-4 w-4" />}
              label="General"
              count={countsByCourse.get(null) ?? 0}
              onClick={() => setSelected(null)}
            />
            {courses.map((course) => (
              <FolderButton
                key={course.id}
                active={selected === course.id}
                icon={
                  <Folder className="h-4 w-4" style={{ color: course.color ?? undefined }} />
                }
                label={course.name}
                count={countsByCourse.get(course.id) ?? 0}
                onClick={() => setSelected(course.id)}
              />
            ))}
            {courses.length === 0 && (
              <p className="px-2 text-xs text-muted-foreground">
                 Crea asignaturas en &quot;Asignaturas&quot; para tener carpetas.
              </p>
            )}
          </CardContent>
        </Card>

        {/* Archivos de la carpeta seleccionada */}
        <Card className="reading-surface">
          <CardHeader className="flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base">
              {selectedCourse ? selectedCourse.name : "General"}
            </CardTitle>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1">
                <ArrowDownUp className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <select
                  aria-label="Ordenar archivos por"
                  value={`${sortKey}:${sortDirection}`}
                  onChange={(event) => {
                    const [key, direction] = event.target.value.split(":");
                    setSortKey(key as SortKey);
                    setSortDirection(direction as SortDirection);
                  }}
                  className="h-9 rounded-xl border border-border/60 bg-background/40 px-2 text-sm backdrop-blur focus-visible:outline focus-visible:outline-2"
                >
                  <option value="date:desc">Más recientes</option>
                  <option value="date:asc">Más antiguos</option>
                  <option value="name:asc">Nombre (A-Z)</option>
                  <option value="name:desc">Nombre (Z-A)</option>
                  <option value="size:desc">Tamaño (mayor)</option>
                  <option value="size:asc">Tamaño (menor)</option>
                </select>
              </div>
              <input
                ref={inputRef}
                type="file"
                accept={ACCEPT}
                className="hidden"
                onChange={onFileChange}
              />
              <Button
                size="sm"
                onClick={() => inputRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                Subir archivo
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {uploading && progress && (
              <div className="space-y-1 rounded-md border border-border/60 px-3 py-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Subiendo... {progress.percent}%</span>
                  <span>
                    {formatBytes(progress.uploadedBytes)} / {formatBytes(progress.totalBytes)}
                  </span>
                </div>
                <Progress value={progress.percent} />
              </div>
            )}

            {loading && <p className="text-sm text-muted-foreground">Cargando...</p>}

            {!loading &&
              visibleFiles.map((file) => (
                <FileRow
                  key={file.id}
                  file={file}
                  converting={convertingId === file.id}
                  onConvert={convertToBook}
                  onDownload={download}
                  onRemove={remove}
                />
              ))}

            {!loading && visibleFiles.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Esta carpeta esta vacia. Sube un PDF o apunte con el boton de arriba.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

const FileRow = memo(function FileRow({
  file,
  converting,
  onConvert,
  onDownload,
  onRemove,
}: {
  file: DocumentFile;
  converting: boolean;
  onConvert: (file: DocumentFile) => void;
  onDownload: (file: DocumentFile) => void;
  onRemove: (file: DocumentFile) => void;
}) {
  const filename = normalizeFilename(file.filename);
  return (
    <div data-material={file.class_id?undefined:"file:"+file.id} className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2 text-sm">
      <div className="min-w-0">
        <span className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate font-medium" title={filename}>
            {filename}
          </span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {formatBytes(file.size_bytes)}
          </span>
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <AddToNotebookButton documentId={file.id} label="" size="icon" />
        {BOOK_EXTENSIONS.has(extensionOf(filename)) && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onConvert(file)}
            disabled={converting}
            title="Convertir en libro y abrir en la Biblioteca"
            aria-label="Convertir en libro"
          >
            {converting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <BookOpen className="h-4 w-4" />
            )}
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Descargar ${filename}`}
          title={`Descargar ${filename}`}
          onClick={() => onDownload(file)}
        >
          <Download className="h-4 w-4" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Borrar ${filename}`}
          title={`Borrar ${filename}`}
          onClick={() => onRemove(file)}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
});

const FolderButton = memo(function FolderButton({
  active,
  icon,
  label,
  count,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  count: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center justify-between rounded-md px-3 py-2 text-sm transition-colors ${
        active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-accent"
      }`}
    >
      <span className="flex min-w-0 items-center gap-2">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <span className="text-xs">{count}</span>
    </button>
  );
});
