export type Kind = "task" | "office" | "note" | "file" | "pdf" | "board";
export type Section =
  | "Crear"
  | "Materiales"
  | "Favoritos"
  | "Recientes"
  | "Papelera"
  | "Historial"
  | "Atajos";
export const labels: Record<Kind, string> = {
  task: "Tarea",
  note: "Cuaderno",
  pdf: "PDF local",
  file: "Archivo",
  board: "Pizarra local",
  office: "Office",
};
export interface Meta {
  deleted?: string | null;
  opened?: string | null;
  folder?: string;
  favorite?: boolean;
}
export interface Item extends Meta {
  id: string;
  kind: Kind;
  title: string;
  size?: number;
  subtype?: string;
  shared?: string;
  category?: string;
  course?: string | null;
  manual?: boolean;
  due?: string | null;
}
export interface LocationEntry {
  href: string;
  label: string;
}
export interface Preferences {
  citations?: Record<string, { book: string; page: number; label: string }[]>;
  materials?: Record<string, Meta>;
  history?: LocationEntry[];
  views?: Record<string, unknown>;
  positions?: Record<string, number>;
}
export const workspaceKey = (owner: string) =>
  "atlantium:workspace:v1:" + owner;
export const itemKey = (item: Pick<Item, "kind" | "id">) =>
  item.kind + ":" + item.id;
export function preferences(owner: string): Preferences {
  try {
    return JSON.parse(localStorage.getItem(workspaceKey(owner)) || "{}") ?? {};
  } catch {
    return {};
  }
}
export function updatePreferences(owner: string, patch: Partial<Preferences>) {
  localStorage.setItem(
    workspaceKey(owner),
    JSON.stringify({ ...preferences(owner), ...patch }),
  );
}
export function changeLocal(
  owner: string,
  kind: Kind,
  id: string,
  patch: Meta,
) {
  const materials = preferences(owner).materials || {};
  const key = itemKey({ kind, id });
  materials[key] = { ...materials[key], ...patch };
  updatePreferences(owner, { materials });
}
export function openSection(section: Section) {
  window.dispatchEvent(new CustomEvent("atl-workspace", { detail: section }));
}
export function announceUndo(
  owner: string,
  items: Pick<Item, "id" | "kind">[],
  action = "restore",
  values?: (string | null)[],
) {
  window.dispatchEvent(
    new CustomEvent("atl-undo", { detail: { owner, items, action, values } }),
  );
}
export function localTrash(owner: string, kind: "pdf" | "board", id: string) {
  changeLocal(owner, kind, id, { deleted: new Date().toISOString() });
  announceUndo(owner, [{ kind, id }]);
}
export function destination(item: Item): string {
  const id = encodeURIComponent(item.id);
  if (item.shared) return "/classes/" + encodeURIComponent(item.shared);
  return {
    note: "/documents?notebook=" + id,
    board: "/documents?board=" + id,
    pdf: "/library/" + id,
    task: "/planner?task=" + id,
    office: "/office/" + id,
    file: "/files",
  }[item.kind];
}
export const shortcuts = [
  ["Ctrl K", "Buscar o ejecutar una acción"],
  ["Ctrl Alt N", "Crear"],
  ["Ctrl S", "Guardar el editor activo"],
  ["Ctrl Z", "Deshacer en el editor o la última operación"],
  ["Shift F10", "Opciones del material"],
  ["Esc", "Cerrar el panel activo"],
];
