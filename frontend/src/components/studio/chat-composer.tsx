"use client";

import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Check,
  ChevronDown,
  FileText,
  Loader2,
  Mic,
  Paperclip,
  Send,
  X,
} from "lucide-react";

import {
  ACADEMIC_MODES,
  attachmentCaption,
  getAcademicMode,
  type AcademicModeId,
  type StudioMode,
} from "@/lib/studio";
import type { ChatAttachment } from "@/lib/types";
import { cn } from "@/lib/utils";

export function ChatComposer({
  value,
  onChange,
  onSend,
  sending,
  listening,
  onToggleMic,
  placeholder,
  disabled = false,
  contextLabel,
  onClearContext,
  attachments,
  onAttachFiles,
  onRemoveAttachment,
  attaching = false,
  sendBlocked = false,
  sendBlockedMessage = null,
  hint = "La IA puede cometer errores. Comprueba la información importante.",
  academicMode,
  onSelectAcademicMode,
  onOpenTool,
  textareaRef: externalTextareaRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  sending: boolean;
  listening: boolean;
  onToggleMic: () => void;
  placeholder: string;
  disabled?: boolean;
  contextLabel?: string | null;
  onClearContext?: () => void;
  attachments: ChatAttachment[];
  onAttachFiles: (files: FileList | File[] | null | undefined) => void;
  onRemoveAttachment: (index: number) => void;
  attaching?: boolean;
  sendBlocked?: boolean;
  sendBlockedMessage?: string | null;
  hint?: string;
  academicMode?: AcademicModeId;
  onSelectAcademicMode?: (mode: AcademicModeId) => void;
  onOpenTool?: (mode: StudioMode) => void;
  textareaRef?: React.RefObject<HTMLTextAreaElement>;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const internalTextareaRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = externalTextareaRef ?? internalTextareaRef;
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const modeButtonRef = useRef<HTMLButtonElement>(null);
  const [dragging, setDragging] = useState(false);
  const [modeMenuOpen, setModeMenuOpen] = useState(false);

  const blocked = disabled || sending || attaching;
  const canSend = !blocked && !sendBlocked && (value.trim().length > 0 || attachments.length > 0);
  const activeMode = academicMode ? getAcademicMode(academicMode) : null;
  const ActiveModeIcon = activeMode?.icon ?? null;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value, textareaRef]);

  useEffect(() => {
    if (!modeMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        modeMenuRef.current &&
        event.target instanceof Node &&
        !modeMenuRef.current.contains(event.target)
      ) {
        setModeMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setModeMenuOpen(false);
        modeButtonRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [modeMenuOpen]);

  return (
    <form
      className="min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) onSend();
      }}
      onDragEnter={(event) => {
        event.preventDefault();
        if (!blocked) setDragging(true);
      }}
      onDragOver={(event) => {
        event.preventDefault();
        if (!blocked) setDragging(true);
      }}
      onDragLeave={(event) => {
        const related = event.relatedTarget;
        if (related instanceof Node && event.currentTarget.contains(related)) return;
        setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!blocked) onAttachFiles(event.dataTransfer.files);
      }}
    >
      {contextLabel && (
        <div className="mb-2 flex items-center">
          <div className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-[color:var(--studio-edge-strong)] bg-[color:var(--studio-control)] px-2.5 py-1 text-[11.5px] text-[color:var(--studio-ink-secondary)]">
            <FileText className="h-3.5 w-3.5 shrink-0 text-[color:var(--studio-accent)]" strokeWidth={1.6} />
            <span className="max-w-[260px] truncate font-medium">{contextLabel}</span>
            {onClearContext && (
              <button
                type="button"
                onClick={onClearContext}
                className="studio-icon-btn h-5 w-5"
                aria-label="Quitar documento"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      <div className={cn("studio-composer-box", dragging && "studio-composer-box-drag")}>
        <input
          ref={fileInputRef}
          type="file"
          accept=".png,.jpg,.jpeg,.webp,.pdf,image/png,image/jpeg,image/webp,application/pdf"
          multiple
          className="hidden"
          onChange={(event) => {
            const files = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            onAttachFiles(files);
          }}
        />

        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2" data-studio-attachments>
            {attachments.map((attachment, index) => (
              <div
                key={`${attachment.name}-${attachment.page ?? "img"}-${index}`}
                className="flex items-center gap-2 rounded-lg border border-[color:var(--studio-edge)] bg-[color:var(--studio-canvas)] p-1.5 pr-2"
              >
                {attachment.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={attachment.preview}
                    alt=""
                    className="h-9 w-9 rounded-md object-cover"
                  />
                ) : (
                  <span className="flex h-9 w-9 items-center justify-center rounded-md bg-[color:var(--studio-surface-hover)]">
                    <FileText className="h-4 w-4 text-[color:var(--studio-ink-muted)]" strokeWidth={1.6} />
                  </span>
                )}
                <div className="min-w-0">
                  <p className="max-w-[140px] truncate text-[11.5px] font-medium text-[color:var(--studio-ink)]">
                    {attachment.name}
                  </p>
                  <p className="text-[10.5px] text-[color:var(--studio-ink-muted)]">
                    {attachment.page ? attachmentCaption(attachment) : "Imagen"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveAttachment(index)}
                  disabled={sending}
                  className="studio-icon-btn h-6 w-6"
                  aria-label={`Quitar ${attachmentCaption(attachment)}`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {dragging && (
          <p className="pb-1.5 text-[11.5px] font-medium text-[color:var(--studio-accent)]">
            Suelta las imágenes o el PDF aquí
          </p>
        )}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onPaste={(event) => {
            const pasted = Array.from(event.clipboardData.files ?? []);
            if (pasted.length > 0 && !blocked) {
              event.preventDefault();
              onAttachFiles(pasted);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              if (canSend) onSend();
              else if (sendBlocked) onSend();
            }
          }}
          rows={1}
          placeholder={placeholder}
          disabled={disabled}
          className="studio-textarea"
          aria-label="Mensaje para la IA"
        />

        <div className="mt-1 flex items-center justify-between gap-1.5 border-t border-[color:var(--studio-edge)] pt-2">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled || attaching || sending}
              className={cn(
                "studio-icon-btn",
                attaching && "studio-icon-btn-active",
              )}
              aria-label="Adjuntar imágenes o PDF"
              title="Adjuntar imágenes o PDF"
            >
              {attaching ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Paperclip className="h-4 w-4" strokeWidth={1.6} />
              )}
            </button>

            {activeMode && onSelectAcademicMode && (
              <div ref={modeMenuRef} className="relative min-w-0 flex-1 sm:flex-initial">
                <button
                  ref={modeButtonRef}
                  type="button"
                  data-studio-mode-trigger
                  onClick={() => setModeMenuOpen((open) => !open)}
                  aria-haspopup="menu"
                  aria-expanded={modeMenuOpen}
                  aria-label={`Modo académico: ${activeMode.label}`}
                  className={cn(
                    "studio-btn studio-mode-trigger h-8 text-[11.5px] sm:max-w-[184px] sm:text-[12px]",
                    activeMode.id !== "general" && "studio-list-item-active text-[color:var(--studio-accent)]",
                  )}
                >
                  {ActiveModeIcon && <ActiveModeIcon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />}
                  <span className="min-w-0 truncate">{activeMode.shortLabel}</span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-65" strokeWidth={1.6} />
                </button>

                {modeMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Seleccionar modo académico"
                    className="studio-popover"
                  >
                    {ACADEMIC_MODES.map((option) => {
                      const OptionIcon = option.icon;
                      const selected = option.id === activeMode.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => {
                            onSelectAcademicMode(option.id);
                            setModeMenuOpen(false);
                            textareaRef.current?.focus({ preventScroll: true });
                          }}
                          className={cn(
                            "studio-list-item text-[12.5px]",
                            selected && "studio-list-item-active font-medium",
                          )}
                        >
                          <OptionIcon className="h-4 w-4 shrink-0 text-[color:var(--studio-ink-muted)]" strokeWidth={1.6} />
                          <span className="min-w-0 flex-1 truncate">{option.label}</span>
                          {selected && <Check className="h-3.5 w-3.5 shrink-0 text-[color:var(--studio-accent)]" strokeWidth={2} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {onOpenTool && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenTool("audio")}
                  className="studio-icon-btn studio-tool-shortcut"
                  aria-label="Transcribir audio"
                  title="Transcribir audio"
                >
                  <AudioLines className="h-4 w-4" strokeWidth={1.6} />
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTool("document")}
                  className="studio-icon-btn studio-tool-shortcut"
                  aria-label="Analizar documento"
                  title="Analizar documento"
                >
                  <FileText className="h-4 w-4" strokeWidth={1.6} />
                </button>
              </>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onToggleMic}
              disabled={disabled}
              className={cn(
                "studio-icon-btn",
                listening && "bg-[color:var(--studio-danger-bg)] text-[color:var(--studio-danger)]",
              )}
              aria-label={listening ? "Detener dictado" : "Dictar mensaje"}
              title={listening ? "Detener dictado" : "Dictar mensaje"}
            >
              <Mic className="h-4 w-4" strokeWidth={1.6} />
            </button>
            <button
              type="submit"
              disabled={!canSend}
              className="studio-send-btn"
              aria-label="Enviar mensaje"
            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
        </div>
      </div>

      {sendBlocked && sendBlockedMessage ? (
        <p
          role="status"
          className="mt-1.5 text-center text-[11.5px] font-medium text-[color:var(--studio-warn-ink,#92400e)]"
        >
          {sendBlockedMessage}
        </p>
      ) : hint ? (
        <p className="studio-detail-only studio-composer-hint mt-1.5 text-center text-[11px] text-[color:var(--studio-ink-muted)]">
          {hint}
        </p>
      ) : null}
    </form>
  );
}
