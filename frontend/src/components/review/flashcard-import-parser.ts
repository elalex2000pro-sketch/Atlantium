export const MAX_IMPORT_CARDS = 100;
export const MAX_IMPORT_BYTES = 3 * 1024 * 1024;
const MAX_PREVIEW_ROWS = 500;

export const CARD_SEPARATORS = [",", ";", "\t"] as const;
export type CardSeparator = (typeof CARD_SEPARATORS)[number];

export const SEPARATOR_NAMES: Record<CardSeparator, string> = {
  ",": "Coma",
  ";": "Punto y coma",
  "\t": "Tabulación",
};

export type ImportFormat = "auto" | "csv" | "json";
export type ResolvedImportFormat = "csv" | "json";

export type ImportRow = {
  line: number;
  front: string;
  back: string;
  formatError?: string;
  excluded: boolean;
};

type HeaderMode = "auto" | "yes" | "no";

const JSON_CARD_COLLECTION_KEYS = ["flashcards", "cards", "tarjetas", "items", "data", "datos"];
const JSON_FRONT_KEYS = ["front", "pregunta", "question", "term", "termino", "término", "frente", "anverso", "q"];
const JSON_BACK_KEYS = ["back", "respuesta", "answer", "definition", "definicion", "definición", "reverso", "a"];

function readRows(text: string, separator: CardSeparator): ImportRow[] {
  const rows: ImportRow[] = [];
  let fields: string[] = [];
  let field = "";
  let state: "plain" | "quoted" | "closed" = "plain";
  let malformed = false;
  let line = 1;
  let startLine = 1;

  function finishField() {
    fields.push(field);
    field = "";
    state = "plain";
  }

  function finishRow() {
    finishField();
    const [front, ...answers] = fields;
    rows.push({
      line: startLine,
      front,
      back: answers.join(separator),
      formatError: malformed
        ? "Revisa las comillas de esta fila."
        : fields.length !== 2 ? "La fila debe tener exactamente dos columnas." : undefined,
      excluded: false,
    });
    fields = [];
    malformed = false;
  }

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (state === "quoted") {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') {
        state = "closed";
      } else {
        field += char;
        if (char === "\n") line++;
      }
    } else if (char === "\n") {
      finishRow();
      if (rows.length > MAX_PREVIEW_ROWS) return rows;
      startLine = ++line;
    } else if (char === separator) {
      finishField();
    } else if (char === '"' && state === "plain" && /^[ \t]*$/.test(field)) {
      field = "";
      state = "quoted";
    } else if (state === "closed" && (char === " " || char === "\t")) {
      continue;
    } else {
      if (state === "closed" || char === '"') malformed = true;
      field += char;
    }
  }

  if (state === "quoted") malformed = true;
  if (fields.length || field || state !== "plain") finishRow();
  return rows;
}

function findPropertyCaseInsensitive(record: Record<string, unknown>, keys: string[]): { found: boolean; value: unknown } {
  const entries = Object.entries(record);
  for (const key of keys) {
    const match = entries.find(([candidate]) => candidate.trim().toLowerCase() === key);
    if (match) return { found: true, value: match[1] };
  }
  return { found: false, value: undefined };
}

function readJsonCards(text: string): ImportRow[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("El JSON no es válido. Revisa comas, llaves o comillas.");
  }

  let items: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    for (const key of JSON_CARD_COLLECTION_KEYS) {
      const match = Object.entries(record).find(([candidate]) => candidate.trim().toLowerCase() === key);
      if (match && Array.isArray(match[1])) {
        items = match[1];
        break;
      }
    }
    if (!items) {
      throw new Error("El JSON debe ser una lista de tarjetas o un objeto con la propiedad «flashcards» o «tarjetas».");
    }
  } else {
    throw new Error("El JSON debe contener una lista de tarjetas.");
  }

  if (!items.length) {
    throw new Error("El JSON no contiene ninguna tarjeta.");
  }
  if (items.length > MAX_PREVIEW_ROWS) {
    throw new Error("El archivo tiene más de 500 filas. Divídelo para revisar e importar hasta 100 tarjetas por lote.");
  }

  return items.map((entry, index) => {
    const line = index + 1;
    if (Array.isArray(entry)) {
      const validTuple = entry.length === 2 && typeof entry[0] === "string" && typeof entry[1] === "string";
      return {
        line,
        front: typeof entry[0] === "string" ? entry[0] : "",
        back: typeof entry[1] === "string" ? entry[1] : "",
        formatError: validTuple ? undefined : "Cada elemento debe contener exactamente pregunta y respuesta de texto.",
        excluded: false,
      };
    }

    if (entry && typeof entry === "object") {
      const record = entry as Record<string, unknown>;
      const frontProp = findPropertyCaseInsensitive(record, JSON_FRONT_KEYS);
      const backProp = findPropertyCaseInsensitive(record, JSON_BACK_KEYS);
      const frontInvalid = frontProp.found && typeof frontProp.value !== "string";
      const backInvalid = backProp.found && typeof backProp.value !== "string";
      return {
        line,
        front: typeof frontProp.value === "string" ? frontProp.value : "",
        back: typeof backProp.value === "string" ? backProp.value : "",
        formatError: frontInvalid || backInvalid
          ? "La pregunta y la respuesta deben ser texto."
          : undefined,
        excluded: false,
      };
    }

    return {
      line,
      front: "",
      back: "",
      formatError: "Esta entrada no tiene un formato de tarjeta válido.",
      excluded: false,
    };
  });
}

export function looksLikeJson(source: string): boolean {
  const trimmed = source.replace(/^\uFEFF/, "").trim();
  return trimmed.startsWith("[") || trimmed.startsWith("{");
}

export function previewImport(
  source: string,
  separator: CardSeparator | "auto",
  header: HeaderMode,
  format: ImportFormat = "auto",
): { rows: ImportRow[]; format: ResolvedImportFormat; separator?: CardSeparator; headerLine?: number } {
  if (new TextEncoder().encode(source).length > MAX_IMPORT_BYTES) {
    throw new Error("El texto supera el límite de 3 MB.");
  }
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) throw new Error("Selecciona un archivo o pega el texto de las tarjetas.");

  const useJson = format === "json" || (format === "auto" && separator === "auto" && looksLikeJson(text));
  if (useJson) {
    return { rows: readJsonCards(text), format: "json" };
  }

  if (separator === "auto") {
    const candidates = CARD_SEPARATORS.filter((candidate) =>
      readRows(text, candidate).some((row) => !row.formatError && row.front.trim() && row.back.trim()),
    );
    if (candidates.length !== 1) {
      throw new Error(candidates.length
        ? "Se han encontrado varios separadores posibles. Elige uno para revisar las filas."
        : "No se ha podido detectar el separador. Elige uno para revisar las filas.");
    }
    separator = candidates[0];
  }

  const rows = readRows(text, separator);
  if (rows.length > MAX_PREVIEW_ROWS) {
    throw new Error("El archivo tiene más de 500 filas. Divídelo para revisar e importar hasta 100 tarjetas por lote.");
  }

  const first = rows.find((row) => row.front.trim() || row.back.trim());
  const headerRow = first && !first.formatError && (
    header === "yes" || (header === "auto"
      && first.front.trim().toLowerCase() === "pregunta"
      && first.back.trim().toLowerCase() === "respuesta")
  ) ? first : undefined;
  if (header === "yes" && !headerRow) {
    throw new Error("La cabecera debe tener dos columnas. Revisa el separador o elige «Sin cabecera».");
  }
  const preview = rows.filter((row) => row !== headerRow);
  if (!preview.length) throw new Error("El archivo solo contiene la cabecera. Añade alguna tarjeta.");
  return { rows: preview, format: "csv", separator, headerLine: headerRow?.line };
}

export function validateImportRow(row: ImportRow): string | undefined {
  if (row.formatError) return row.formatError;
  if ([row.front, row.back].some((text) =>
    Array.from(text).some((char) => {
      const code = char.charCodeAt(0);
      return (code < 32 && !["\t", "\n", "\r"].includes(char))
        || (code >= 0x7f && code <= 0x9f)
        || (char.length === 1 && code >= 0xd800 && code <= 0xdfff);
    }),
  )) return "La tarjeta contiene caracteres no válidos.";
  const frontLength = Array.from(row.front.trim()).length;
  const backLength = Array.from(row.back.trim()).length;
  if (!frontLength || !backLength) return "Completa la pregunta y la respuesta.";
  if (frontLength > 2000 || backLength > 4000) {
    return "La pregunta admite 2.000 caracteres y la respuesta, 4.000.";
  }
}

export function importCardKey(front: string, back: string): string {
  return JSON.stringify([front, back].map((text) => text.trim().replace(/\r\n?/g, "\n").normalize()));
}
