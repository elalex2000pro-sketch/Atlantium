"use client";

import { BatteryCharging, RotateCcw, Waves } from "lucide-react";

import {
  usePreferences,
  type AnimationLevel,
  type PerformanceProfile,
} from "@/components/preferences-provider";
import { SettingRow, SettingsAdvanced, SettingsCard } from "@/components/settings/settings-ui";
import { PerformanceDiagnostics } from "./performance-diagnostics";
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
    label: "Desactivadas / Reducidas",
    description: "Sin transiciones ni movimiento. Ideal para ahorrar batería o recursos.",
  },
  {
    value: "standard",
    label: "Estándar",
    description: "Transiciones suaves y breves. El equilibrio recomendado para el día a día.",
  },
  {
    value: "ultra",
    label: "Ultra",
    description:
      "Resortes suaves, aceleración GPU, elevación 3D y luz que sigue al cursor.",
  },
];

const PERFORMANCE_OPTIONS: PreferenceOption<PerformanceProfile>[] = [
  { value: "auto", label: "Automático", description: "Adapta el coste visual a la memoria, los núcleos disponibles y el movimiento reducido del sistema." },
  { value: "balanced", label: "Equilibrado", description: "Reduce el desenfoque del cristal y mantiene las transiciones." },
  {
    value: "efficiency",
    label: "Modo Ahorro / Fluidez",
    description:
      "Desactiva los desenfoques pesados y simplifica las sombras. Pensado para hardware modesto.",
  },
  {
    value: "quality",
    label: "Modo Calidad / Liquid Glass",
    description:
      "Mantiene el cristal, la translucidez y todos los efectos visuales de la interfaz.",
  },
];

function PreferenceSelect<T extends string>({ id, value, options, onChange }: {
  id: string;
  value: T;
  options: PreferenceOption<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <select id={id} className="settings-select" value={value}
      aria-labelledby={`${id}-label`} aria-describedby={`${id}-description`}
      onChange={(event) => {
        const selected = options.find((option) => option.value === event.target.value);
        if (selected) onChange(selected.value);
      }}>
      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  );
}

export function PerformanceSettings() {
  const {
    animationLevel,
    performanceProfile,
    effectivePerformanceProfile,
    setAnimationLevel,
    setPerformanceProfile,
    animationSpeed,
    crystalIntensity,
    batteryAvailable,
    batterySaver,
    navigationMotion,
    panelMotion,
    previewMotion,
    backgroundEffectsReduced,
    setVisualPreferences,
    resetPerformancePreferences,
  } = usePreferences();

  return (
    <>
      <SettingsCard icon={BatteryCharging} title="Rendimiento" className="settings-group-flush">
        <SettingRow title="Perfil de rendimiento" titleId="setting-performance-label"
          description={<span id="setting-performance-description">
            {PERFORMANCE_OPTIONS.find((option) => option.value === performanceProfile)?.description}
            {" "}Perfil efectivo: {effectivePerformanceProfile === "efficiency" ? "Ahorro" : performanceProfile === "balanced" ? "Equilibrado" : "Calidad"}.
          </span>}>
          <PreferenceSelect id="setting-performance" value={performanceProfile}
            options={PERFORMANCE_OPTIONS} onChange={setPerformanceProfile} />
        </SettingRow>
        {batteryAvailable && (
          <SettingRow id="setting-battery-saver" title="Ahorro de batería" titleId="setting-battery-saver-label"
            description="Aplica el perfil Ahorro mientras el dispositivo esté desconectado de la corriente.">
            <Switch checked={batterySaver} aria-labelledby="setting-battery-saver-label"
              onCheckedChange={(value) => setVisualPreferences({ batterySaver: value })} />
          </SettingRow>
        )}
      </SettingsCard>
      <SettingsCard icon={Waves} title="Animaciones" className="settings-group-flush">
        <SettingRow title="Nivel de animaciones" titleId="setting-motion-label"
          description={<span id="setting-motion-description">{ANIMATION_OPTIONS.find((option) => option.value === animationLevel)?.description} El movimiento reducido del sistema también se respeta en Ajustes.</span>}>
          <PreferenceSelect id="setting-motion" value={animationLevel}
            options={ANIMATION_OPTIONS} onChange={setAnimationLevel} />
        </SettingRow>
        <div className="setting-row">
          <div className="settings-row-label">
            <p className="settings-row-title">Vista previa en vivo</p>
            <p className="settings-row-description">Prueba el movimiento y el cristal con tus preferencias actuales.</p>
          </div>
          <div key={`${animationLevel}-${performanceProfile}`} className="settings-motion-sample app-glass-soft" aria-hidden>
            <span /><span />
          </div>
        </div>
      </SettingsCard>
      <SettingsAdvanced>
        <SettingRow id="setting-motion-speed" title="Velocidad de animación">
          <label className="settings-range">
            <span className="sr-only">Velocidad de animación</span>
            <input type="range" min="50" max="150" step="25" value={animationSpeed}
              aria-valuetext={`${animationSpeed} %`}
              onChange={(event) => setVisualPreferences({ animationSpeed: event.target.valueAsNumber })} />
            <span aria-hidden>{animationSpeed} %</span>
          </label>
        </SettingRow>
        <SettingRow id="setting-crystal-intensity" title="Intensidad del cristal"
          description="Regula el desenfoque del material en Cristal y Pure Glass. Ahorro conserva las superficies planas.">
          <label className="settings-range">
            <span className="sr-only">Intensidad del cristal</span>
            <input type="range" min="0" max="100" step="5" value={crystalIntensity}
              aria-valuetext={`${crystalIntensity} %`}
              onChange={(event) => setVisualPreferences({ crystalIntensity: event.target.valueAsNumber })} />
            <span aria-hidden>{crystalIntensity} %</span>
          </label>
        </SettingRow>
        {([
          ["navigationMotion", "setting-motion-navigation", "Animar navegación", navigationMotion],
          ["panelMotion", "setting-motion-panels", "Animar paneles de Ajustes", panelMotion],
          ["previewMotion", "setting-motion-preview", "Animar vistas previas de Ajustes", previewMotion],
          ["backgroundEffectsReduced", "setting-motion-background", "Reducir efectos en segundo plano", backgroundEffectsReduced],
        ] as const).map(([preference, id, title, checked]) => (
          <SettingRow key={preference} id={id} title={title} titleId={id + "-label"}>
            <Switch checked={checked} aria-labelledby={id + "-label"}
              onCheckedChange={(value) => setVisualPreferences({ [preference]: value })} />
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
