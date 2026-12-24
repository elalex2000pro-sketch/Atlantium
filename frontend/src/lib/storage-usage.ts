// Utilidades puras para la gestión de almacenamiento del servidor (/files).
// Los límites llegan siempre del backend (`StorageUsage`); aquí no hay cifras fijas.
// El almacenamiento local (IndexedDB) de la Biblioteca no forma parte de esta cuota.
import type { DocumentFile, StorageUsage } from "@/lib/types";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export type QuotaLevel = "ok" | "warn80" | "warn95" | "full" | "over";

export function usedTotal(usage: StorageUsage): number {
  return usage.used_bytes + usage.reserved_bytes;
}

// Fracción real (sin recortar) de la cuota efectiva en uso, incluidas las reservas.
export function usageRatio(usage: StorageUsage): number {
  // Límite efectivo 0 (p. ej. almacenamiento global agotado): no hay espacio aunque la cuenta esté a 0 B.
  if (usage.limit_bytes <= 0) return Infinity;
  return usedTotal(usage) / usage.limit_bytes;
}

export function quotaLevel(usage: StorageUsage): QuotaLevel {
  if (usage.over_quota) return "over";
  const ratio = usageRatio(usage);
  if (ratio >= 1 || usage.available_bytes <= 0) return "full";
  if (ratio >= 0.95) return "warn95";
  if (ratio >= 0.8) return "warn80";
  return "ok";
}

// Porcentaje entero para mostrar; 0–100 salvo que la cuenta supere su cuota.
export function percentLabel(usage: StorageUsage): number {
  const ratio = usageRatio(usage);
  if (!Number.isFinite(ratio)) return 100;
  const percent = Math.round(ratio * 100);
  // Nunca mostrar 100 % si todavía queda espacio, ni 0 % si ya hay consumo.
  if (percent >= 100 && usage.available_bytes > 0) return 99;
  if (percent === 0 && usedTotal(usage) > 0) return 1;
  return percent;
}

export interface QuotaNotice {
  tone: "info" | "warning" | "danger";
  title: string;
  message: string;
}

export function quotaNotice(usage: StorageUsage): QuotaNotice | null {
  const level = quotaLevel(usage);
  const global = usage.limiting_scope === "project";
  const where = global ? "El almacenamiento global de Atlantium" : "Tu almacenamiento";
  switch (level) {
    case "warn80":
      return {
        tone: "info",
        title: "Has usado más del 80 % del almacenamiento",
        message: `Te quedan ${formatBytes(usage.available_bytes)}. Revisa los archivos que ya no necesites.`,
      };
    case "warn95":
      return {
        tone: "warning",
        title: "Casi sin espacio (95 %)",
        message: `Solo quedan ${formatBytes(usage.available_bytes)}. Elimina archivos antes de subir otros nuevos.`,
      };
    case "full":
      return {
        tone: "danger",
        title: "Almacenamiento completo",
        message: `${where} está al 100 %. Elimina archivos para poder subir otros nuevos.`,
      };
    case "over":
      return {
        tone: "danger",
        title: "Has superado tu cuota",
        message: `Usas ${formatBytes(usedTotal(usage))} y tu límite es ${formatBytes(usage.limit_bytes)}. No podrás subir archivos hasta liberar ${formatBytes(usedTotal(usage) - usage.limit_bytes)}. No se ha borrado nada automáticamente.`,
      };
    default:
      return null;
  }
}

// Comprobación previa con los datos del servidor; el backend sigue siendo quien decide.
export function checkUploadFits(
  file: { name: string; size: number },
  usage: StorageUsage,
): string | null {
  if (file.size > usage.max_file_bytes) {
    return `«${file.name}» pesa ${formatBytes(file.size)} y supera el límite de ${formatBytes(usage.max_file_bytes)} por archivo.`;
  }
  if (file.size > usage.available_bytes) {
    const origin =
      usage.limiting_scope === "project"
        ? "en el almacenamiento global de Atlantium"
        : "en tu cuenta";
    return `No hay espacio suficiente: «${file.name}» necesita ${formatBytes(file.size)} y ${origin} quedan ${formatBytes(usage.available_bytes)}. Elimina archivos que ya no necesites e inténtalo de nuevo.`;
  }
  return null;
}

export type SortKey = "date" | "name" | "size";
export type SortDirection = "asc" | "desc";

const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });

export function sortFiles(
  files: DocumentFile[],
  key: SortKey,
  direction: SortDirection,
): DocumentFile[] {
  const sign = direction === "asc" ? 1 : -1;
  const byName = (a: DocumentFile, b: DocumentFile) => collator.compare(a.filename, b.filename);
  const compare = (a: DocumentFile, b: DocumentFile): number => {
    if (key === "size") return a.size_bytes - b.size_bytes;
    if (key === "date") return Date.parse(a.created_at) - Date.parse(b.created_at);
    return byName(a, b);
  };
  // Desempate estable por nombre e id para que el orden no salte entre recargas.
  return [...files].sort(
    (a, b) => sign * compare(a, b) || byName(a, b) || a.id.localeCompare(b.id),
  );
}

// Ejecuta `task` de una en una y fusiona las peticiones simultáneas: si llega una
// llamada mientras hay otra en curso, se programa UNA sola ejecución posterior que
// empieza después de esa llamada (así no se pierde ninguna actualización necesaria).
export function createCoalescedRunner<T>(task: () => Promise<T>): () => Promise<T> {
  let current: Promise<T> | null = null;
  let next: Promise<T> | null = null;
  const start = (): Promise<T> => {
    const promise: Promise<T> = task().finally(() => {
      if (current === promise) current = null;
    });
    current = promise;
    return promise;
  };
  return () => {
    if (!current) return start();
    if (!next) {
      next = current
        .catch(() => undefined)
        .then(() => {
          next = null;
          return start();
        });
    }
    return next;
  };
}
