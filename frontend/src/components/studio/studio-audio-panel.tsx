"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import {
  Check,
  Copy,
  Download,
  FileAudio,
  FileText,
  Loader2,
  Mic,
  NotebookPen,
  Sparkles,
  Square,
  UploadCloud,
} from "lucide-react";

import { clock, fileSize, type Segment } from "@/lib/studio";
import type { AiOutput } from "@/lib/types";
import { cn } from "@/lib/utils";

type Props = {
  audioInputRef: RefObject<HTMLInputElement>;
  setAudioDragging: Dispatch<SetStateAction<boolean>>;
  chooseAudio: (next: File | null) => void;
  audioDragging: boolean;
  audioLoading: boolean;
  audioFile: File | null;
  transcribeAudio: (target?: File, durationHint?: number) => Promise<void>;
  recording: boolean;
  seconds: number;
  stopRecording: () => void;
  startRecording: () => Promise<void>;
  loadDemoTranscript: () => void;
  audioText: string;
  audioTitle: string;
  setAudioTitle: Dispatch<SetStateAction<string>>;
  audioDuration: number;
  audioSegments: Segment[];
  copyText: () => Promise<void>;
  copied: boolean;
  saveNotebook: () => Promise<void>;
  savingNotebook: boolean;
  notebookSaved: boolean;
  summarizeTranscript: () => Promise<void>;
  summarizing: boolean;
  summaryOutput: AiOutput | null;
  downloadPdf: (output: AiOutput) => void;
  downloadWord: (output: AiOutput) => void;
};

export function StudioAudioPanel({
  audioInputRef,
  setAudioDragging,
  chooseAudio,
  audioDragging,
  audioLoading,
  audioFile,
  transcribeAudio,
  recording,
  seconds,
  stopRecording,
  startRecording,
  loadDemoTranscript,
  audioText,
  audioTitle,
  setAudioTitle,
  audioDuration,
  audioSegments,
  copyText,
  copied,
  saveNotebook,
  savingNotebook,
  notebookSaved,
  summarizeTranscript,
  summarizing,
  summaryOutput,
  downloadPdf,
  downloadWord,
}: Props) {
  return (
    <div className="studio-scroll">
      <div className="mx-auto max-w-4xl space-y-4 pb-8">
        <section className="grid gap-4 lg:grid-cols-2">
          <div className="studio-surface p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-[color:var(--studio-ink)]">
                  Subir una grabación
                </h2>
                <p className="studio-detail-only mt-0.5 text-[12px] text-[color:var(--studio-ink-muted)]">
                  Convierte audio de clase en texto editable y apuntes
                </p>
              </div>
              <FileAudio className="h-5 w-5 text-[color:var(--studio-ink-muted)]" strokeWidth={1.6} />
            </div>

            <button
              type="button"
              onClick={() => audioInputRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setAudioDragging(true);
              }}
              onDragLeave={() => setAudioDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setAudioDragging(false);
                chooseAudio(event.dataTransfer.files?.[0] ?? null);
              }}
              className={cn(
                "mt-4 flex w-full flex-col items-center justify-center rounded-xl border border-dashed px-5 py-8 text-center transition-colors",
                audioDragging
                  ? "border-[color:var(--studio-accent)] bg-[color:var(--studio-surface-selected)]"
                  : "border-[color:var(--studio-edge-strong)] bg-[color:var(--studio-canvas)] hover:bg-[color:var(--studio-surface-hover)]",
              )}
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-[color:var(--studio-edge)] bg-[color:var(--studio-control)] text-[color:var(--studio-ink-muted)]">
                {audioLoading ? (
                  <Loader2 className="h-5 w-5 animate-spin text-[color:var(--studio-accent)]" />
                ) : (
                  <UploadCloud className="h-5 w-5" strokeWidth={1.6} />
                )}
              </span>
              <span className="mt-3 text-[13px] font-medium text-[color:var(--studio-ink)]">
                {audioFile ? audioFile.name : "Arrastra un MP3, M4A, WAV, OGG o WEBM"}
              </span>
              <span className="mt-1 text-[11.5px] text-[color:var(--studio-ink-muted)]">
                Máximo 24 MB · el audio no se guarda en la biblioteca
              </span>
            </button>

            <input
              ref={audioInputRef}
              type="file"
              accept=".mp3,.m4a,.wav,.ogg,.webm,.mp4,.mpeg,.mpga,.flac,audio/*"
              className="hidden"
              onChange={(event) => chooseAudio(event.target.files?.[0] ?? null)}
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] tabular-nums text-[color:var(--studio-ink-muted)]">
                {audioFile ? `${fileSize(audioFile.size)} listos` : "Ningún archivo seleccionado"}
              </p>
              <button
                type="button"
                onClick={() => void transcribeAudio()}
                disabled={audioLoading || !audioFile}
                className="studio-btn studio-btn-primary h-9 px-3.5"
              >
                {audioLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileAudio className="h-4 w-4" strokeWidth={1.6} />
                )}
                {audioLoading ? "Transcribiendo…" : "Transcribir audio"}
              </button>
            </div>
          </div>

          <div className="studio-surface p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-semibold text-[color:var(--studio-ink)]">
                  Grabar una clase
                </h2>
                <p className="studio-detail-only mt-0.5 text-[12px] text-[color:var(--studio-ink-muted)]">
                  Usa el micrófono del navegador y transcribe al detener
                </p>
              </div>
              <span
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-[11.5px] font-medium",
                  recording
                    ? "border-red-500/30 bg-[color:var(--studio-danger-bg)] text-[color:var(--studio-danger)]"
                    : "border-[color:var(--studio-edge)] bg-[color:var(--studio-canvas)] text-[color:var(--studio-ink-muted)]",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-1.5 w-1.5 rounded-full",
                    recording ? "bg-[color:var(--studio-danger)]" : "bg-[color:var(--studio-ink-muted)]",
                  )}
                />
                {recording ? "Grabando" : "Listo"}
              </span>
            </div>

            <div className="mt-4 rounded-xl border border-[color:var(--studio-edge)] bg-[color:var(--studio-canvas)] p-4">
              <div className="flex h-14 items-center justify-center gap-[3px]" aria-hidden="true">
                {Array.from({ length: 32 }, (_, index) => (
                  <span
                    key={index}
                    className={cn(
                      "w-[3px] rounded-full transition-colors",
                      recording
                        ? "bg-[color:var(--studio-accent)]"
                        : "bg-slate-300 dark:bg-white/20",
                    )}
                    style={{
                      height: recording
                        ? `${14 + ((index * 13) % 34)}px`
                        : `${8 + ((index * 7) % 16)}px`,
                    }}
                  />
                ))}
              </div>
              <div className="mt-2 flex items-center justify-between text-[12px] text-[color:var(--studio-ink-muted)]">
                <span className="font-medium tabular-nums text-[color:var(--studio-ink)]">
                  {clock(seconds)}
                </span>
                <span>{recording ? "Escuchando…" : "Micrófono del navegador"}</span>
              </div>
            </div>

            <div className="mt-3 flex gap-2">
              {recording ? (
                <button
                  type="button"
                  onClick={stopRecording}
                  className="studio-btn h-9 flex-1 border-red-500/30 bg-red-600 text-white hover:bg-red-700"
                >
                  <Square className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Detener y transcribir
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  className="studio-btn studio-btn-primary h-9 flex-1"
                >
                  <Mic className="h-4 w-4" strokeWidth={1.75} />
                  Grabar clase
                </button>
              )}
            </div>

            <div className="mt-2.5 flex items-start justify-between gap-2">
              <p className="studio-detail-only text-[11px] leading-4 text-[color:var(--studio-ink-muted)]">
                La grabación se envía al servicio de transcripción al detenerla.
              </p>
              <button
                type="button"
                onClick={loadDemoTranscript}
                className="shrink-0 text-[11.5px] font-medium text-[color:var(--studio-accent)] underline underline-offset-2"
              >
                Usar ejemplo
              </button>
            </div>
          </div>
        </section>

        {audioText && (
          <section className="studio-surface overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[color:var(--studio-edge)] px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-medium text-[color:var(--studio-ink-muted)]">
                  Transcripción
                </p>
                <input
                  value={audioTitle}
                  onChange={(event) => setAudioTitle(event.target.value)}
                  className="mt-0.5 w-full min-w-0 border-0 bg-transparent p-0 text-[16px] font-semibold text-[color:var(--studio-ink)] outline-none"
                  aria-label="Título de la transcripción"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11.5px] tabular-nums text-[color:var(--studio-ink-muted)]">
                  {clock(audioDuration)} · {audioSegments.length} fragmentos
                </span>
                <button
                  type="button"
                  onClick={() => void copyText()}
                  className="studio-btn h-8 px-2.5 text-[12px]"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={1.75} />
                  ) : (
                    <Copy className="h-3.5 w-3.5" strokeWidth={1.6} />
                  )}
                  {copied ? "Copiado" : "Copiar"}
                </button>
              </div>
            </div>

            <article className="max-h-[420px] overflow-y-auto px-4 py-5 sm:px-6">
              <div className="mx-auto max-w-3xl space-y-4">
                {audioSegments.map((segment, index) => (
                  <div
                    key={`${segment.at}-${index}`}
                    className="grid grid-cols-[48px_minmax(0,1fr)] gap-3"
                  >
                    <span className="pt-0.5 text-right text-[11.5px] font-medium tabular-nums text-[color:var(--studio-ink-muted)]">
                      {segment.at}
                    </span>
                    <p className="text-[14px] leading-6 text-[color:var(--studio-ink-secondary)]">
                      {segment.text}
                    </p>
                  </div>
                ))}
              </div>
            </article>

            <div className="border-t border-[color:var(--studio-edge)] px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void saveNotebook()}
                  disabled={savingNotebook || notebookSaved}
                  className="studio-btn studio-btn-primary h-9 px-3.5"
                >
                  {savingNotebook ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <NotebookPen className="h-4 w-4" strokeWidth={1.6} />
                  )}
                  {notebookSaved ? "Guardado en Cuadernos" : "Guardar como cuaderno"}
                </button>
                <button
                  type="button"
                  onClick={() => void summarizeTranscript()}
                  disabled={summarizing}
                  className="studio-btn h-9 px-3.5"
                >
                  {summarizing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" strokeWidth={1.6} />
                  )}
                  {summarizing ? "Resumiendo…" : "Resumir con IA"}
                </button>
              </div>

              {notebookSaved && (
                <p className="mt-2 flex items-center gap-1.5 text-[12px] text-emerald-700 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" /> Guardado en Cuadernos. Ya puedes generar tarjetas o un resumen.
                </p>
              )}

              {summaryOutput && (
                <div className="mt-3 rounded-lg border border-[color:var(--studio-edge)] bg-[color:var(--studio-canvas)] p-3">
                  <p className="text-[12.5px] font-medium text-[color:var(--studio-ink)]">
                    {summaryOutput.title}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {summaryOutput.output_document_id && (
                      <button
                        type="button"
                        onClick={() => downloadPdf(summaryOutput)}
                        className="studio-btn h-7 px-2.5 text-[11.5px]"
                      >
                        <Download className="h-3 w-3" strokeWidth={1.6} /> PDF
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => downloadWord(summaryOutput)}
                      className="studio-btn h-7 px-2.5 text-[11.5px]"
                    >
                      <FileText className="h-3 w-3" strokeWidth={1.6} /> Word
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
