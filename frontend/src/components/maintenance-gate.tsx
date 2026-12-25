"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode } from "react";
import { Eye, RefreshCw, ShieldAlert, Wrench } from "lucide-react";

import { usePlatform } from "@/components/platform-provider";
import { Button } from "@/components/ui/button";

/**
 * Envuelve el contenido principal manteniendo la barra lateral visible.
 * Si el apartado está en mantenimiento, muestra un aviso centrado con motivo y duración estimada.
 * En modo solo lectura conserva el contenido montado para no perder borradores abiertos.
 */
export function MaintenanceGate({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const { state, loading, getFeatureForPath, refreshPlatform } = usePlatform();
  const feature = getFeatureForPath(pathname);

  if (!feature || feature.mode === "active") {
    return <>{children}</>;
  }

  const canPreview = Boolean(state?.maintenance_preview_allowed);
  const reasonText =
    feature.reason?.trim() ||
    `${feature.label} está temporalmente desactivado mientras corregimos un error.`;

  if (feature.mode === "read_only") {
    return (
      <>
        <div
          role="status"
          className="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3.5 py-2 text-[12.5px] text-amber-800 backdrop-blur-md dark:border-amber-400/25 dark:text-amber-200 md:mx-6"
        >
          <Eye className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">
            <strong>Modo solo lectura temporal ({feature.label}):</strong>{" "}
            {feature.reason || "Los cambios están pausados temporalmente; tus borradores abiertos se conservan."}
            {feature.eta_text ? ` · Estimado: ${feature.eta_text}` : ""}
          </span>
        </div>
        {children}
      </>
    );
  }

  // Modo maintenance o hidden: el admin con permiso puede seguir viendo el apartado con un aviso superior.
  if (canPreview) {
    return (
      <>
        <div
          role="status"
          className="mx-4 mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/12 px-3.5 py-2 text-[12.5px] text-amber-800 backdrop-blur-md dark:border-amber-400/25 dark:text-amber-200 md:mx-6"
        >
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">
            Vista previa de administrador · <strong>{feature.label}</strong> está en mantenimiento para alumnos.
          </span>
          <Link href="/admin" className="text-[12px] font-semibold underline underline-offset-2">
            Gestionar en Admin
          </Link>
        </div>
        {children}
      </>
    );
  }

  return (
    <div className="flex min-h-[60dvh] items-center justify-center px-4 py-12">
      <div
        role="status"
        className="ws-surface w-full max-w-md rounded-3xl border border-black/[0.08] bg-white/85 p-7 text-center shadow-xl backdrop-blur-2xl dark:border-white/[0.1] dark:bg-[#1e1e20]/85"
      >
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-700 dark:text-amber-300">
          <Wrench className="h-6 w-6" />
        </div>
        <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-foreground">
          {feature.label} en mantenimiento
        </h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">{reasonText}</p>
        {feature.eta_text ? (
          <p className="mt-3 inline-flex rounded-full border border-[var(--ws-border)] bg-black/[0.03] px-3 py-1 text-[12px] font-medium text-foreground/80 dark:bg-white/[0.05]">
            Duración estimada: {feature.eta_text}
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/">Volver a Inicio</Link>
          </Button>
          <Button size="sm" disabled={loading} onClick={() => void refreshPlatform()}>
            <RefreshCw className={loading ? "mr-1.5 h-3.5 w-3.5 animate-spin" : "mr-1.5 h-3.5 w-3.5"} />
            Comprobar ahora
          </Button>
        </div>
      </div>
    </div>
  );
}
