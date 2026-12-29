export class ApiError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function extractErrorCode(data: unknown): string | undefined {
  const body = (data ?? {}) as { detail?: unknown };
  if (body.detail && typeof body.detail === "object" && !Array.isArray(body.detail)) {
    const code = (body.detail as { code?: unknown }).code;
    if (typeof code === "string" && code.trim()) return code;
  }
  return undefined;
}

// Mensaje legible para errores de la API sin romperse con cuerpos no JSON ni
// con los arrays de validacion de FastAPI.
export function extractErrorMessage(status: number, data: unknown): string {
  const body = (data ?? {}) as { detail?: unknown; message?: unknown };
  const detail = body.detail ?? body.message;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const structured = detail as { message?: unknown; reason?: unknown; code?: unknown };
    if (typeof structured.message === "string" && structured.message.trim()) return structured.message;
    if (typeof structured.reason === "string" && structured.reason.trim()) return structured.reason;
  }
  if (Array.isArray(detail)) {
    const first = detail[0] as { msg?: unknown } | undefined;
    if (first && typeof first.msg === "string" && first.msg.trim()) return first.msg;
  }
  if (status >= 500) {
    return "Error interno del servidor. Intentalo de nuevo en unos segundos.";
  }
  return `Error ${status}`;
}
