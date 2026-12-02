"use client";

import type { CSSProperties } from "react";
import { LayoutDashboard, Palette, PanelLeft, RotateCcw } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  DASHBOARD_APPEARANCE_DEFAULTS,
  SIDEBAR_APPEARANCE_DEFAULTS,
  type DashboardMaxWidth,
} from "@/lib/interface-preferences";
import { SettingRow, SettingsCard } from "./settings-ui";

import { DensityPicker } from "./density-picker";

const DASHBOARD_MAX_WIDTH_OPTIONS: { value: DashboardMaxWidth; label: string }[] = [
  { value: "full", label: "Completa" },
  { value: "1800", label: "1800 px" },
  { value: "1400", label: "1400 px" },
];

export function AppearancePreferences() {
  const {
    density,
    gradients,
    accentColor,
    typography,
    textScale,
    dashboardMargin,
    dashboardColumnRatio,
    dashboardMaxWidth,
    sidebarScale,
    sidebarTextScale,
    setVisualPreferences,
  } = usePreferences();

  const rightColumnRatio = 100 - dashboardColumnRatio;
  const previewMaxWidth =
    dashboardMaxWidth === "1400" ? "70%" : dashboardMaxWidth === "1800" ? "85%" : "100%";
  const previewMarginPx = Math.max(2, Math.round(dashboardMargin / 4));
  const maxWidthLabel =
    DASHBOARD_MAX_WIDTH_OPTIONS.find((option) => option.value === dashboardMaxWidth)?.label ?? "Completa";

  return (
    <>
      <SettingsCard icon={Palette} title="Personalización" className="settings-group-flush">
        <SettingRow id="setting-density" title="Densidad de interfaz"
          description="Esencial reduce las descripciones secundarias de Ajustes.">
          <DensityPicker value={density} onChange={(value) => setVisualPreferences({ density: value })} />
        </SettingRow>
        <SettingRow id="setting-accent" title="Color de acento">
          <div className="flex items-center gap-2">
            <input aria-label="Color de acento" type="color" value={accentColor || "#0066ff"}
              onChange={(event) => setVisualPreferences({ accentColor: event.target.value })} />
            {accentColor && <Button type="button" variant="ghost" size="sm"
              onClick={() => setVisualPreferences({ accentColor: "" })}>Restablecer color</Button>}
          </div>
        </SettingRow>
        <SettingRow id="setting-typography" title="Tipografía" titleId="setting-typography-label">
          <select className="settings-select" aria-labelledby="setting-typography-label" value={typography}
            onChange={(event) => {
              const value = event.target.value;
              if (value === "default" || value === "system" || value === "serif") setVisualPreferences({ typography: value });
            }}>
            <option value="default">Predeterminada</option>
            <option value="system">Sistema</option>
            <option value="serif">Georgia</option>
          </select>
        </SettingRow>
        <SettingRow id="setting-text-scale" title="Tamaño del texto">
          <label className="settings-range">
            <span className="sr-only">Tamaño del texto</span>
            <input type="range" min="90" max="125" step="5" value={textScale}
              aria-valuetext={`${textScale} %`} onChange={(event) => setVisualPreferences({ textScale: event.target.valueAsNumber })} />
            <span aria-hidden>{textScale} %</span>
          </label>
        </SettingRow>
        <SettingRow id="setting-gradients" title="Degradados" titleId="setting-gradients-label"
          description="Añade color al fondo de la interfaz sin cambiar el estilo ni tu fondo de pantalla.">
          <Switch checked={gradients} aria-labelledby="setting-gradients-label"
            onCheckedChange={(value) => setVisualPreferences({ gradients: value })} />
        </SettingRow>
      </SettingsCard>

      <SettingsCard
        id="setting-dashboard"
        icon={LayoutDashboard}
        title="Dashboard"
        description="Ajusta el margen lateral, la proporción entre columnas y la anchura máxima del inicio."
        className="settings-group-flush"
      >
        <SettingRow
          id="setting-dashboard-margin"
          title="Margen lateral"
          description="Espacio horizontal alrededor de las columnas en pantallas amplias."
        >
          <label className="settings-range">
            <span className="sr-only">Margen lateral del Dashboard</span>
            <input
              type="range"
              min="8"
              max="64"
              step="4"
              value={dashboardMargin}
              aria-valuetext={`${dashboardMargin} px`}
              onChange={(event) => setVisualPreferences({ dashboardMargin: event.target.valueAsNumber })}
            />
            <span aria-hidden>{dashboardMargin} px</span>
          </label>
        </SettingRow>

        <SettingRow
          id="setting-dashboard-ratio"
          title="Proporción entre columnas"
          description="Reparto entre la columna principal y la columna lateral en escritorio."
        >
          <label className="settings-range">
            <span className="sr-only">Proporción entre columnas del Dashboard</span>
            <input
              type="range"
              min="50"
              max="70"
              step="5"
              value={dashboardColumnRatio}
              aria-valuetext={`${dashboardColumnRatio} / ${rightColumnRatio}`}
              onChange={(event) => setVisualPreferences({ dashboardColumnRatio: event.target.valueAsNumber })}
            />
            <span aria-hidden>{dashboardColumnRatio}/{rightColumnRatio}</span>
          </label>
        </SettingRow>

        <SettingRow
          id="setting-dashboard-max-width"
          title="Anchura máxima"
          description="Limita el ancho total del Dashboard en monitores grandes o aprovéchalo por completo."
        >
          <div
            role="group"
            aria-label="Anchura máxima del Dashboard"
            className="settings-segments"
          >
            {DASHBOARD_MAX_WIDTH_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                className="whitespace-nowrap"
                aria-pressed={dashboardMaxWidth === option.value}
                onClick={() => setVisualPreferences({ dashboardMaxWidth: option.value })}
              >
                {option.label}
              </button>
            ))}
          </div>
        </SettingRow>

        <div className="setting-row settings-dashboard-preview-row">
          <div className="settings-row-label">
            <p className="settings-row-title">Vista previa</p>
            <p className="settings-row-description">
              Margen {dashboardMargin} px · {dashboardColumnRatio}/{rightColumnRatio} · {maxWidthLabel}
            </p>
          </div>
          <div
            className="settings-dashboard-preview-stage"
            data-dashboard-preview
            data-preview-margin={dashboardMargin}
            data-preview-ratio={`${dashboardColumnRatio}/${rightColumnRatio}`}
            data-preview-max-width={dashboardMaxWidth}
            aria-hidden="true"
          >
            <div
              className="settings-dashboard-preview-frame"
              style={
                {
                  "--dashboard-preview-max-width": previewMaxWidth,
                  "--dashboard-preview-margin": `${previewMarginPx}px`,
                } as CSSProperties
              }
            >
              <div
                className="settings-dashboard-preview-grid"
                style={{
                  gridTemplateColumns: `${dashboardColumnRatio}fr ${rightColumnRatio}fr`,
                }}
              >
                <div className="settings-dashboard-preview-col">
                  <span className="settings-dashboard-preview-hero" />
                  <span className="settings-dashboard-preview-card" />
                </div>
                <div className="settings-dashboard-preview-col">
                  <span className="settings-dashboard-preview-side-top" />
                  <span className="settings-dashboard-preview-side-bottom" />
                </div>
              </div>
            </div>
          </div>
        </div>

        <SettingRow
          title="Restablecer Dashboard"
          description="Devuelve el margen, la proporción y la anchura máxima a los valores predeterminados sin cambiar otros ajustes."
        >
          <Button
            id="setting-dashboard-reset"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setVisualPreferences(DASHBOARD_APPEARANCE_DEFAULTS)}
          >
            <RotateCcw className="size-3.5" />
            Restablecer
          </Button>
        </SettingRow>
      </SettingsCard>

      <SettingsCard
        id="setting-sidebar"
        icon={PanelLeft}
        title="Barra lateral"
        description="Ajusta el tamaño de la barra lateral y el texto de navegación de forma independiente."
        className="settings-group-flush"
      >
        <SettingRow
          id="setting-sidebar-scale"
          title="Tamaño de barra lateral"
          description="Modifica anchura, iconos, altura de filas y espaciado sin cambiar la escala del texto."
        >
          <label className="settings-range">
            <span className="sr-only">Tamaño de barra lateral</span>
            <input
              type="range"
              min="80"
              max="140"
              step="5"
              value={sidebarScale}
              aria-valuetext={`${sidebarScale} %`}
              onChange={(event) => setVisualPreferences({ sidebarScale: event.target.valueAsNumber })}
            />
            <span aria-hidden>{sidebarScale} %</span>
          </label>
        </SettingRow>

        <SettingRow
          id="setting-sidebar-text-scale"
          title="Tamaño del texto de navegación"
          description="Ajusta la tipografía de los enlaces y etiquetas sin alterar la anchura de la barra."
        >
          <label className="settings-range">
            <span className="sr-only">Tamaño del texto de navegación</span>
            <input
              type="range"
              min="80"
              max="150"
              step="5"
              value={sidebarTextScale}
              aria-valuetext={`${sidebarTextScale} %`}
              onChange={(event) => setVisualPreferences({ sidebarTextScale: event.target.valueAsNumber })}
            />
            <span aria-hidden>{sidebarTextScale} %</span>
          </label>
        </SettingRow>

        <SettingRow
          title="Restablecer barra lateral"
          description="Devuelve el tamaño de la barra y del texto de navegación al 100 %."
        >
          <Button
            id="setting-sidebar-reset"
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setVisualPreferences(SIDEBAR_APPEARANCE_DEFAULTS)}
          >
            <RotateCcw className="size-3.5" />
            Restablecer
          </Button>
        </SettingRow>
      </SettingsCard>
    </>
  );
}
