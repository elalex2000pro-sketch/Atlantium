"use client";

import { Button } from "@/components/ui/button";

export function DensityPicker({ value, onChange }: {
  value: "essential" | "detailed";
  onChange: (value: "essential" | "detailed") => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-md border border-input bg-background/60 p-1" role="group" aria-label="Densidad de interfaz">
      <Button type="button" size="sm" variant="ghost" className="aria-pressed:bg-primary aria-pressed:text-primary-foreground" aria-pressed={value === "essential"} onClick={() => onChange("essential")}>Esencial</Button>
      <Button type="button" size="sm" variant="ghost" className="aria-pressed:bg-primary aria-pressed:text-primary-foreground" aria-pressed={value === "detailed"} onClick={() => onChange("detailed")}>Detallada</Button>
    </div>
  );
}
