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

export type ImportRow = {
  line: number;
  front: string;
  back: string;
  formatError?: string;
  excluded: boolean;
};

type HeaderMode = "auto" | "yes" | "no";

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

export function previewImport(
  source: string,
  separator: CardSeparator | "auto",
  header: HeaderMode,
): { rows: ImportRow[]; separator: CardSeparator; headerLine?: number } {
  if (new TextEncoder().encode(source).length > MAX_IMPORT_BYTES) {
    throw new Error("El texto supera el límite de 3 MB.");
  }
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) throw new Error("Selecciona un archivo o pega el texto de las tarjetas.");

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
  return { rows: preview, separator, headerLine: headerRow?.line };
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
