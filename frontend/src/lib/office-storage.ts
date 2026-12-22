import { apiBase, tokenStore } from "@/lib/api";
export interface OfficeData { title: string; kind: "document" | "sheet"; content: string; schema_version: 1; settings: Record<string, unknown>; folder: string | null }
export interface OfficeDocument extends OfficeData { excerpt?: string; id: string; revision: number; created_at: string; updated_at: string }
export interface OfficeVersion extends OfficeData { id: string; revision: number; created_at: string }
export class OfficeError extends Error { constructor(public status: number, message: string) { super(message); } }
export async function officeRequest<T>(path = "", method = "GET", body?: unknown, keepalive = false, signal?: AbortSignal): Promise<T> {
  const token = tokenStore.get();
  if (!token) throw new OfficeError(401, "Vuelve a entrar para guardar el documento.");
  const response = await fetch(`${apiBase()}/api/v1/office/documents${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), keepalive, signal });
  if (!response.ok) { const error = await response.json().catch(() => ({})); throw new OfficeError(response.status, error.detail || "No se pudo guardar el documento"); }
  return response.status === 204 ? undefined as T : response.json();
}
export function officeUserKey() {
  // Un guardado de cierre conserva el titular del editor aunque otra pestaña
  // haya cambiado de cuenta. Las solicitudes siempre usan el token vigente.
  try { return tokenStore.localAccountId() ?? "sin-sesion"; } catch { return "sin-sesion"; }
}
export function officeDraftKey(id: string) { return `academic-office-draft:${officeUserKey()}:${id}`; }
export function draftImportKey(kind: string, content: string) {
  // La clave se genera una sola vez y se conserva antes de la petición.
  const key = `academic-office-import:${officeUserKey()}:${kind}`;
  const previous = localStorage.getItem(key);
  if (previous) { const data = JSON.parse(previous); if (data.content === content) return data.id as string; }
  const id = crypto.randomUUID(); localStorage.setItem(key, JSON.stringify({ content, id })); return id;
}
