"use client";

import { lazy, Suspense } from "react";

import { ViewLoading } from "@/components/view-loading";

const ClassDetailView = lazy(() => import("@/components/class-detail-view"));

export function ClassDetailPageClient() {
  return (
    <Suspense fallback={<ViewLoading label="Cargando la clase…" />}>
      <ClassDetailView />
    </Suspense>
  );
}
