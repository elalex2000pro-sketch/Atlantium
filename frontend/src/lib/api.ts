// Cliente HTTP tipado para la API de Atlantium (barrel de re-exportación).
export {
  OFFLINE_SYNCED_EVENT,
  STUDY_DATA_CHANGED,
  apiBase,
  apiRequest,
  flushOfflineOutbox,
  realtimeUrl,
  sessionAccountId,
  tokenStore,
  type ReadOptions,
} from "./api/client";
export { ApiError } from "./api/errors";
export { api } from "./api/endpoints";
export { chatApi } from "./api/chat";
export { classworkApi } from "./api/classwork";
