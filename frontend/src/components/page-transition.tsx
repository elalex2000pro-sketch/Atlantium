"use client";

import type { ReactNode } from "react";

export { pageItem, pageStagger } from "@/components/page-animated-wrapper";

/**
 * Contenedor de compatibilidad para las vistas del shell. La transición de
 * entrada se coordina desde `app/template.tsx` para evitar desmontajes dobles
 * de `LayoutRouter` y flashes de carga en re-navegación cálida.
 */
export function PageTransition({ children }: { children: ReactNode }) {
  return <div className="min-w-0">{children}</div>;
}
