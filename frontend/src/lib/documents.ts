/** La intención se conserva aunque la pestaña Cuadernos todavía no se haya montado. */
export function requestNewNotebook(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("addSource");
  url.searchParams.set("new", "notebook");
  window.history.replaceState(null, "", url);
}

/** Mantiene el enlace del cuaderno actual sin repetir acciones puntuales al recargar. */
export function replaceNotebookLocation(id: string | null): void {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("notebook", id);
  else url.searchParams.delete("notebook");
  url.searchParams.delete("addSource");
  if (url.searchParams.get("new") === "notebook") url.searchParams.delete("new");
  if (url.href !== window.location.href) window.history.replaceState(null, "", url);
}
