"use client";

import { FileText, Loader2, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import type { DocumentFile } from "@/lib/types";
import { type UploadProgress } from "@/lib/upload";

export function ClassFilesTab({
  fileInputRef,
  ACCEPT,
  onFileChange,
  uploading,
  progress,
  formatBytes,
  files,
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
  return (
    <Card className="app-glass min-w-0 rounded-xl border-border/60 shadow-sm">
      <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 border-b border-border/40 pb-3">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-primary" />
          <CardTitle className="text-sm font-semibold">Archivos de la clase</CardTitle>
          <span className="rounded-md border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground">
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
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            Subir archivo
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2 pt-3">
        {uploading && progress && (
          <div className="space-y-1.5 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="font-medium text-foreground">Subiendo… {progress.percent}%</span>
              <span>
                {formatBytes(progress.uploadedBytes)} / {formatBytes(progress.totalBytes)}
              </span>
            </div>
            <Progress value={progress.percent} />
          </div>
        )}

        {files.length === 0 && !uploading && (
          <p className="rounded-lg border border-dashed border-border/60 p-4 text-xs text-muted-foreground">
            No hay archivos compartidos todavía (hasta 20 GB por archivo).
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
