import { PlannerPageView } from "@/components/planner-page-view";

export const metadata = { title: "Planificador" };

// Ruta heredada: el calendario y el horario viven ahora en el planificador.
export default function CalendarPage() {
  return <PlannerPageView />;
}
