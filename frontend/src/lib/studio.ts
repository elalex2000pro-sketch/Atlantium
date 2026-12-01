import {
  AudioLines,
  CalendarDays,
  FileCheck2,
  FileText,
  GraduationCap,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  PenLine,
  type LucideIcon,
} from "lucide-react";

import { ApiError } from "@/lib/api";
import type { ChatAttachment } from "@/lib/types";

export type StudioMode = "chat" | "audio" | "document";

export type AcademicModeId =
  | "general"
  | "step-by-step"
  | "exam"
  | "plan"
  | "writing"
  | "visual";

export interface AcademicModeOption {
  id: AcademicModeId;
  label: string;
  shortLabel: string;
  description: string;
  icon: LucideIcon;
  instruction: string | null;
}

export const ACADEMIC_MODES: AcademicModeOption[] = [
  {
    id: "general",
    label: "Chat general",
    shortLabel: "Chat general",
    description: "Consultas abiertas, dudas y herramientas de Atlantium",
    icon: MessageSquare,
    instruction: null,
  },
  {
    id: "step-by-step",
    label: "Aprender paso a paso",
    shortLabel: "Paso a paso",
    description: "Explicaciones guiadas por bloques y comprobación breve",
    icon: Layers,
    instruction:
      "Modo de estudio activo: Aprender paso a paso. Divide la explicación en pasos claros y progresivos, verifica comprensión con una pregunta breve al final y evita saltar directamente a la solución completa salvo que el estudiante lo pida.",
  },
  {
    id: "exam",
    label: "Preparar un examen",
    shortLabel: "Examen",
    description: "Preguntas tipo examen, repaso activo y conceptos clave",
    icon: FileCheck2,
    instruction:
      "Modo de estudio activo: Preparar un examen. Prioriza conceptos evaluables, errores frecuentes y preguntas de práctica concisas con corrección clara cuando el estudiante responda.",
  },
  {
    id: "plan",
    label: "Planificar estudios",
    shortLabel: "Planificar",
    description: "Bloques realistas de estudio y prioridades por fecha",
    icon: CalendarDays,
    instruction:
      "Modo de estudio activo: Planificar estudios. Organiza la respuesta en bloques concretos con duración y orden de prioridad, respetando siempre confirmaciones antes de crear o modificar tareas o eventos.",
  },
  {
    id: "writing",
    label: "Redacción y revisión",
    shortLabel: "Redacción",
    description: "Estructura, claridad, estilo académico y correcciones",
    icon: PenLine,
    instruction:
      "Modo de estudio activo: Redacción y revisión. Mejora claridad, cohesión, ortografía y estructura del texto del estudiante explicando los cambios relevantes de forma directa.",
  },
  {
    id: "visual",
    label: "Explicaciones visuales",
    shortLabel: "Visual",
    description: "Esquemas estructurados, tablas comparativas y diagramas en texto",
    icon: ImageIcon,
    instruction:
      "Modo de estudio activo: Explicaciones visuales. Responde usando esquemas jerárquicos, tablas comparativas o diagramas claros en texto estructurado para facilitar la memoria visual.",
  },
];

export function getAcademicMode(id: AcademicModeId): AcademicModeOption {
  return ACADEMIC_MODES.find((item) => item.id === id) ?? ACADEMIC_MODES[0];
}

const MAX_PAGE_CONTEXT_CHARS = 59_500;
const MAX_PAGE_LABEL_CHARS = 295;

export function buildAcademicModeContext(
  academicMode: AcademicModeId,
  pageContext: string | null,
  pageContextLabel: string | null,
): { pageContext: string | null; pageContextLabel: string | null } {
  const option = getAcademicMode(academicMode);
  if (!option.instruction) {
    return { pageContext, pageContextLabel };
  }
  const combinedContext = pageContext
    ? `${option.instruction}\n\n${pageContext}`.slice(0, MAX_PAGE_CONTEXT_CHARS)
    : option.instruction;
  const modeTag = `Modo: ${option.label}`;
  const combinedLabel = pageContextLabel
    ? `${modeTag} · ${pageContextLabel}`.slice(0, MAX_PAGE_LABEL_CHARS)
    : modeTag;
  return {
    pageContext: combinedContext,
    pageContextLabel: combinedLabel,
  };
}

export type Kind = "summary" | "infographic" | "mindmap";
export type Segment = { at: string; text: string };

export const MODES: {
  id: StudioMode;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  hint: string;
}[] = [
  {
    id: "chat",
    label: "Chat Tutor",
    shortLabel: "Tutor",
    icon: GraduationCap,
    hint: "Dudas de clase, problemas y comandos",
  },
  {
    id: "audio",
    label: "Audio",
    shortLabel: "Audio",
    icon: AudioLines,
    hint: "Grabaciones de clase a texto y resumen",
  },
  {
    id: "document",
    label: "Documentos",
    shortLabel: "Documentos",
    icon: FileText,
    hint: "Chatea con tus apuntes y exámenes",
  },
];

export const KIND_LABEL: Record<string, string> = {
  summary: "Resumen",
  infographic: "Infografía",
  mindmap: "Mapa mental",
};

export const CHAT_SUGGESTIONS = [
  "¿Qué tareas tengo esta semana?",
  "Ayúdame a planificar el estudio de hoy.",
  "Explícame las redes locales con un ejemplo.",
  "¿Cómo puedo preparar el próximo examen?",
];

export const DOCUMENT_SUGGESTIONS = [
  "Resume este documento en 5 ideas.",
  "Hazme 10 preguntas de repaso.",
  "¿Qué conceptos entran en el examen?",
  "Explícame la parte que no entiendo.",
];

export const DEMO_DURATION_SECONDS = 36;

export const DEMO_TRANSCRIPT = `Hoy vamos a repasar los conceptos principales de la unidad. Primero recordamos qué es una red local y por qué se utiliza en pequeñas empresas y aulas.

Una red local conecta dispositivos dentro de un área limitada. Comparte recursos como impresoras, archivos y conexión a internet. La topología más habitual en clase es la estrella, porque cada equipo se conecta a un switch central.

El switch trabaja en la capa de enlace y aprende las direcciones MAC de los dispositivos. El router, en cambio, permite salir a otras redes y trabaja con direcciones IP.

Para el examen tenéis que distinguir entre dirección MAC y dirección IP, identificar los medios físicos como el cable de par trenzado y explicar para qué sirve un punto de acceso inalámbrico.

Recordad que el cableado estructurado debe seguir las normas de instalación y que conviene etiquetar cada latiguillo. En la práctica revisaremos el panel de parcheo y probaremos la conectividad con ping.

La próxima clase haremos un supuesto práctico de configuración básica y resolveremos dudas del cuaderno.`;

export type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

export function recognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

export function errorMessage(error: unknown): string {
  if (error instanceof TypeError) return "No se pudo conectar con la IA. Comprueba tu conexión e inténtalo de nuevo.";
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Error inesperado";
}

export function tempId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function attachmentPreviews(items: ChatAttachment[]): ChatAttachment[] {
  return items.map((item) => ({
    name: item.name,
    mime_type: item.mime_type,
    preview: item.preview ?? null,
    page: item.page ?? null,
    total_pages: item.total_pages ?? null,
  }));
}

export function attachmentCaption(item: ChatAttachment): string {
  if (item.page) {
    return `Página ${item.page}${item.total_pages ? ` de ${item.total_pages}` : ""}`;
  }
  return item.name;
}

export function dateLabel(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString("es-ES", { day: "2-digit", month: "short" });
}

export function fileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function clock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

export function buildSegments(text: string, duration: number): Segment[] {
  const chunks = text
    .split(/\n{2,}|(?<=[.!?])\s+/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  if (chunks.length === 0) return [];
  const totalWords = chunks.reduce((sum, chunk) => sum + chunk.split(/\s+/).length, 0) || 1;
  let cursor = 0;
  return chunks.map((chunk) => {
    const words = chunk.split(/\s+/).length;
    const at = clock(cursor);
    cursor += Math.max(3, (words / totalWords) * Math.max(duration, 30));
    return { at, text: chunk };
  });
}

export function slugify(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase()
      .slice(0, 60) || "transcripcion"
  );
}

export function probeAudioDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(0);
      return;
    }
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    let settled = false;
    const finish = (value: number) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve(value);
    };
    audio.preload = "metadata";
    audio.onloadedmetadata = () =>
      finish(Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0);
    audio.onerror = () => finish(0);
    audio.src = url;
  });
}

const STUDIO_PENDING_PREFIX = "atlantium_studio_pending_op:";
const OPERATION_REPLAY_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PROPOSAL_TTL_MS = 20 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PersistedStudioSend = {
  kind: "chat";
  requestId: string;
  mode: "chat" | "document";
  documentId: string | null;
  startedAt: number;
};

export type PersistedStudioConfirmation = {
  kind: "confirm";
  proposalId: string;
  approve: boolean | null;
  mode: "chat" | "document";
  documentId: string | null;
  tool: string;
  elementLabel: string | null;
  startedAt: number;
};

export type PersistedStudioOperation = PersistedStudioSend | PersistedStudioConfirmation;

export function currentStudioUserKey(token: string | null): string | null {
  if (!token) return null;
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const decoded = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as {
      sub?: unknown;
    };
    return typeof decoded.sub === "string" && decoded.sub.trim() ? decoded.sub.trim() : null;
  } catch {
    return null;
  }
}

function studioStorageKey(userKey: string): string {
  return `${STUDIO_PENDING_PREFIX}${userKey}`;
}

export function readPendingStudioOperation(userKey: string | null): PersistedStudioOperation | null {
  if (typeof window === "undefined" || !userKey) return null;
  try {
    const raw = window.localStorage.getItem(studioStorageKey(userKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedStudioOperation> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const mode = parsed.mode === "document" ? "document" : parsed.mode === "chat" ? "chat" : null;
    const startedAt = typeof parsed.startedAt === "number" ? parsed.startedAt : 0;
    const documentId = typeof parsed.documentId === "string" ? parsed.documentId : null;
    if (!mode || !Number.isFinite(startedAt) || startedAt <= 0) {
      window.localStorage.removeItem(studioStorageKey(userKey));
      return null;
    }
    const elapsed = Date.now() - startedAt;
    if (parsed.kind === "chat") {
      if (typeof parsed.requestId !== "string" || !UUID_RE.test(parsed.requestId) || elapsed > OPERATION_REPLAY_TTL_MS) {
        window.localStorage.removeItem(studioStorageKey(userKey));
        return null;
      }
      return { kind: "chat", requestId: parsed.requestId, mode, documentId, startedAt };
    }
    if (parsed.kind === "confirm") {
      const approve = typeof parsed.approve === "boolean" ? parsed.approve : null;
      const maxAge = approve === null ? PROPOSAL_TTL_MS : OPERATION_REPLAY_TTL_MS;
      if (
        typeof parsed.proposalId !== "string"
        || !UUID_RE.test(parsed.proposalId)
        || typeof parsed.tool !== "string"
        || !parsed.tool
        || elapsed > maxAge
      ) {
        window.localStorage.removeItem(studioStorageKey(userKey));
        return null;
      }
      return {
        kind: "confirm",
        proposalId: parsed.proposalId,
        approve,
        mode,
        documentId,
        tool: parsed.tool,
        elementLabel: typeof parsed.elementLabel === "string" ? parsed.elementLabel : null,
        startedAt,
      };
    }
    window.localStorage.removeItem(studioStorageKey(userKey));
    return null;
  } catch {
    return null;
  }
}

export function writePendingStudioOperation(
  userKey: string | null,
  operation: PersistedStudioOperation,
): void {
  if (typeof window === "undefined" || !userKey) return;
  try {
    window.localStorage.setItem(studioStorageKey(userKey), JSON.stringify(operation));
  } catch {
    // Sin almacenamiento disponible seguimos con el estado en memoria.
  }
}

export function clearPendingStudioOperation(userKey: string | null): void {
  if (typeof window === "undefined" || !userKey) return;
  try {
    window.localStorage.removeItem(studioStorageKey(userKey));
  } catch {
    // Nada que limpiar.
  }
}
