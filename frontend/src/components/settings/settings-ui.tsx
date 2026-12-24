"use client";

import {
  AppWindow,
  BellRing,
  ChevronDown,
  Gauge,
  Palette,
  PlugZap,
  SlidersHorizontal,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { motion } from "framer-motion";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export type SettingsTabId =
  | "general"
  | "notifications"
  | "performance"
  | "integrations"
  | "desktop"
  | "account";

export interface SettingsTabDefinition {
  id: SettingsTabId;
  label: string;
  icon: LucideIcon;
}

export const SETTINGS_TABS: SettingsTabDefinition[] = [
  {
    id: "general",
    label: "General",
    icon: Palette,
  },
  {
    id: "notifications",
    label: "Notificaciones",
    icon: BellRing,
  },
  {
    id: "performance",
    label: "Rendimiento",
    icon: Gauge,
  },
  {
    id: "integrations",
    label: "Integraciones",
    icon: PlugZap,
  },
  {
    id: "desktop",
    label: "Aplicación",
    icon: AppWindow,
  },
  {
    id: "account",
    label: "Cuenta",
    icon: UserRound,
  },
];

interface SettingsTabsProps {
  active: SettingsTabId;
  animate: boolean;
  motionDuration: number;
  onChange: (tab: SettingsTabId) => void;
}

export function SettingsTabs({ active, animate, motionDuration, onChange }: SettingsTabsProps) {
  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    let nextIndex = index;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (index + 1) % SETTINGS_TABS.length;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (index - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = SETTINGS_TABS.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    const nextTab = SETTINGS_TABS[nextIndex];
    onChange(nextTab.id);
    window.requestAnimationFrame(() => {
      document.getElementById(`settings-tab-${nextTab.id}`)?.focus();
    });
  }

  return (
    <nav aria-label="Secciones de ajustes">
      <div role="tablist" aria-orientation="vertical" className="settings-tabs">
        {SETTINGS_TABS.map((tab, index) => {
          const Icon = tab.icon;
          const selected = active === tab.id;
          return (
            <button
              key={tab.id}
              id={`settings-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`settings-panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(tab.id)}
              onKeyDown={(event) => handleKeyDown(event, index)}
              className="settings-tab"
            >
              {selected && (animate ? (
                <motion.span aria-hidden className="settings-tab-selection" layoutId="settings-tab-selection"
                  transition={{ duration: motionDuration, ease: "easeOut" }} />
              ) : <span aria-hidden className="settings-tab-selection" />)}
              <Icon aria-hidden className="size-[18px] shrink-0" strokeWidth={1.8} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

interface SettingsCardProps {
  icon: LucideIcon;
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  id?: string;
  collapsible?: boolean;
  nested?: boolean;
  onToggle?: (open: boolean) => void;
  className?: string;
}

export function SettingsCard({
  icon: Icon,
  title,
  description,
  action,
  children,
  id,
  collapsible = false,
  nested = false,
  onToggle,
  className,
}: SettingsCardProps) {
  if (collapsible) {
    return (
      <details className={cn("settings-disclosure", !nested && "app-glass-soft", className)}
        onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}>
        <summary id={id} className="setting-row">
          <Icon aria-hidden className="settings-row-icon" />
          <span className="settings-row-label">
            <span className="settings-row-title">{title}</span>
            {description && <span className="settings-row-description">{description}</span>}
          </span>
          {action}
          <ChevronDown aria-hidden className="settings-chevron" />
        </summary>
        <div className="settings-disclosure-content settings-body">{children}</div>
      </details>
    );
  }

  return (
    <section id={id} tabIndex={id ? -1 : undefined} className={cn("settings-group app-glass-soft", className)}>
      <div className="settings-group-header">
        <Icon aria-hidden className="settings-row-icon" />
        <div className="min-w-0 flex-1">
          <h3>{title}</h3>
          {description && <p className="settings-row-description">{description}</p>}
        </div>
        {action}
      </div>
      <div className="settings-body">{children}</div>
    </section>
  );
}

export function SettingsAdvanced({
  children,
  icon: Icon = SlidersHorizontal,
  description,
}: {
  children: ReactNode;
  icon?: LucideIcon;
  description?: string;
}) {
  return (
    <details className="settings-advanced settings-disclosure app-glass-soft">
      <summary className="setting-row">
        <Icon aria-hidden className="settings-row-icon" />
        <span className="settings-row-label">
          <span className="settings-row-title">Opciones avanzadas</span>
          {description && <span className="settings-row-description">{description}</span>}
        </span>
        <ChevronDown aria-hidden className="settings-chevron" />
      </summary>
      <div className="settings-disclosure-content settings-advanced-body">{children}</div>
    </details>
  );
}

interface SettingRowProps {
  id?: string;
  title: string;
  titleId?: string;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function SettingRow({ id, title, titleId, description, children, className }: SettingRowProps) {
  return (
    <div id={id} tabIndex={id ? -1 : undefined} className={cn("setting-row", className)}>
      <div className="settings-row-label">
        <p id={titleId} className="settings-row-title">{title}</p>
        {description && <div className="settings-row-description">{description}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  );
}

export type CompactIntegrationStatus = "connected" | "disconnected" | "manual";

const STATUS_META: Record<
  CompactIntegrationStatus,
  { label: string; dot: string; text: string }
> = {
  connected: {
    label: "Conectado",
    dot: "bg-emerald-500",
    text: "text-emerald-700 dark:text-emerald-400",
  },
  disconnected: {
    label: "Desconectado",
    dot: "bg-slate-400",
    text: "text-slate-500 dark:text-white/40",
  },
  manual: {
    label: "Acceso directo",
    dot: "bg-primary",
    text: "text-primary",
  },
};

interface CompactIntegrationCardProps {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  status: CompactIntegrationStatus;
  statusLabel?: string;
  expanded: boolean;
  onToggle: () => void;
  children?: ReactNode;
}

export function CompactIntegrationCard({
  id,
  name,
  description,
  icon: Icon,
  status,
  statusLabel,
  expanded,
  onToggle,
  children,
}: CompactIntegrationCardProps) {
  const meta = STATUS_META[status];
  const panelId = `integration-panel-${id}`;

  return (
    <div className="settings-disclosure">
      <button id={`setting-${id}`} type="button" onClick={onToggle} aria-expanded={expanded}
        aria-controls={panelId} aria-label={`Configurar ${name}`} className="setting-row">
        <Icon aria-hidden className="settings-row-icon" />
        <span className="settings-row-label">
          <span className="settings-row-title">{name}</span>
          <span className="settings-row-description">{description}</span>
        </span>
        <span className={cn("settings-status", meta.text)}>
          <span aria-hidden className={cn("size-1.5 rounded-full", meta.dot)} />
          {statusLabel ?? meta.label}
        </span>
        <ChevronDown aria-hidden className="settings-chevron" />
      </button>
      <div id={panelId} hidden={!expanded} className="settings-disclosure-content settings-body">
        {expanded && children}
      </div>
    </div>
  );
}
