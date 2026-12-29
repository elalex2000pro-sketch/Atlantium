"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Calculator, ChevronDown } from "lucide-react";

import type { Grade } from "@/lib/types";
import { cn } from "@/lib/utils";

const GradeTarget = dynamic(() => import("@/components/grade-target"), {
  loading: () => (
    <p role="status" className="p-3 text-sm text-muted-foreground">
      Preparando el cálculo…
    </p>
  ),
});

export function GradeGoal({ grades }: { grades: Grade[] }) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  return (
    <div className="rounded-xl border border-blue-500/20 bg-blue-500/[0.045] dark:bg-blue-400/[0.07]">
      <button
        type="button"
        id="show-grade-goal"
        aria-expanded={Boolean(expanded)}
        aria-controls="grade-goal"
        onClick={() => setExpanded(!expanded)}
        className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3.5 py-2 text-left text-[13px] font-semibold text-blue-800 hover:bg-blue-500/[0.06] dark:text-blue-200"
      >
        <Calculator aria-hidden className="h-4 w-4 shrink-0" />
        ¿Qué nota necesito?
        <ChevronDown
          aria-hidden
          className={cn("ml-auto h-4 w-4 shrink-0", expanded && "rotate-180")}
        />
      </button>
      <section id="grade-goal" aria-labelledby="show-grade-goal" hidden={!expanded}>
        {expanded !== null && <GradeTarget grades={grades} />}
      </section>
    </div>
  );
}
