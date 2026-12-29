import { downloadAuthenticated, request } from "./client";

export const classworkApi = {
  get: <T,>(path: string) => request<T>(path),
  mutate: <T,>(path: string, method: string, data?: unknown) => request<T>(path, { method, ...(data === undefined ? {} : { body: JSON.stringify(data) }) }),
  upload: (path: string, file: File) => { const body = new FormData(); body.append("file", file); return request(path, { method: "POST", body }); },
  download: (path: string, name: string) => downloadAuthenticated(path, name, "No se pudo descargar el archivo"),
};
