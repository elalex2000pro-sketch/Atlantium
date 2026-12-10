import type { Course, TimetableEntry } from "@/lib/types";

/**
 * Caché de lectura del horario semanal aislada por cuenta.
 *
 * La API (`/api/v1/timetable`) es la fuente principal de verdad sincronizada
 * entre dispositivos. `localStorage` se usa exclusivamente como caché de
 * lectura aislada por `userId` (`autopilot_timetable_cache_v2:<userId>`) para
 * consultas sin conexión. La clave heredada `customTimetable` se conserva
 * intacta (ni se lee, ni se escribe, ni se borra) hasta la fase D.
 */
export const LEGACY_CUSTOM_TIMETABLE_KEY = "customTimetable";
export const TIMETABLE_CACHE_KEY_PREFIX = "autopilot_timetable_cache_v2:";
export const TIMETABLE_CACHE_EVENT = "autopilot-timetable-cache";

/** Asignaturas oficiales de 1.º SMR (mismas que backend/seed_horario.py). */
export const OFFICIAL_SMR_SUBJECTS = [
  "Aplicaciones Ofimáticas",
  "Redes Locales",
  "Montaje y Mantenimiento de Equipos",
  "Sistemas Operativos Monopuesto",
  "Itinerario Personal para la Empleabilidad I",
  "Sostenibilidad Aplicada al Sistema Productivo",
  "Digitalización Aplicada a los Sectores Productivos",
] as const;

export type OfficialSMRSubject = (typeof OFFICIAL_SMR_SUBJECTS)[number];

/**
 * (día 0 = lunes … 4 = viernes, inicio, fin, asignatura)
 * Fuente: backend/seed_horario.py.
 */
export const OFFICIAL_SMR_SCHEDULE: ReadonlyArray<
  readonly [day: number, start: string, end: string, subject: OfficialSMRSubject]
> = [
  // Lunes
  [0, "08:15", "09:15", "Aplicaciones Ofimáticas"],
  [0, "09:15", "10:15", "Aplicaciones Ofimáticas"],
  [0, "10:15", "11:15", "Redes Locales"],
  [0, "11:45", "12:45", "Redes Locales"],
  [0, "12:45", "13:45", "Montaje y Mantenimiento de Equipos"],
  [0, "13:45", "14:45", "Montaje y Mantenimiento de Equipos"],
  // Martes
  [1, "08:15", "09:15", "Montaje y Mantenimiento de Equipos"],
  [1, "09:15", "10:15", "Sistemas Operativos Monopuesto"],
  [1, "10:15", "11:15", "Sistemas Operativos Monopuesto"],
  [1, "11:45", "12:45", "Aplicaciones Ofimáticas"],
  [1, "12:45", "13:45", "Itinerario Personal para la Empleabilidad I"],
  [1, "13:45", "14:45", "Redes Locales"],
  // Miércoles
  [2, "08:15", "09:15", "Montaje y Mantenimiento de Equipos"],
  [2, "09:15", "10:15", "Sistemas Operativos Monopuesto"],
  [2, "10:15", "11:15", "Aplicaciones Ofimáticas"],
  [2, "11:45", "12:45", "Aplicaciones Ofimáticas"],
  [2, "12:45", "13:45", "Redes Locales"],
  [2, "13:45", "14:45", "Redes Locales"],
  // Jueves
  [3, "08:15", "09:15", "Aplicaciones Ofimáticas"],
  [3, "09:15", "10:15", "Aplicaciones Ofimáticas"],
  [3, "10:15", "11:15", "Redes Locales"],
  [3, "11:45", "12:45", "Itinerario Personal para la Empleabilidad I"],
  [3, "12:45", "13:45", "Montaje y Mantenimiento de Equipos"],
  [3, "13:45", "14:45", "Montaje y Mantenimiento de Equipos"],
  // Viernes
  [4, "08:15", "09:15", "Sostenibilidad Aplicada al Sistema Productivo"],
  [4, "09:15", "10:15", "Digitalización Aplicada a los Sectores Productivos"],
  [4, "10:15", "11:15", "Redes Locales"],
  [4, "11:45", "12:45", "Itinerario Personal para la Empleabilidad I"],
  [4, "12:45", "13:45", "Sistemas Operativos Monopuesto"],
  [4, "13:45", "14:45", "Sistemas Operativos Monopuesto"],
];

export interface TimetableWriteInput {
  course_id: string | null;
  title: string | null;
  day_of_week: number;
  start_time: string;
  end_time: string;
  location: string | null;
}

export type LocalTimetableInput = TimetableWriteInput;

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

function normalizeName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTime(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 ? text : null;
}

function normalizeAccountId(accountId: string | null | undefined): string | null {
  if (typeof accountId !== "string") return null;
  const trimmed = accountId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function timetableCacheKey(accountId: string | null | undefined): string | null {
  const normalized = normalizeAccountId(accountId);
  return normalized ? `${TIMETABLE_CACHE_KEY_PREFIX}${normalized}` : null;
}

function normalizeEntry(value: unknown): TimetableEntry | null {
  if (!isRecord(value)) return null;

  const id = cleanText(value.id);
  if (!id) return null;

  const day = value.day_of_week;
  if (typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6) {
    return null;
  }

  const start = typeof value.start_time === "string" ? value.start_time.slice(0, 5) : "";
  const end = typeof value.end_time === "string" ? value.end_time.slice(0, 5) : "";
  if (!isTime(start) || !isTime(end) || toMinutes(end) <= toMinutes(start)) {
    return null;
  }

  const updatedAt = cleanText(value.updated_at);
  return {
    id,
    course_id: cleanText(value.course_id),
    title: cleanText(value.title),
    day_of_week: day,
    start_time: start,
    end_time: end,
    location: cleanText(value.location),
    ...(updatedAt ? { updated_at: updatedAt } : {}),
  };
}

export function sortTimetableEntries(entries: TimetableEntry[]): TimetableEntry[] {
  return [...entries].sort(
    (a, b) =>
      a.day_of_week - b.day_of_week ||
      toMinutes(a.start_time) - toMinutes(b.start_time) ||
      toMinutes(a.end_time) - toMinutes(b.end_time),
  );
}

function courseIdForSubject(subject: string, courses: Course[]): string | null {
  const target = normalizeName(subject);
  const match = courses.find((course) => normalizeName(course.name) === target);
  return match?.id ?? null;
}

/**
 * Lee la caché de solo lectura del horario para la cuenta indicada.
 * Fallo cerrado: sin `accountId` válido devuelve `null`.
 */
export function loadTimetableCache(
  accountId: string | null | undefined,
): TimetableEntry[] | null {
  if (typeof window === "undefined") return null;
  const key = timetableCacheKey(accountId);
  if (!key) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;

    const entries = parsed
      .map(normalizeEntry)
      .filter((entry): entry is TimetableEntry => entry !== null);

    if (parsed.length > 0 && entries.length === 0) return null;
    return sortTimetableEntries(entries);
  } catch {
    return null;
  }
}

/**
 * Actualiza la caché de solo lectura de la cuenta indicada con datos ya
 * confirmados por el servidor. Fallo cerrado sin `accountId`.
 */
export function saveTimetableCache(
  accountId: string | null | undefined,
  entries: TimetableEntry[],
  notify = true,
): boolean {
  if (typeof window === "undefined") return false;
  const normalizedId = normalizeAccountId(accountId);
  const key = timetableCacheKey(normalizedId);
  if (!normalizedId || !key) return false;

  let stored = false;
  try {
    window.localStorage.setItem(key, JSON.stringify(sortTimetableEntries(entries)));
    stored = true;
  } catch {
    // Cuota llena o almacenamiento bloqueado: la sesión actual sigue en memoria.
  }

  if (stored && notify) {
    window.dispatchEvent(
      new CustomEvent(TIMETABLE_CACHE_EVENT, { detail: { accountId: normalizedId } }),
    );
  }
  return stored;
}

/** Construye los 30 bloques oficiales de 1.º SMR listos para `PUT /api/v1/timetable`. */
export function buildOfficialTimetableInputs(
  courses: Course[] = [],
): TimetableWriteInput[] {
  return OFFICIAL_SMR_SCHEDULE.map(([day, start, end, subject]) => ({
    course_id: courseIdForSubject(subject, courses),
    title: subject,
    day_of_week: day,
    start_time: start,
    end_time: end,
    location: null,
  }));
}

/** Instantáneas `(id, updated_at)` para detección optimista de conflictos en reemplazos. */
export function buildTimetableSnapshots(
  entries: TimetableEntry[],
): Array<{ id: string; updated_at: string }> {
  return entries
    .filter((entry): entry is TimetableEntry & { updated_at: string } =>
      typeof entry.updated_at === "string" && entry.updated_at.length > 0,
    )
    .map((entry) => ({ id: entry.id, updated_at: entry.updated_at }));
}

/**
 * Rellena `course_id` en memoria cuando una franja solo tiene nombre y coincide
 * con una asignatura de la cuenta actual.
 */
export function hydrateTimetableCourses(
  entries: TimetableEntry[],
  courses: Course[],
): TimetableEntry[] {
  if (courses.length === 0) return entries;

  let changed = false;
  const next = entries.map((entry) => {
    if (entry.course_id) return entry;
    const title = entry.title?.trim();
    if (!title) return entry;

    const courseId = courseIdForSubject(title, courses);
    if (!courseId) return entry;

    changed = true;
    return { ...entry, course_id: courseId };
  });

  return changed ? next : entries;
}
