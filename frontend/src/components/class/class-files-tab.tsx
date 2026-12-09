"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { FileText, Loader2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { api, tokenStore } from "@/lib/api";
import { currentStudioUserKey } from "@/lib/studio-pending";
import type { DocumentFile } from "@/lib/types";
import { type UploadProgress } from "@/lib/upload";

const getSessionUserId = () => currentStudioUserKey(tokenStore.get());
const getServerSessionUserId = () => null;

export function ClassFilesTab({
  fileInputRef,
  ACCEPT,
  onFileChange,
  uploading,
  progress,
  formatBytes,
  files,
  searching,
  SharedFileRow,
  canDeleteFile,
  downloadFile,
  removeFile,
}: {
  fileInputRef: React.RefObject<HTMLInputElement>;
  ACCEPT: ".pdf,.epub,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.md,.csv,.png,.jpg,.jpeg,.gif";
  onFileChange: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  uploading: boolean;
  progress: UploadProgress | null;
  formatBytes: (bytes: number) => string;
  files: DocumentFile[];
  searching: boolean;
  SharedFileRow: React.NamedExoticComponent<{
    file: DocumentFile;
    canDelete: boolean;
    onDownload: (file: DocumentFile) => void;
    onRemove: (file: DocumentFile) => void;
  }>;
  canDeleteFile: (file: DocumentFile) => boolean;
  downloadFile: (file: DocumentFile) => Promise<void>;
  removeFile: (file: DocumentFile) => Promise<void>;
}) {
  const sessionUserId = useSyncExternalStore(
    tokenStore.subscribe,
    getSessionUserId,
    getServerSessionUserId,
  );
  // Límite por archivo efectivo según el servidor; aislado por cuenta.
  const [limitEntry, setLimitEntry] = useState<{ owner: string; maxFileBytes: number } | null>(null);
  const maxFileBytes =
    limitEntry && limitEntry.owner === sessionUserId ? limitEntry.maxFileBytes : null;

  useEffect(() => {
    if (!sessionUserId) return;
    let active = true;
    api
      .storageUsage()
      .then((usage) => {
        if (active && getSessionUserId() === sessionUserId) {
          setLimitEntry({ owner: sessionUserId, maxFileBytes: usage.max_file_bytes });
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [sessionUserId]);

  return (
    <Card className="min-w-0 rounded-xl border-border/60 bg-card/65 shadow-none">
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b border-border/50 p-3 sm:px-4">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary" />
          <CardTitle className="text-sm font-semibold">Archivos de la clase</CardTitle>
          <span className="text-xs tabular-nums text-muted-foreground">
            {files.length}
          </span>
        </div>
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPT}
            className="hidden"
            onChange={onFileChange}
          />
          <Button
            size="sm"
            className="h-8 rounded-lg text-xs"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            Subir archivo
          </Button>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-1 pt-0">
        {uploading && progress && (
          <div className="space-y-1.5 border-b border-primary/25 bg-primary/5 px-3 py-2.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Subiendo… {progress.percent}%</span>
              <span>
                {formatBytes(progress.uploadedBytes)} / {formatBytes(progress.totalBytes)}
              </span>
            </div>
            <Progress value={progress.percent} />
          </div>
        )}

        {!searching && files.length === 0 && !uploading && (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            No hay archivos compartidos todavía
            {maxFileBytes !== null ? ` (hasta ${formatBytes(maxFileBytes)} por archivo)` : ""}.
          </p>
        )}

        {files.map((file) => (
          <SharedFileRow
            key={file.id}
            file={file}
            canDelete={canDeleteFile(file)}
            onDownload={downloadFile}
            onRemove={removeFile}
          />
        ))}
      </CardContent>
    </Card>
  );
}
