"use client";

import { useEffect, useRef, useState } from "react";
import { Activity } from "lucide-react";

import { SettingsCard } from "./settings-ui";

export function PerformanceDiagnostics() {
  const reading = useRef<HTMLDListElement>(null);
  const [open, setOpen] = useState(false);
  const [cadence, setCadence] = useState<number | null>(null);

  useEffect(() => {
    const element = reading.current;
    if (!open || !element) return;
    let frame = 0;
    let inViewport = false;
    let visible = false;
    let start: number | undefined;
    let count = 0;
    function sample(time: number) {
      if (start === undefined) start = time;
      else count += 1;
      const elapsed = time - start;
      if (elapsed >= 900) {
        setCadence(Math.round(count * 1000 / elapsed));
        return;
      }
      frame = requestAnimationFrame(sample);
    }
    function syncVisibility() {
      const next = inViewport && !document.hidden;
      if (next === visible) return;
      visible = next;
      cancelAnimationFrame(frame);
      if (!visible) return;
      start = undefined;
      count = 0;
      setCadence(null);
      frame = requestAnimationFrame(sample);
    }
    const observer = new IntersectionObserver(([entry]) => {
      inViewport = entry.isIntersecting;
      syncVisibility();
    });
    observer.observe(element);
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, [open]);

  return (
    <SettingsCard icon={Activity} title="Diagnóstico de rendimiento" id="setting-diagnostics"
      description="Medición breve mientras el panel está abierto." collapsible nested onToggle={setOpen}>
      <dl ref={reading} className="grid gap-2 text-sm">
        <div>
          <dt className="font-medium">Cadencia de callbacks del navegador</dt>
          <dd role="status">{cadence === null ? "Midiendo…" : `${cadence} callbacks por segundo`}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground">
        Esta muestra mide requestAnimationFrame. La frecuencia del monitor y los fotogramas
        presentados por el compositor son mediciones distintas.
      </p>
    </SettingsCard>
  );
}
