import type { PlannerSourceFilter, PlannerViewMode } from "@/lib/planner";

export const VIEW_MODES: { id: PlannerViewMode; label: string }[] = [
  { id: "month", label: "Mes" },
  { id: "week", label: "Semana" },
  { id: "day", label: "Día" },
];

export const SOURCE_OPTIONS: { id: PlannerSourceFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "personal", label: "Personal" },
  { id: "classes", label: "Aulas" },
];
