"use client";

import { Palette } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SettingRow, SettingsCard } from "./settings-ui";

import { DensityPicker } from "./density-picker";

export function AppearancePreferences() {
  const { accentColor, textScale, setVisualPreferences } = usePreferences();

  return (
    <>
      <SettingRow id="setting-accent" title="Color de los botones" titleId="setting-accent-label">
        <div className="flex items-center gap-2">
          <input aria-labelledby="setting-accent-label" type="color" value={accentColor || "#0066ff"}
            onChange={(event) => setVisualPreferences({ accentColor: event.target.value })} />
          {accentColor && <Button type="button" variant="ghost" size="sm"
            onClick={() => setVisualPreferences({ accentColor: "" })}>Restablecer color</Button>}
        </div>
      </SettingRow>
      <SettingRow id="setting-text-scale" title="Tamaño del texto">
        <label className="settings-range">
          <span className="sr-only">Tamaño del texto</span>
          <input type="range" min="90" max="125" step="5" value={textScale}
            aria-valuetext={`${textScale} %`} onChange={(event) => setVisualPreferences({ textScale: event.target.valueAsNumber })} />
          <span aria-hidden>{textScale} %</span>
        </label>
      </SettingRow>
    </>
  );
}

export function AdvancedAppearancePreferences() {
  const { density, gradients, typography, setVisualPreferences } = usePreferences();

  return (
    <SettingsCard icon={Palette} title="Texto y fondo" className="settings-group-flush">
      <SettingRow id="setting-density" title="Detalle de los ajustes"
        description="Esencial oculta las descripciones secundarias.">
        <DensityPicker value={density} onChange={(value) => setVisualPreferences({ density: value })} />
      </SettingRow>
      <SettingRow id="setting-typography" title="Tipografía" titleId="setting-typography-label">
        <select className="settings-select" aria-labelledby="setting-typography-label" value={typography}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "default" || value === "system" || value === "serif" || value === "freesans") {
              setVisualPreferences({ typography: value });
            }
          }}>
          <option value="default">Predeterminada</option>
          <option value="system">Sistema</option>
          <option value="serif">Georgia</option>
          <option value="freesans">FreeSans</option>
        </select>
      </SettingRow>
      <SettingRow id="setting-gradients" title="Degradados de fondo" titleId="setting-gradients-label">
        <Switch checked={gradients} aria-labelledby="setting-gradients-label"
          onCheckedChange={(value) => setVisualPreferences({ gradients: value })} />
      </SettingRow>
    </SettingsCard>
  );
}
