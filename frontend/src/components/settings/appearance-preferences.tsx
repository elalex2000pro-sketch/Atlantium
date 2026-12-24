"use client";

import { Check, Plus, RotateCcw, Type } from "lucide-react";

import { usePreferences } from "@/components/preferences-provider";
import { Button } from "@/components/ui/button";
import { SelectMenu } from "@/components/ui/select-menu";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { SettingRow, SettingsCard } from "./settings-ui";

import { DensityPicker } from "./density-picker";

const ACCENT_SWATCHES = [
  { label: "Azul", value: "", hex: "#0066FF" },
  { label: "Índigo", value: "#5856d6", hex: "#5856D6" },
  { label: "Esmeralda", value: "#10b981", hex: "#10B981" },
  { label: "Ámbar", value: "#d97706", hex: "#D97706" },
  { label: "Rosa", value: "#e11d48", hex: "#E11D48" },
  { label: "Grafito", value: "#52525b", hex: "#52525B" },
] as const;

const TYPOGRAPHY_OPTIONS = [
  { value: "default", label: "Predeterminada" },
  { value: "system", label: "Sistema" },
  { value: "serif", label: "Georgia" },
  { value: "freesans", label: "FreeSans" },
] as const;

export function AppearancePreferences() {
  const { accentColor, textScale, setVisualPreferences } = usePreferences();
  const normalizedAccent = accentColor.trim().toLowerCase();
  const activeHex = (normalizedAccent || "#0066ff").toUpperCase();
  const matchesPreset = ACCENT_SWATCHES.some(
    (swatch) => swatch.value === normalizedAccent,
  );

  return (
    <>
      <SettingRow id="setting-accent" title="Color de acento" titleId="setting-accent-label">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-labelledby="setting-accent-label">
            {ACCENT_SWATCHES.map((swatch) => {
              const selected = normalizedAccent === swatch.value;
              return (
                <button
                  key={swatch.label}
                  type="button"
                  onClick={() => setVisualPreferences({ accentColor: swatch.value })}
                  aria-label={swatch.label}
                  aria-pressed={selected}
                  title={`${swatch.label} (${swatch.hex})`}
                  style={{ backgroundColor: swatch.hex }}
                  className={cn(
                    "relative flex h-6 w-6 items-center justify-center rounded-full border border-black/15 transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background dark:border-white/20",
                    selected && "ring-2 ring-foreground/70 ring-offset-2 ring-offset-background",
                  )}
                >
                  {selected && <Check className="h-3.5 w-3.5 text-white drop-shadow-sm" strokeWidth={2.5} aria-hidden />}
                </button>
              );
            })}
            <label
              title="Color personalizado"
              className={cn(
                "relative flex h-6 w-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-dashed border-muted-foreground/60 bg-black/[0.04] text-muted-foreground transition-colors hover:border-foreground hover:text-foreground dark:bg-white/[0.08]",
                !matchesPreset && normalizedAccent && "border-solid ring-2 ring-foreground/70 ring-offset-2 ring-offset-background",
              )}
              style={!matchesPreset && normalizedAccent ? { backgroundColor: normalizedAccent } : undefined}
            >
              <input
                type="color"
                aria-label="Elegir color personalizado"
                value={accentColor || "#0066ff"}
                onChange={(event) => setVisualPreferences({ accentColor: event.target.value })}
                className="sr-only"
              />
              {!matchesPreset && normalizedAccent ? (
                <Check className="h-3.5 w-3.5 text-white drop-shadow-sm" strokeWidth={2.5} aria-hidden />
              ) : (
                <Plus className="h-3 w-3" aria-hidden />
              )}
            </label>
          </div>
          <span className="rounded-[6px] border border-[var(--ws-border)] bg-black/[0.03] px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground dark:bg-white/[0.06]">
            {activeHex}
          </span>
          {accentColor && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => setVisualPreferences({ accentColor: "" })}
            >
              <RotateCcw className="h-3 w-3" aria-hidden />
              Restablecer
            </Button>
          )}
        </div>
      </SettingRow>
      <SettingRow id="setting-text-scale" title="Tamaño del texto">
        <div className="flex w-full max-w-[15rem] flex-col gap-1">
          <div className="flex items-center gap-2">
            <label className="settings-range flex-1">
              <span className="sr-only">Tamaño del texto</span>
              <input
                type="range"
                min="90"
                max="125"
                step="5"
                value={textScale}
                aria-valuetext={`${textScale} %`}
                onChange={(event) => setVisualPreferences({ textScale: event.target.valueAsNumber })}
              />
            </label>
            <span className="w-11 text-right text-xs font-medium tabular-nums text-foreground">
              {textScale} %
            </span>
            {textScale !== 100 && (
              <button
                type="button"
                onClick={() => setVisualPreferences({ textScale: 100 })}
                title="Restablecer a 100 %"
                aria-label="Restablecer tamaño del texto a 100 %"
                className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.08]"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
          </div>
          <div className="flex justify-between pr-12 text-[10px] tabular-nums text-muted-foreground" aria-hidden="true">
            <span>90 %</span>
            <span>100 %</span>
            <span>110 %</span>
            <span>125 %</span>
          </div>
        </div>
      </SettingRow>
    </>
  );
}

export function AdvancedAppearancePreferences() {
  const { density, gradients, typography, crystalIntensity, setVisualPreferences } = usePreferences();

  return (
    <SettingsCard icon={Type} title="Texto y fondo" className="settings-group-flush">
      <SettingRow
        id="setting-density"
        title="Detalle de los ajustes"
        description="Compacta oculta las descripciones secundarias."
      >
        <DensityPicker value={density} onChange={(value) => setVisualPreferences({ density: value })} />
      </SettingRow>
      <SettingRow id="setting-typography" title="Tipografía" titleId="setting-typography-label">
        <SelectMenu
          value={typography}
          ariaLabel="Tipografía"
          options={TYPOGRAPHY_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
          onValueChange={(value) => {
            if (value === "default" || value === "system" || value === "serif" || value === "freesans") {
              setVisualPreferences({ typography: value });
            }
          }}
          triggerClassName="min-w-[13rem]"
        />
      </SettingRow>
      <SettingRow
        id="setting-crystal-intensity"
        title="Intensidad del cristal"
        description="Regula el desenfoque de las superficies translúcidas. El perfil Ahorro usa superficies planas."
      >
        <div className="flex items-center gap-2">
          <label className="settings-range">
            <span className="sr-only">Intensidad del cristal</span>
            <input
              type="range"
              min="0"
              max="100"
              step="5"
              value={crystalIntensity}
              aria-valuetext={`${crystalIntensity} %`}
              onChange={(event) => setVisualPreferences({ crystalIntensity: event.target.valueAsNumber })}
            />
          </label>
          <span className="w-11 text-right text-xs font-medium tabular-nums text-foreground">
            {crystalIntensity} %
          </span>
        </div>
      </SettingRow>
      <SettingRow id="setting-gradients" title="Degradados de fondo" titleId="setting-gradients-label">
        <Switch checked={gradients} aria-labelledby="setting-gradients-label"
          onCheckedChange={(value) => setVisualPreferences({ gradients: value })} />
      </SettingRow>
    </SettingsCard>
  );
}
