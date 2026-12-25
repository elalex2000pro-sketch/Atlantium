"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Loader2, ShieldOff } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";

// Carga diferida: ningún alumno normal descarga el JavaScript de administración.
const AdminShell = dynamic(
  () => import("@/components/admin/admin-shell").then((module) => ({ default: module.AdminShell })),
  {
    ssr: false,
    loading: () => (
      <div className="flex min-h-[50dvh] items-center justify-center gap-2 text-[13px] text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" />
        Cargando panel de administración…
      </div>
    ),
  },
);

export default function AdminPage() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-[50dvh] items-center justify-center gap-2 text-[13px] text-muted-foreground" role="status">
        <Loader2 className="h-4 w-4 animate-spin" />
        Verificando permisos…
      </div>
    );
  }

  if (!user?.is_admin) {
    return (
      <div className="flex min-h-[60dvh] items-center justify-center px-4 py-12">
        <div className="ws-surface w-full max-w-md rounded-3xl border border-black/[0.08] bg-white/85 p-7 text-center shadow-xl backdrop-blur-2xl dark:border-white/[0.1] dark:bg-[#1e1e20]/85">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/12 text-rose-600 dark:text-rose-400">
            <ShieldOff className="h-6 w-6" />
          </div>
          <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-foreground">
            Acceso restringido
          </h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-muted-foreground">
            Esta sección está reservada para administradores autorizados de Atlantium.
          </p>
          <div className="mt-5">
            <Button asChild size="sm">
              <Link href="/">Volver a Inicio</Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <AdminShell />;
}
