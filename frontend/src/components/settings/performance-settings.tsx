"use client";

import { BatteryCharging, RotateCcw, Waves } from "lucide-react";

import {
  usePreferences,
  type AnimationLevel,
  type PerformanceProfile,
} from "@/components/preferences-provider";
import { SettingRow, SettingsAdvanced, SettingsCard } from "@/components/settings/settings-ui";
import { PerformanceDiagnostics } from "./performance-diagnostics";
import { SelectMenu } from "@/components/ui/select-menu";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";

interface PreferenceOption<T extends string> {
  value: T;
  label: string;
  description: string;
}

const ANIMATION_OPTIONS: PreferenceOption<AnimationLevel>[] = [
  {
    value: "reduced",
    label: "Reducidas",
    description: "Reduce el movimiento y el uso de recursos.",
  },
  {
    value: "standard",
    label: "Estándar",
    description: "Transiciones breves y equilibradas.",
  },
  {
    value: "ultra",
    label: "Intensas",
    description: "Más movimiento y efectos visuales.",
  },
];

const PERFORMANCE_OPTIONS: PreferenceOption<PerformanceProfile>[] = [
  { value: "auto", label: "Automático", description: "Adapta los efectos visuales a tu dispositivo." },
  { value: "balanced", label: "Equilibrado", description: "Reduce el desenfoque del cristal y mantiene las transiciones." },
  {
    value: "efficiency",
    label: "Ahorro",
    description: "Usa superficies planas con menos desenfoque y sombras.",
  },
  {
    value: "quality",
    label: "Calidad",
    description: "Mantiene todos los efectos visuales y transparencias.",
  },
];

function PreferenceSelect<T extends string>({ id, value, options, onChange, ariaLabel }: {
  id: string;
  value: T;
  options: PreferenceOption<T>[];
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <SelectMenu
      id={id}
      value={value}
      ariaLabel={ariaLabel}
      options={options.map((option) => ({ value: option.value, label: option.label }))}
      onValueChange={(next) => {
        const selected = options.find((option) => option.value === next);
        if (selected) onChange(selected.value);
      }}
      triggerClassName="min-w-[13rem]"
    />
  );
}

export function PerformanceSettings() {
  const {
    animationLevel,
    performanceProfile,
    setAnimationLevel,
    setPerformanceProfile,
    animationSpeed,
    batteryAvailable,
    batterySaver,
    navigationMotion,
    panelMotion,
    backgroundEffectsReduced,
    setVisualPreferences,
    resetPerformancePreferences,
  } = usePreferences();

  return (
    <>
      <SettingsCard icon={BatteryCharging} title="Uso de recursos" className="settings-group-flush">
        <SettingRow
          title="Perfil de rendimiento"
          titleId="setting-performance-label"
          description={
            <span id="setting-performance-description">
              {PERFORMANCE_OPTIONS.find((option) => option.value === performanceProfile)?.description}
            </span>
          }
        >
          <PreferenceSelect
            id="setting-performance"
            ariaLabel="Perfil de rendimiento"
            value={performanceProfile}
            options={PERFORMANCE_OPTIONS}
            onChange={setPerformanceProfile}
          />
        </SettingRow>
        {batteryAvailable && (
          <SettingRow
            id="setting-battery-saver"
            title="Ahorro de batería"
            titleId="setting-battery-saver-label"
            description="Usa el perfil Ahorro cuando desconectas el cargador."
          >
            <Switch
              checked={batterySaver}
              aria-labelledby="setting-battery-saver-label"
              onCheckedChange={(value) => setVisualPreferences({ batterySaver: value })}
            />
          </SettingRow>
        )}
      </SettingsCard>
      <SettingsCard icon={Waves} title="Animaciones" className="settings-group-flush">
        <SettingRow
          title="Nivel de animaciones"
          titleId="setting-motion-label"
          description={
            <span id="setting-motion-description">
              {ANIMATION_OPTIONS.find((option) => option.value === animationLevel)?.description} Respeta el movimiento reducido del sistema.
            </span>
          }
        >
          <PreferenceSelect
            id="setting-motion"
            ariaLabel="Nivel de animaciones"
            value={animationLevel}
            options={ANIMATION_OPTIONS}
            onChange={setAnimationLevel}
          />
        </SettingRow>
      </SettingsCard>
      <SettingsAdvanced>
        <SettingRow id="setting-motion-speed" title="Velocidad de animación">
          <div className="flex items-center gap-2">
            <label className="settings-range">
              <span className="sr-only">Velocidad de animación</span>
              <input
                type="range"
                min="50"
                max="150"
                step="25"
                value={animationSpeed}
                aria-valuetext={`${animationSpeed} %`}
                onChange={(event) => setVisualPreferences({ animationSpeed: event.target.valueAsNumber })}
              />
            </label>
            <span className="w-11 text-right text-xs font-medium tabular-nums text-foreground">
              {animationSpeed} %
            </span>
          </div>
        </SettingRow>
        {([
          ["navigationMotion", "setting-motion-navigation", "Animar navegación", navigationMotion],
          ["panelMotion", "setting-motion-panels", "Animar paneles de Ajustes", panelMotion],
          ["backgroundEffectsReduced", "setting-motion-background", "Reducir efectos en segundo plano", backgroundEffectsReduced],
        ] as const).map(([preference, id, title, checked]) => (
          <SettingRow key={preference} id={id} title={title} titleId={id + "-label"}>
            <Switch
              checked={checked}
              aria-labelledby={id + "-label"}
              onCheckedChange={(value) => setVisualPreferences({ [preference]: value })}
            />
          </SettingRow>
        ))}
        <PerformanceDiagnostics />
        <SettingRow title="Valores recomendados" description="Restaura el perfil Automático y los efectos recomendados.">
          <Button id="setting-performance-reset" type="button" variant="outline" size="sm" onClick={resetPerformancePreferences}>
            <RotateCcw className="size-3.5" />
            Restablecer
          </Button>
        </SettingRow>
      </SettingsAdvanced>
    </>
  );
}
