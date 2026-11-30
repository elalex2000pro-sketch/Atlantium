"use client";

import { BatteryCharging, RotateCcw, Waves } from "lucide-react";

import {
  usePreferences,
  type AnimationLevel,
  type PerformanceProfile,
} from "@/components/preferences-provider";
import { SettingRow, SettingsAdvanced, SettingsCard } from "@/components/settings/settings-ui";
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
    setAnimationLevel,
    setPerformanceProfile,
  } = usePreferences();

  function restoreRecommended() {
    setAnimationLevel("standard");
    setPerformanceProfile("quality");
  }

  return (
    <>
      <SettingsCard icon={BatteryCharging} title="Rendimiento" className="settings-group-flush">
        <SettingRow title="Perfil de rendimiento" titleId="setting-performance-label"
          description={<span id="setting-performance-description">{PERFORMANCE_OPTIONS.find((option) => option.value === performanceProfile)?.description}</span>}>
          <PreferenceSelect id="setting-performance" value={performanceProfile}
            options={PERFORMANCE_OPTIONS} onChange={setPerformanceProfile} />
        </SettingRow>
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
        <SettingRow title="Valores recomendados" description="Restaura las animaciones estándar y el perfil Calidad.">
          <Button id="setting-performance-reset" type="button" variant="outline" size="sm" onClick={restoreRecommended}>
            <RotateCcw className="size-3.5" />
            Restablecer
          </Button>
        </SettingRow>
      </SettingsAdvanced>
    </>
  );
}
