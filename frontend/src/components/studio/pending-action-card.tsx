"use client";

import { Check, Loader2, ShieldAlert, X } from "lucide-react";

import type { PendingAction } from "@/lib/types";

export function PendingActionCard({
  pending,
  confirming,
  onConfirm,
}: {
  pending: PendingAction;
  confirming: boolean;
  onConfirm: (approve: boolean) => void;
}) {
  return (
    <div
      role="region"
      aria-label="Confirmar acción"
      className="rounded-xl border border-[color:var(--studio-warn-border,rgb(217_119_6/0.3))] bg-[color:var(--studio-warn-bg,rgb(217_119_6/0.08))] p-3.5 text-[color:var(--studio-ink,hsl(var(--foreground)))]"
    >
      <p className="flex items-center gap-2 text-[13px] font-semibold">
        <ShieldAlert
          className="h-4 w-4 shrink-0 text-[color:var(--studio-warn-ink,#92400e)]"
          strokeWidth={1.75}
        />
        Confirmar acción
      </p>
      <p className="mt-1 text-[12px] leading-5 text-[color:var(--studio-ink-secondary,hsl(var(--muted-foreground)))]">
        IA Studio solicita permiso para ejecutar{" "}
        <code className="rounded bg-foreground/[0.06] px-1.5 py-0.5 font-mono text-[11px]">
          {pending.tool}
        </code>
      </p>
      <pre className="mt-2 max-h-28 overflow-auto rounded-lg border border-[color:var(--studio-edge,hsl(var(--border)))] bg-[color:var(--studio-control,hsl(var(--background)))] p-2 font-mono text-[11px] leading-4 text-[color:var(--studio-ink-muted,hsl(var(--muted-foreground)))]">
        {JSON.stringify(pending.args, null, 2)}
      </pre>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onConfirm(true)}
          disabled={confirming}
          className="studio-btn studio-btn-primary h-8 px-3 text-[12px]"
        >
          {confirming ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
          )}
          Sí, adelante
        </button>
        <button
          type="button"
          onClick={() => onConfirm(false)}
          disabled={confirming}
          className="studio-btn h-8 px-3 text-[12px]"
        >
          <X className="h-3.5 w-3.5" strokeWidth={1.75} />
          Cancelar
        </button>
      </div>
    </div>
  );
}
