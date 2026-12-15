import type { LocalSendBridge, LocalSendTransfer } from "@/types/desktop";

export function getLocalSendBridge(): LocalSendBridge | null {
  if (typeof window === "undefined") return null;
  return window.autopilotDesktop?.localSend ?? null;
}

export function formatLocalSendBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let value = bytes;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function transferProgressPercent(transfer: LocalSendTransfer): number {
  const total = transfer.files.reduce((acc, f) => acc + Math.max(0, f.size), 0);
  if (total <= 0) return transfer.status === "completed" ? 100 : 0;
  const done = transfer.files.reduce((acc, f) => acc + Math.min(f.size, Math.max(0, f.received)), 0);
  return Math.min(100, Math.round((done / total) * 100));
}

export function transferStatusLabel(status: LocalSendTransfer["status"]): string {
  switch (status) {
    case "waiting":
      return "Esperando aceptación";
    case "pending":
      return "Pendiente";
    case "active":
      return "Transfiriendo";
    case "completed":
      return "Completado";
    case "rejected":
      return "Rechazado";
    case "canceled":
      return "Cancelado";
    case "error":
      return "Error";
    default:
      return status;
  }
}
