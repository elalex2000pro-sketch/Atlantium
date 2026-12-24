"use client";

import { memo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AlertTriangle, HardDrive, Info, Loader2, RefreshCw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatBytes,
  percentLabel,
  quotaLevel,
  quotaNotice,
  usageRatio,
  type QuotaLevel,
} from "@/lib/storage-usage";
import type { StorageUsage } from "@/lib/types";

const BAR_TONE: Record<QuotaLevel, string> = {
  ok: "bg-primary",
  warn80: "bg-amber-500",
  warn95: "bg-orange-500",
  full: "bg-destructive",
  over: "bg-destructive",
};

const NOTICE_TONE = {
  info: "border-sky-500/30 bg-sky-500/10 text-sky-900 dark:text-sky-100",
  warning: "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100",
  danger: "border-destructive/40 bg-destructive/10 text-red-900 dark:text-red-100",
} as const;

interface Props {
  usage: StorageUsage | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export const StorageUsageCard = memo(function StorageUsageCard({
  usage,
  loading,
  error,
  onRetry,
}: Props) {
  const reduceMotion = useReducedMotion();
  // El aviso se puede cerrar; reaparece si el nivel empeora.
  const [dismissedLevel, setDismissedLevel] = useState<QuotaLevel | null>(null);

  return (
    <Card aria-busy={loading && !usage}>
      <CardHeader className="flex-row items-center gap-2 space-y-0 pb-3">
        <HardDrive className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        <CardTitle className="text-base">Almacenamiento</CardTitle>
        {loading && usage && (
          <Loader2
            className="ml-auto h-4 w-4 animate-spin text-muted-foreground motion-reduce:animate-none"
            aria-label="Actualizando"
          />
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {!usage && loading && <UsageSkeleton />}

        {!usage && !loading && error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
          >
            <span>No se pudo consultar tu almacenamiento. {error}</span>
            <Button size="sm" variant="outline" onClick={onRetry}>
              <RefreshCw className="h-4 w-4" /> Reintentar
            </Button>
          </div>
        )}

        {usage && (
          <UsageDetails
            usage={usage}
            staleError={error}
            onRetry={onRetry}
            dismissedLevel={dismissedLevel}
            onDismiss={setDismissedLevel}
            reduceMotion={!!reduceMotion}
          />
        )}
      </CardContent>
    </Card>
  );
});

function UsageDetails({
  usage,
  staleError,
  onRetry,
  dismissedLevel,
  onDismiss,
  reduceMotion,
}: {
  usage: StorageUsage;
  staleError: string | null;
  onRetry: () => void;
  dismissedLevel: QuotaLevel | null;
  onDismiss: (level: QuotaLevel) => void;
  reduceMotion: boolean;
}) {
  const level = quotaLevel(usage);
  const notice = quotaNotice(usage);
  const total = usage.used_bytes + usage.reserved_bytes;
  const percent = percentLabel(usage);
  const ratio = usageRatio(usage);
  const scale = Math.max(total, usage.limit_bytes, 1);
  // Sin espacio efectivo (límite 0) la barra se muestra completa.
  const usedWidth = usage.limit_bytes <= 0 ? 100 : Math.min(100, (usage.used_bytes / scale) * 100);
  const reservedWidth = Math.min(100 - usedWidth, (usage.reserved_bytes / scale) * 100);
  const modules = [
    { key: "documents", label: "Documentos", bytes: usage.modules.documents_bytes },
    { key: "chat", label: "Chat", bytes: usage.modules.chat_bytes },
    { key: "classes", label: "Aulas", bytes: usage.modules.classes_bytes },
  ];
  const showNotice = notice && dismissedLevel !== level;

  return (
    <>
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
          <span className="font-medium">
            {formatBytes(total)} de {formatBytes(usage.limit_bytes)}
          </span>
          <span className="text-xs text-muted-foreground">
            {Number.isFinite(ratio) ? `${percent} %` : "Sin espacio disponible"}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Almacenamiento usado"
          aria-valuemin={0}
          aria-valuemax={Math.max(usage.limit_bytes, 1)}
          aria-valuenow={usage.limit_bytes <= 0 ? 1 : Math.min(total, usage.limit_bytes)}
          aria-valuetext={`${formatBytes(total)} de ${formatBytes(usage.limit_bytes)} (${percent} %)`}
          className="flex h-2.5 w-full overflow-hidden rounded-full bg-secondary"
        >
          <div
            className={`h-full ${BAR_TONE[level]} ${reduceMotion ? "" : "transition-[width] duration-500"}`}
            style={{ width: `${usedWidth}%` }}
          />
          <div
            className={`h-full opacity-50 ${BAR_TONE[level]} ${reduceMotion ? "" : "transition-[width] duration-500"}`}
            style={{ width: `${reservedWidth}%` }}
            title="Reservado por subidas en curso"
          />
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <Stat label="Usado" value={formatBytes(usage.used_bytes)} />
        <Stat label="Reservado" value={formatBytes(usage.reserved_bytes)} />
        <Stat label="Disponible" value={formatBytes(usage.available_bytes)} />
        <Stat label="Límite" value={formatBytes(usage.limit_bytes)} />
      </dl>
      <p className="text-xs text-muted-foreground">
        Máximo por archivo: {formatBytes(usage.max_file_bytes)}.
        {usage.limiting_scope === "project" &&
          " Tu límite actual lo marca el espacio global de Atlantium, no tu cuota personal."}
      </p>

      <div className="space-y-1.5">
        <h3 className="text-xs font-medium text-muted-foreground">Consumo por módulo</h3>
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">
            {usage.available_bytes > 0
              ? "Aún no has usado almacenamiento. Sube un archivo para empezar."
              : "Aún no has usado almacenamiento."}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {modules.map((item) => (
              <li key={item.key} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span>{item.label}</span>
                  <span className="text-muted-foreground">{formatBytes(item.bytes)}</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-primary/70"
                    style={{
                      width: `${usage.used_bytes > 0 ? (item.bytes / usage.used_bytes) * 100 : 0}%`,
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">
          Un archivo compartido entre módulos se cuenta una sola vez, igual que en tu cuota real.
        </p>
      </div>

      {staleError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs"
        >
          <span>No se pudo actualizar el almacenamiento; los datos pueden estar desfasados.</span>
          <Button size="sm" variant="ghost" onClick={onRetry}>
            <RefreshCw className="h-3.5 w-3.5" /> Reintentar
          </Button>
        </div>
      )}

      <AnimatePresence initial={false}>
        {showNotice && notice && (
          <motion.div
            key={level}
            role={notice.tone === "danger" ? "alert" : "status"}
            initial={reduceMotion ? false : { opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
            transition={{ duration: reduceMotion ? 0 : 0.2 }}
            className={`flex items-start gap-2 rounded-2xl border px-3 py-2 text-sm backdrop-blur ${NOTICE_TONE[notice.tone]}`}
          >
            {notice.tone === "info" ? (
              <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1">
              <p className="font-medium">{notice.title}</p>
              <p className="text-xs opacity-90">{notice.message}</p>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(level)}
              className="rounded-md p-1 opacity-70 hover:opacity-100 focus-visible:outline focus-visible:outline-2"
              aria-label="Cerrar aviso"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border/60 bg-background/30 px-3 py-2 backdrop-blur">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

function UsageSkeleton() {
  return (
    <div className="space-y-3" role="status" aria-label="Cargando almacenamiento">
      <div className="h-4 w-1/3 animate-pulse rounded bg-secondary motion-reduce:animate-none" />
      <div className="h-2.5 w-full animate-pulse rounded-full bg-secondary motion-reduce:animate-none" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-12 animate-pulse rounded-2xl bg-secondary motion-reduce:animate-none"
          />
        ))}
      </div>
    </div>
  );
}
