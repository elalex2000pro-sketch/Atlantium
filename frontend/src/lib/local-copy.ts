import { api, tokenStore } from "@/lib/api";

// El modo manual exige respuesta de red y transacción de IndexedDB confirmada.
// Se excluyen horario, entregas y chat porque requieren datos en vivo.
export async function refreshLocalCopy() {
  const token = tokenStore.get();
  const options = {
    requireLocalCopy: true,
    cache: "reload" as const,
    signal: AbortSignal.timeout(45_000),
  };
  const requests: Array<() => Promise<unknown>> = [
    async () => {
      const classes = await api.classes(options);
      for (const { id } of classes) {
        requests.push(
          () => api.classDetail(id, options),
          () => api.classEvents(id, options),
          () => api.classFiles(id, options),
          () => api.classMessages(id, 100, options),
          () => api.classNotebooks(id, options),
        );
      }
    },
    () => api.me(options),
    () => api.tasks(undefined, options),
    () => api.tasks({ status: "pending" }, options),
    () => api.optimizedPlan(options),
    () => api.today(options),
    () => api.courses(options),
    () => api.grades(undefined, options),
    () => api.gradeSummary(options),
    () => api.importantDates(options),
    () => api.notebooks(options),
    () => api.files(undefined, undefined, options),
    () => api.books(options),
    () => api.scheduleBlocks(options),
    () => api.focusStats(options),
    () => api.focusSessions(20, options),
    () => api.flashcardStats(options),
    () => api.quizzes(options),
    () => api.syncStatus(options),
  ];
  let saved = 0;
  // Evitar lanzar decenas de descargas simultáneas en equipos modestos.
  for (let i = 0; i < requests.length; i += 4) {
    if (!token || tokenStore.get() !== token || options.signal.aborted) break;
    const batch = await Promise.allSettled(requests.slice(i, i + 4).map(read => read()));
    saved += batch.filter(item => item.status === "fulfilled").length;
  }
  return { saved, total: requests.length };
}
