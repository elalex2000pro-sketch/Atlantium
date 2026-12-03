"use client";

import { CalendarDays, Coffee } from "lucide-react";

export function MonthEmpty({ weekend }: { weekend: boolean }) {
  return (
    <div className="flex items-start gap-3 py-4">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-black/[0.045] text-muted-foreground dark:bg-white/[0.07]">
        {weekend ? (
          <Coffee className="h-4 w-4" strokeWidth={1.7} />
        ) : (
          <CalendarDays className="h-4 w-4" strokeWidth={1.7} />
        )}
      </span>
      <div className="min-w-0">
        <p className="text-[13.5px] font-medium text-foreground">
          {weekend ? "Día sin clases lectivas" : "No hay clases este día"}
        </p>
        <p className="mt-0.5 text-[12px] leading-5 text-muted-foreground">
          {weekend
            ? "Descansa, adelanta apuntes o disfruta del fin de semana. Las entregas siguen visibles abajo."
            : "Puedes añadir una clase al horario o usar este hueco para estudiar."}
        </p>
      </div>
    </div>
  );
}
