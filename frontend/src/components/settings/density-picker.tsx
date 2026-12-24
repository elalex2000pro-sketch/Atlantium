"use client";

import { SegmentedControl } from "@/components/ui/segmented-control";

export function DensityPicker({ value, onChange }: {
  value: "essential" | "detailed";
  onChange: (value: "essential" | "detailed") => void;
}) {
  return (
    <SegmentedControl
      ariaLabel="Densidad de interfaz"
      layoutId="settings-density-picker"
      size="sm"
      value={value}
      onChange={onChange}
      options={[
        { value: "essential", label: "Compacta" },
        { value: "detailed", label: "Completa" },
      ]}
    />
  );
}
