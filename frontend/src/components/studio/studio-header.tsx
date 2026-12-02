"use client";

import type * as React from "react";
import type { RefObject } from "react";
import {
  ArrowLeft,
  ChevronDown,
  Cpu,
  Download,
  Loader2,
  PanelLeft,
  PanelRight,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { NotificationBell } from "@/components/notification-center";
import {
  catalogNotice,
  catalogSelection,
  manualHydrogenOption,
  modelCapabilityLabel,
  useModelCatalog,
} from "@/lib/ai-models";
import type { StudioMode } from "@/lib/studio";
import type { AssistantMessage, AssistantStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

type Props = {
  status: AssistantStatus | null;
  userId: string | undefined;
  changingModel: boolean;
  changeModel: (model: string) => Promise<void>;
  embedded: boolean;
  aiState: "idle" | "thinking" | "responding";
  mode: StudioMode;
  onChangeMode: (mode: StudioMode) => void;
  historyOpen: boolean;
  onToggleHistory: () => void;
  sourcesOpen: boolean;
  onToggleSources: () => void;
  sourcesCount: number;
  importInputRef: RefObject<HTMLInputElement>;
  importChat: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  importing: boolean;
  exportChat: () => Promise<void>;
  messages: AssistantMessage[];
  exporting: boolean;
  onRequestClearChat: () => void;
  clearing: boolean;
  clearDisabled: boolean;
  hasConversation: boolean;
  onClose: (() => void) | undefined;
};

export function StudioHeader({
  status,
  userId,
  changingModel,
  changeModel,
  embedded,
  aiState,
  mode,
  onChangeMode,
  historyOpen,
  onToggleHistory,
  sourcesOpen,
  onToggleSources,
  sourcesCount,
  importInputRef,
  importChat,
  importing,
  exportChat,
  messages,
  exporting,
  onRequestClearChat,
  clearing,
  clearDisabled,
  hasConversation,
  onClose,
}: Props) {
  const provider = status?.provider ?? "local";
  const canListModels = Boolean(
    provider !== "local" && status?.has_api_key && (provider !== "custom" || status.base_url),
  );
  const catalog = useModelCatalog(provider, userId, canListModels);
  const modelSelection = catalogSelection(catalog.catalog, provider, status?.model ?? "");
  const manualHydrogen = manualHydrogenOption(provider, status?.model ?? "", catalog.error);
  const modelsNotice = catalogNotice(catalog.catalog, catalog.error, modelSelection.missing);
  const visibleNotice = status && provider !== "local" && !canListModels
    ? "Guarda la clave y la configuración del proveedor en Ajustes para consultar el catálogo."
    : modelSelection.missing ? "Modelo fuera del catálogo" : modelsNotice;
  const statusLabel =
    aiState === "thinking"
      ? "Pensando…"
      : aiState === "responding"
        ? "Respondiendo"
        : catalog.loading
          ? "Consultando catálogo…"
          : status ? (status.configured ? "Configurado" : "Sin configurar") : "Cargando…";

  return (
    <header className={cn("studio-header", visibleNotice && "flex-wrap")}>
      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={importChat}
      />

      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          data-studio-history-toggle
          onClick={onToggleHistory}
          aria-expanded={historyOpen}
          aria-label={historyOpen ? "Ocultar historial" : "Mostrar historial"}
          title={historyOpen ? "Ocultar historial" : "Mostrar historial"}
          className={cn(
            "studio-icon-btn",
            historyOpen && "studio-icon-btn-active",
          )}
        >
          <PanelLeft className="h-[18px] w-[18px]" strokeWidth={1.6} />
        </button>

        {mode !== "chat" && (
          <button
            type="button"
            onClick={() => onChangeMode("chat")}
            className="studio-btn h-8 px-2.5 text-[12px]"
            aria-label="Volver al chat tutor"
          >
            <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span className="hidden sm:inline">Tutor</span>
          </button>
        )}

        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="whitespace-nowrap text-[15px] font-semibold tracking-[-0.015em] text-[color:var(--studio-ink)]">
              IA Studio
            </h1>
            {mode !== "chat" && (
              <span className="hidden text-[12px] text-[color:var(--studio-ink-muted)] sm:inline">
                · {mode === "audio" ? "Audio" : "Documentos"}
              </span>
            )}
          </div>
          <p className="flex items-center gap-1.5 text-[11px] leading-tight text-[color:var(--studio-ink-muted)]">
            <span
              aria-hidden="true"
              className={cn(
                "studio-status-dot",
                aiState === "thinking" && "studio-status-dot-thinking",
                status && !status.configured && aiState === "idle" && "studio-status-dot-local",
              )}
            />
            <span className="truncate">{statusLabel}</span>
          </p>
        </div>
      </div>

      <div className="flex min-w-0 shrink-0 items-center gap-1.5">
        {status && provider !== "local" && (
          <label title={modelCapabilityLabel(modelSelection.selected) ?? undefined}
            className="studio-model-select !max-w-[108px] sm:!max-w-[196px]">
            {changingModel ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[color:var(--studio-accent)]" />
            ) : (
              <Cpu className="h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
            )}
            <select
              value={status.model}
              onFocus={() => void catalog.check()}
              onChange={(event) => void changeModel(event.target.value)}
              disabled={changingModel}
              aria-label={provider === "gemini" ? "Modelo de Gemini" : "Modelo de IA"}
            >
              {!modelSelection.selected && (
                <option value={status.model} className="bg-white text-slate-900 dark:bg-[#141821] dark:text-slate-100">
                  {status.model || "Elegir modelo"}
                </option>
              )}
              {modelSelection.groups.map(({ label, options }) => {
                const entries = options.map((option) => (
                  <option key={option.id} value={option.id} className="bg-white text-slate-900 dark:bg-[#141821] dark:text-slate-100">{option.name}</option>
                ));
                return label ? <optgroup key={label} label={label}>{entries}</optgroup> : entries;
              })}
              {manualHydrogen && (
                <option value={manualHydrogen.id} className="bg-white text-slate-900 dark:bg-[#141821] dark:text-slate-100">
                  {manualHydrogen.label}
                </option>
              )}
            </select>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" strokeWidth={1.75} aria-hidden="true" />
          </label>
        )}

        {canListModels && (
          <button
            type="button"
            disabled={catalog.loading || changingModel}
            onClick={() => void catalog.refresh()}
            className="studio-icon-btn"
            aria-label="Actualizar catálogo de modelos"
            title="Actualizar catálogo de modelos"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}

        {status?.provider === "gemini" && status.default_model && status.model !== status.default_model && (
          <button
            type="button"
            disabled={changingModel}
            onClick={() => void changeModel("")}
            className="studio-btn h-8 px-2.5 text-[11.5px]"
            aria-label="Modelo por defecto"
            title="Modelo por defecto"
          >
            <RotateCcw className="h-3.5 w-3.5 sm:hidden" strokeWidth={1.75} aria-hidden="true" />
            <span className="hidden sm:inline">Modelo por defecto</span>
          </button>
        )}

        {mode === "chat" && !historyOpen && !embedded && (
          <div className="hidden items-center gap-0.5 md:flex">
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              disabled={importing}
              title="Importar una conversación exportada"
              aria-label="Importar conversación"
              className="studio-icon-btn"
            >
              {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" strokeWidth={1.6} />}
            </button>
            <button
              type="button"
              onClick={() => void exportChat()}
              disabled={messages.length === 0 || exporting}
              title="Descargar la conversación"
              aria-label="Exportar conversación"
              className="studio-icon-btn"
            >
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" strokeWidth={1.6} />}
            </button>
            <button
              type="button"
              onClick={onRequestClearChat}
              disabled={clearing || !hasConversation || clearDisabled}
              title={
                clearDisabled
                  ? "Hay una operación o confirmación de IA pendiente"
                  : "Limpiar conversación"
              }
              aria-label="Limpiar conversación"
              className="studio-icon-btn"
            >
              {clearing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" strokeWidth={1.6} />}
            </button>
          </div>
        )}

        {mode === "chat" && (
          <button
            type="button"
            data-studio-sources-toggle
            onClick={onToggleSources}
            aria-expanded={sourcesOpen}
            aria-label={sourcesOpen ? "Ocultar fuentes" : "Mostrar fuentes"}
            title={sourcesOpen ? "Ocultar fuentes" : "Mostrar fuentes"}
            className={cn(
              "studio-btn h-8 px-2 text-[12px]",
              sourcesOpen && "studio-list-item-active text-[color:var(--studio-accent)]",
            )}
          >
            <PanelRight className="h-4 w-4 shrink-0" strokeWidth={1.6} />
            <span className="hidden sm:inline">Fuentes</span>
            {sourcesCount > 0 && (
              <span className="text-[11px] tabular-nums text-[color:var(--studio-ink-muted)]">
                {sourcesCount}
              </span>
            )}
          </button>
        )}

        <NotificationBell className={cn(embedded ? "hidden" : "hidden lg:inline-flex")} />

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar IA Studio"
            title="Cerrar"
            className="studio-icon-btn"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        )}
      </div>
      {visibleNotice && (
        <p role="status" title={modelsNotice ?? undefined}
          className="basis-full break-words text-[11px] leading-tight text-[color:var(--studio-ink-secondary)]">
          {visibleNotice}
        </p>
      )}
    </header>
  );
}
