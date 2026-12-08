"use client";

import { useEffect, useState } from "react";
import { Database } from "lucide-react";

import { useAuth } from "@/components/auth-provider";
import { getLocalCacheStats, type LocalCacheStats } from "@/lib/local-cache";
import { SettingsCard } from "./settings-ui";

export function LocalStorageStatus() {
  const [open, setOpen] = useState(false);
  const [stats, setStats] = useState<LocalCacheStats | null>(null);

  const accountId = useAuth().user?.id;

  useEffect(() => {
    if (!open) return;
    let live = true;
    void getLocalCacheStats(accountId).then((data) => {
      if (live) setStats(data);
    });
    return () => { live = false; };
  }, [accountId, open]);

  return (
    <SettingsCard icon={Database} title="Almacenamiento local" id="setting-local-storage"
      description="Información del navegador o aplicación de escritorio que estás usando." collapsible onToggle={setOpen}>
      {stats ? (
        <dl className="grid gap-2 text-sm">
          <div><dt className="inline font-medium">Registros de la copia local </dt><dd className="inline">{stats.entries}</dd></div>
          <div><dt className="inline font-medium">Borradores de Cuadernos </dt><dd className="inline">{stats.drafts}</dd></div>
          <div><dt className="inline font-medium">Uso estimado del sitio </dt>
            <dd className="inline">{stats.usageBytes === null ? "No disponible" :
              new Intl.NumberFormat("es", { maximumFractionDigits: 2, style: "unit", unit: "megabyte" }).format(stats.usageBytes / 1_000_000)}</dd>
          </div>
          <div><dt className="inline font-medium">Última copia local </dt>
            <dd className="inline">{stats.lastSavedAt ? new Date(stats.lastSavedAt).toLocaleString("es") : "Sin copia registrada"}</dd>
          </div>
        </dl>
      ) : <p role="status">Consultando almacenamiento…</p>}
    </SettingsCard>
  );
}
