"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { PageAnimatedWrapper } from "@/components/page-animated-wrapper";

/**
 * App Router remonta este template en cada navegación entre rutas. Animar desde
 * aquí evita forzar un `key={pathname}` sobre `LayoutRouter` o envolverlo en un
 * `<Suspense>` adicional que provoque flashes en blanco al volver a rutas cargadas.
 */
export default function Template({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  return (
    <PageAnimatedWrapper className="min-w-0" dataPageTransition={pathname}>
      {children}
    </PageAnimatedWrapper>
  );
}
