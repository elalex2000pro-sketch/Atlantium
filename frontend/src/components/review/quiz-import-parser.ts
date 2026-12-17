import type { QuizQuestion } from "@/lib/types";

import {
  CARD_SEPARATORS,
  MAX_IMPORT_BYTES,
  SEPARATOR_NAMES,
  type CardSeparator,
} from "./flashcard-import-parser";

export const MAX_IMPORT_QUESTIONS = 50;
export const MAX_QUIZ_PREVIEW_ITEMS = 200;
export const MAX_QUIZ_TITLE_LENGTH = 300;
export const MAX_QUIZ_QUESTION_LENGTH = 2000;
export const MAX_QUIZ_OPTION_LENGTH = 500;
export const MAX_QUIZ_EXPLANATION_LENGTH = 4000;

export { CARD_SEPARATORS, MAX_IMPORT_BYTES, SEPARATOR_NAMES, type CardSeparator };

export type QuizImportFormat = "auto" | "text" | "csv" | "json";
export type ResolvedQuizImportFormat = "text" | "csv" | "json";
export type QuizHeaderMode = "auto" | "yes" | "no";

export type QuizImportRow = {
  line: number;
  question: string;
  options: string[];
  answer: number;
  explanation: string;
  formatError?: string;
  excluded: boolean;
};

export type QuizImportPreview = {
  rows: QuizImportRow[];
  format: ResolvedQuizImportFormat;
  separator?: CardSeparator;
  headerLine?: number;
  suggestedTitle?: string;
};

const JSON_COLLECTION_KEYS = ["questions", "preguntas", "items", "quiz", "exam", "examen", "data", "datos"];
const JSON_TITLE_KEYS = ["title", "titulo", "título", "name", "nombre"];
const JSON_QUESTION_KEYS = ["question", "enunciado", "pregunta", "prompt", "q"];
const JSON_OPTIONS_KEYS = ["options", "opciones", "choices", "alternativas"];
const JSON_ANSWER_KEYS = [
  "answer",
  "correct",
  "correcta",
  "respuesta",
  "respuesta_correcta",
  "correct_answer",
  "solucion",
  "solución",
];
const JSON_EXPLANATION_KEYS = ["explanation", "explicacion", "explicación", "justificacion", "justificación", "feedback"];
const OPTION_KEY_GROUPS = [
  ["option_a", "opcion_a", "opción_a", "optiona", "opciona", "option1", "opcion1", "a"],
  ["option_b", "opcion_b", "opción_b", "optionb", "opcionb", "option2", "opcion2", "b"],
  ["option_c", "opcion_c", "opción_c", "optionc", "opcionc", "option3", "opcion3", "c"],
  ["option_d", "opcion_d", "opción_d", "optiond", "opciond", "option4", "opcion4", "d"],
];

const ANSWER_LINE_RE = /^\s*(?:respuesta(?:\s+correcta)?|correcta|correct(?:\s+answer)?|answer|soluci[oó]n)\s*[:=\-]\s*(.+)$/i;
const EXPLANATION_LINE_RE = /^\s*(?:explicaci[oó]n|explanation|justificaci[oó]n|feedback)\s*[:=\-]\s*(.+)$/i;
const LETTER_OPTION_RE = /^\s*(\*|\[[xX]\])?\s*([A-Da-d])[\)\.\:\-]\s*(.+)$/;
const BULLET_OPTION_RE = /^\s*[-\u2022]\s*(\*|\[[xX]\])?\s*(.+)$/;
const QUESTION_PREFIX_RE = /^\s*(?:(?:pregunta|p)\s*\d+\s*[:\.\)\-]\s*|\d+\s*[\.\)\-]\s*)/i;

export function normalizeQuizText(value: string): string {
  return value.normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
}

export function quizQuestionKey(question: string, options: string[]): string {
  const normalizedQuestion = normalizeQuizText(question);
  const normalizedOptions = options.map(normalizeQuizText).sort();
  return JSON.stringify([normalizedQuestion, normalizedOptions]);
}

export function hasInvalidQuizChars(value: string): boolean {
  for (const char of Array.from(value)) {
    const code = char.charCodeAt(0);
    if (
      (code < 32 && char !== "\t" && char !== "\n" && char !== "\r")
      || (code >= 0x7f && code <= 0x9f)
      || (char.length === 1 && code >= 0xd800 && code <= 0xdfff)
    ) {
      return true;
    }
  }
  return false;
}

export function validateQuizTitle(title: string): string | undefined {
  const trimmed = title.trim();
  if (!trimmed) return "Introduce el título del examen.";
  if (hasInvalidQuizChars(trimmed)) return "El título contiene caracteres no válidos.";
  if (Array.from(trimmed).length > MAX_QUIZ_TITLE_LENGTH) {
    return "El título admite hasta 300 caracteres.";
  }
}

export function validateQuizImportRow(row: QuizImportRow): string | undefined {
  if (row.formatError) return row.formatError;
  const question = row.question.trim();
  const options = row.options.map((item) => item.trim());
  const explanation = row.explanation.trim();

  if (
    hasInvalidQuizChars(row.question)
    || row.options.some(hasInvalidQuizChars)
    || hasInvalidQuizChars(row.explanation)
  ) {
    return "La pregunta contiene caracteres no válidos.";
  }
  if (!question) return "Completa el enunciado de la pregunta.";
  if (Array.from(question).length > MAX_QUIZ_QUESTION_LENGTH) {
    return "El enunciado admite hasta 2.000 caracteres.";
  }
  if (options.length < 2 || options.length > 4) {
    return "Cada pregunta debe tener entre 2 y 4 opciones.";
  }
  if (options.some((option) => !option)) {
    return "Completa todas las opciones de la pregunta.";
  }
  if (options.some((option) => Array.from(option).length > MAX_QUIZ_OPTION_LENGTH)) {
    return "Cada opción admite hasta 500 caracteres.";
  }
  const uniqueOptions = new Set(options.map(normalizeQuizText));
  if (uniqueOptions.size !== options.length) {
    return "Las opciones de la pregunta deben ser distintas.";
  }
  if (!Number.isInteger(row.answer) || row.answer < 0 || row.answer >= options.length) {
    return "Selecciona la respuesta correcta.";
  }
  if (Array.from(explanation).length > MAX_QUIZ_EXPLANATION_LENGTH) {
    return "La explicación admite hasta 4.000 caracteres.";
  }
}

export function toManualQuizQuestion(row: QuizImportRow): QuizQuestion {
  const explanation = row.explanation.trim();
  return {
    question: row.question.trim(),
    options: row.options.map((item) => item.trim()),
    answer: row.answer,
    explanation: explanation || null,
  };
}

function findPropertyCaseInsensitive(
  record: Record<string, unknown>,
  keys: string[],
): { found: boolean; value: unknown } {
  const entries = Object.entries(record);
  for (const key of keys) {
    const match = entries.find(([candidate]) => candidate.trim().toLowerCase() === key);
    if (match) return { found: true, value: match[1] };
  }
  return { found: false, value: undefined };
}

function resolveAnswerToken(
  raw: unknown,
  options: string[],
  optionsBySlot: (string | null)[] | null,
  zeroBasedNumeric: boolean,
): number {
  if (typeof raw === "number") {
    if (!Number.isInteger(raw)) return -1;
    if (zeroBasedNumeric) {
      return raw >= 0 && raw < options.length ? raw : -1;
    }
    const idx = raw - 1;
    return idx >= 0 && idx < options.length ? idx : -1;
  }
  if (typeof raw !== "string") return -1;

  const trimmed = raw.trim();
  if (!trimmed) return -1;

  // Match option letter A-D (optionally followed by ) or .)
  const letterMatch = trimmed.match(/^(?:opci[oó]n\s+|option\s+)?([A-Da-d])[\)\.\:]?$/i);
  if (letterMatch) {
    const slot = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
    if (optionsBySlot) {
      if (slot < 0 || slot >= optionsBySlot.length || optionsBySlot[slot] === null) return -1;
      let compactIndex = 0;
      for (let i = 0; i < slot; i++) {
        if (optionsBySlot[i] !== null) compactIndex++;
      }
      return compactIndex;
    }
    return slot >= 0 && slot < options.length ? slot : -1;
  }

  // Match numeric string (1..4 in text/CSV, 0..3 or 1..4 in JSON)
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (zeroBasedNumeric && num >= 0 && num < options.length) return num;
    if (!zeroBasedNumeric && num >= 1 && num <= options.length) return num - 1;
    return -1;
  }

  // Match exact normalized option text
  const normalized = normalizeQuizText(trimmed);
  const exactIndex = options.findIndex((option) => normalizeQuizText(option) === normalized);
  return exactIndex;
}

function readCsvMatrix(
  text: string,
  separator: CardSeparator,
): { line: number; fields: string[]; malformed: boolean }[] {
  const rows: { line: number; fields: string[]; malformed: boolean }[] = [];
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
    rows.push({ line: startLine, fields, malformed });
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
      if (rows.length > MAX_QUIZ_PREVIEW_ITEMS + 1) return rows;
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

function looksLikeStructuredQuizText(text: string): boolean {
  const lines = text.split("\n");
  let letterOptionCount = 0;
  for (const line of lines) {
    if (LETTER_OPTION_RE.test(line)) letterOptionCount++;
  }
  return letterOptionCount >= 2;
}

function parseJsonQuiz(text: string): QuizImportPreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("El JSON no es válido. Revisa comas, llaves o comillas.");
  }

  let items: unknown[] | null = null;
  let suggestedTitle: string | undefined;

  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (parsed && typeof parsed === "object") {
    const record = parsed as Record<string, unknown>;
    const titleProp = findPropertyCaseInsensitive(record, JSON_TITLE_KEYS);
    if (titleProp.found && typeof titleProp.value === "string" && titleProp.value.trim()) {
      suggestedTitle = titleProp.value.trim();
    }
    for (const key of JSON_COLLECTION_KEYS) {
      const match = Object.entries(record).find(([candidate]) => candidate.trim().toLowerCase() === key);
      if (match && Array.isArray(match[1])) {
        items = match[1];
        break;
      }
    }
    if (!items) {
      throw new Error("El JSON debe ser una lista de preguntas o un objeto con la propiedad «questions» o «preguntas».");
    }
  } else {
    throw new Error("El JSON debe contener una lista de preguntas.");
  }

  if (!items.length) {
    throw new Error("El JSON no contiene ninguna pregunta.");
  }
  if (items.length > MAX_QUIZ_PREVIEW_ITEMS) {
    throw new Error("El archivo tiene más de 200 preguntas. Divídelo para revisar e importar hasta 50 preguntas por examen.");
  }

  const rows: QuizImportRow[] = items.map((entry, index) => {
    const line = index + 1;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      return {
        line,
        question: "",
        options: ["", ""],
        answer: -1,
        explanation: "",
        formatError: "Esta entrada no tiene un formato de pregunta válido.",
        excluded: false,
      };
    }

    const record = entry as Record<string, unknown>;
    const questionProp = findPropertyCaseInsensitive(record, JSON_QUESTION_KEYS);
    const optionsProp = findPropertyCaseInsensitive(record, JSON_OPTIONS_KEYS);
    const answerProp = findPropertyCaseInsensitive(record, JSON_ANSWER_KEYS);
    const explanationProp = findPropertyCaseInsensitive(record, JSON_EXPLANATION_KEYS);

    let formatError: string | undefined;
    if (questionProp.found && typeof questionProp.value !== "string") {
      formatError = "El enunciado debe ser texto.";
    }
    const question = typeof questionProp.value === "string" ? questionProp.value : "";

    let options: string[] = [];
    let optionsBySlot: (string | null)[] | null = null;

    if (optionsProp.found) {
      if (!Array.isArray(optionsProp.value)) {
        formatError = formatError ?? "Las opciones deben ser una lista de texto.";
        options = ["", ""];
      } else {
        if (optionsProp.value.length > 4) {
          formatError = formatError ?? "Cada pregunta admite entre 2 y 4 opciones.";
        }
        const sliced = optionsProp.value.slice(0, 4);
        if (sliced.some((item) => typeof item !== "string")) {
          formatError = formatError ?? "Todas las opciones deben ser texto.";
        }
        options = sliced.map((item) => (typeof item === "string" ? item : ""));
      }
    } else {
      const slotValues = OPTION_KEY_GROUPS.map((group) => {
        const prop = findPropertyCaseInsensitive(record, group);
        if (!prop.found || prop.value === null || prop.value === undefined) return null;
        if (typeof prop.value !== "string") {
          formatError = formatError ?? "Todas las opciones deben ser texto.";
          return "";
        }
        return prop.value.trim() ? prop.value : null;
      });
      optionsBySlot = slotValues;
      options = slotValues.filter((item): item is string => item !== null);
    }

    while (options.length < 2) options.push("");

    const answer = answerProp.found
      ? resolveAnswerToken(answerProp.value, options, optionsBySlot, true)
      : -1;

    let explanation = "";
    if (explanationProp.found && explanationProp.value !== null && explanationProp.value !== undefined) {
      if (typeof explanationProp.value !== "string") {
        formatError = formatError ?? "La explicación debe ser texto.";
      } else {
        explanation = explanationProp.value;
      }
    }

    return {
      line,
      question,
      options,
      answer,
      explanation,
      formatError,
      excluded: false,
    };
  });

  return { rows, format: "json", suggestedTitle };
}

type CsvHeaderMap = {
  question: number;
  options: number[];
  answer: number;
  explanation?: number;
};

function detectCsvHeaderMap(fields: string[]): CsvHeaderMap | null {
  const normalized = fields.map((field) => field.trim().toLowerCase());
  const questionIdx = normalized.findIndex((col) => JSON_QUESTION_KEYS.includes(col));
  const answerIdx = normalized.findIndex((col) => JSON_ANSWER_KEYS.includes(col));
  const explanationIdx = normalized.findIndex((col) => JSON_EXPLANATION_KEYS.includes(col));

  const optionIndices: number[] = [];
  for (const group of OPTION_KEY_GROUPS) {
    const idx = normalized.findIndex((col) => group.includes(col) || col === `opción ${group[group.length - 1]}` || col === `opcion ${group[group.length - 1]}` || col === `option ${group[group.length - 1]}`);
    if (idx !== -1 && !optionIndices.includes(idx)) {
      optionIndices.push(idx);
    }
  }

  if (questionIdx !== -1 && optionIndices.length >= 2 && answerIdx !== -1) {
    return {
      question: questionIdx,
      options: optionIndices.slice(0, 4),
      answer: answerIdx,
      explanation: explanationIdx !== -1 ? explanationIdx : undefined,
    };
  }
  return null;
}

function parseCsvRowToQuiz(
  raw: { line: number; fields: string[]; malformed: boolean },
  headerMap: CsvHeaderMap | null,
): QuizImportRow {
  if (raw.malformed) {
    return {
      line: raw.line,
      question: raw.fields[0] ?? "",
      options: [raw.fields[1] ?? "", raw.fields[2] ?? ""],
      answer: -1,
      explanation: "",
      formatError: "Revisa las comillas de esta fila.",
      excluded: false,
    };
  }

  if (headerMap) {
    const question = raw.fields[headerMap.question] ?? "";
    const slotValues = headerMap.options.map((idx) => {
      const value = raw.fields[idx] ?? "";
      return value.trim() ? value : null;
    });
    const compactOptions = slotValues.filter((item): item is string => item !== null);
    const options = compactOptions.length >= 2 ? compactOptions : [raw.fields[headerMap.options[0]] ?? "", raw.fields[headerMap.options[1]] ?? ""];
    const answerRaw = raw.fields[headerMap.answer] ?? "";
    const answer = resolveAnswerToken(answerRaw, options, compactOptions.length >= 2 ? slotValues : null, false);
    const explanation = headerMap.explanation !== undefined ? (raw.fields[headerMap.explanation] ?? "") : "";
    return {
      line: raw.line,
      question,
      options,
      answer,
      explanation,
      excluded: false,
    };
  }

  // Positional layout: question, optA, optB, [optC], [optD], answer, [explanation]
  const fields = raw.fields;
  if (fields.length < 4) {
    return {
      line: raw.line,
      question: fields[0] ?? "",
      options: [fields[1] ?? "", fields[2] ?? ""],
      answer: -1,
      explanation: "",
      formatError: "La fila necesita al menos enunciado, 2 opciones y la respuesta correcta.",
      excluded: false,
    };
  }
  if (fields.length > 7) {
    return {
      line: raw.line,
      question: fields[0] ?? "",
      options: [fields[1] ?? "", fields[2] ?? "", fields[3] ?? "", fields[4] ?? ""],
      answer: -1,
      explanation: "",
      formatError: "La fila tiene demasiadas columnas (máximo 4 opciones, respuesta y explicación).",
      excluded: false,
    };
  }

  const question = fields[0];
  let optionFields: string[];
  let answerField: string;
  let explanation = "";

  if (fields.length === 4) {
    optionFields = fields.slice(1, 3);
    answerField = fields[3];
  } else if (fields.length === 7) {
    optionFields = fields.slice(1, 5);
    answerField = fields[5];
    explanation = fields[6];
  } else {
    // 5 or 6 columns: check whether last column is answer or explanation
    const candidateOptionsLast = fields.slice(1, fields.length - 1);
    const candidateSlotsLast = candidateOptionsLast.map((val) => (val.trim() ? val : null));
    const compactLast = candidateSlotsLast.filter((val): val is string => val !== null);
    const lastResolves = compactLast.length >= 2
      && resolveAnswerToken(fields[fields.length - 1], compactLast, candidateSlotsLast, false) !== -1;

    const candidateOptionsPrev = fields.slice(1, fields.length - 2);
    const candidateSlotsPrev = candidateOptionsPrev.map((val) => (val.trim() ? val : null));
    const compactPrev = candidateSlotsPrev.filter((val): val is string => val !== null);
    const prevResolves = compactPrev.length >= 2
      && resolveAnswerToken(fields[fields.length - 2], compactPrev, candidateSlotsPrev, false) !== -1;

    if (!lastResolves && prevResolves) {
      optionFields = candidateOptionsPrev;
      answerField = fields[fields.length - 2];
      explanation = fields[fields.length - 1];
    } else {
      optionFields = candidateOptionsLast;
      answerField = fields[fields.length - 1];
    }
  }

  const slotValues = optionFields.map((val) => (val.trim() ? val : null));
  const compactOptions = slotValues.filter((val): val is string => val !== null);
  const options = compactOptions.length >= 2 ? compactOptions : optionFields.slice(0, Math.max(2, optionFields.length));
  const answer = resolveAnswerToken(answerField, options, compactOptions.length >= 2 ? slotValues : null, false);

  return {
    line: raw.line,
    question,
    options,
    answer,
    explanation,
    excluded: false,
  };
}

function parseCsvQuiz(
  text: string,
  separator: CardSeparator | "auto",
  header: QuizHeaderMode,
): QuizImportPreview {
  if (separator === "auto") {
    const candidates = CARD_SEPARATORS.filter((candidate) =>
      readCsvMatrix(text, candidate).some((row) => !row.malformed && row.fields.length >= 4 && row.fields.length <= 7),
    );
    if (candidates.length !== 1) {
      throw new Error(
        candidates.length
          ? "Se han encontrado varios separadores posibles. Elige uno para revisar las preguntas."
          : "No se ha podido detectar el separador. Elige uno o cambia el formato.",
      );
    }
    separator = candidates[0];
  }

  const rawRows = readCsvMatrix(text, separator).filter((row) =>
    row.fields.some((field) => field.trim()),
  );
  if (!rawRows.length) {
    throw new Error("No se encontraron filas con preguntas.");
  }
  if (rawRows.length > MAX_QUIZ_PREVIEW_ITEMS + 1) {
    throw new Error("El archivo tiene más de 200 preguntas. Divídelo para revisar e importar hasta 50 preguntas por examen.");
  }

  const first = rawRows[0];
  const detectedMap = !first.malformed ? detectCsvHeaderMap(first.fields) : null;
  const hasHeader = header === "yes" || (header === "auto" && detectedMap !== null);
  if (header === "yes" && (first.malformed || first.fields.length < 4)) {
    throw new Error("La cabecera debe tener al menos cuatro columnas. Revisa el separador o elige «Sin cabecera».");
  }

  const dataRows = hasHeader ? rawRows.slice(1) : rawRows;
  if (!dataRows.length) {
    throw new Error("El archivo solo contiene la cabecera. Añade alguna pregunta.");
  }
  if (dataRows.length > MAX_QUIZ_PREVIEW_ITEMS) {
    throw new Error("El archivo tiene más de 200 preguntas. Divídelo para revisar e importar hasta 50 preguntas por examen.");
  }

  return {
    rows: dataRows.map((row) => parseCsvRowToQuiz(row, hasHeader ? detectedMap : null)),
    format: "csv",
    separator,
    headerLine: hasHeader ? first.line : undefined,
  };
}

function parseStructuredTextQuiz(text: string): QuizImportPreview {
  const lines = text.split("\n");
  const blocks: { startLine: number; lines: string[] }[] = [];
  let current: { startLine: number; lines: string[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) {
      if (current) {
        blocks.push(current);
        current = null;
      }
      continue;
    }
    if (!current) {
      current = { startLine: i + 1, lines: [line] };
    } else {
      current.lines.push(line);
    }
  }
  if (current) blocks.push(current);

  if (!blocks.length) {
    throw new Error("Pega preguntas con sus opciones separadas por líneas en blanco.");
  }
  if (blocks.length > MAX_QUIZ_PREVIEW_ITEMS) {
    throw new Error("El texto tiene más de 200 preguntas. Divídelo para revisar e importar hasta 50 preguntas por examen.");
  }

  const rows: QuizImportRow[] = blocks.map((block) => {
    const questionLines: string[] = [];
    const options: string[] = [];
    const markedAnswers: number[] = [];
    let explicitAnswer: string | null = null;
    let explanation = "";
    let formatError: string | undefined;
    let seenOption = false;

    for (const rawLine of block.lines) {
      const answerMatch = rawLine.match(ANSWER_LINE_RE);
      if (answerMatch) {
        explicitAnswer = answerMatch[1].trim();
        continue;
      }

      const explanationMatch = rawLine.match(EXPLANATION_LINE_RE);
      if (explanationMatch) {
        explanation = explanation
          ? `${explanation}\n${explanationMatch[1].trim()}`
          : explanationMatch[1].trim();
        continue;
      }

      const letterMatch = rawLine.match(LETTER_OPTION_RE);
      if (letterMatch) {
        seenOption = true;
        let textValue = letterMatch[3].trim();
        let isCorrect = Boolean(letterMatch[1]);
        if (/\s*\*$/.test(textValue)) {
          isCorrect = true;
          textValue = textValue.replace(/\s*\*$/, "").trim();
        }
        if (options.length < 4) {
          if (isCorrect) markedAnswers.push(options.length);
          options.push(textValue);
        } else {
          formatError = "Cada pregunta admite entre 2 y 4 opciones.";
        }
        continue;
      }

      const bulletMatch = seenOption ? rawLine.match(BULLET_OPTION_RE) : rawLine.match(BULLET_OPTION_RE);
      if (bulletMatch && (questionLines.length > 0 || seenOption)) {
        seenOption = true;
        let textValue = bulletMatch[2].trim();
        let isCorrect = Boolean(bulletMatch[1]);
        if (/\s*\*$/.test(textValue)) {
          isCorrect = true;
          textValue = textValue.replace(/\s*\*$/, "").trim();
        }
        if (options.length < 4) {
          if (isCorrect) markedAnswers.push(options.length);
          options.push(textValue);
        } else {
          formatError = "Cada pregunta admite entre 2 y 4 opciones.";
        }
        continue;
      }

      if (!seenOption) {
        questionLines.push(rawLine.trim());
      } else {
        // Continuation line for explanation if already present, or last option
        if (explanation) {
          explanation = `${explanation}\n${rawLine.trim()}`;
        } else if (options.length > 0) {
          options[options.length - 1] = `${options[options.length - 1]} ${rawLine.trim()}`.trim();
        }
      }
    }

    const rawQuestion = questionLines.join(" ").trim();
    const question = rawQuestion.replace(QUESTION_PREFIX_RE, "").trim();

    if (markedAnswers.length > 1) {
      formatError = formatError ?? "Solo puede haber una respuesta correcta por pregunta.";
    }

    while (options.length < 2) options.push("");

    let answer = -1;
    if (markedAnswers.length === 1) {
      answer = markedAnswers[0];
    } else if (explicitAnswer !== null) {
      answer = resolveAnswerToken(explicitAnswer, options, null, false);
    }

    return {
      line: block.startLine,
      question,
      options,
      answer,
      explanation,
      formatError,
      excluded: false,
    };
  });

  return { rows, format: "text" };
}

export function previewQuizImport(
  source: string,
  format: QuizImportFormat = "auto",
  separator: CardSeparator | "auto" = "auto",
  header: QuizHeaderMode = "auto",
): QuizImportPreview {
  if (new TextEncoder().encode(source).length > MAX_IMPORT_BYTES) {
    throw new Error("El texto supera el límite de 3 MB.");
  }
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) {
    throw new Error("Selecciona un archivo o pega las preguntas del examen.");
  }

  const trimmed = text.trim();
  const resolved: ResolvedQuizImportFormat =
    format !== "auto"
      ? format
      : trimmed.startsWith("[") || trimmed.startsWith("{")
        ? "json"
        : separator !== "auto"
          ? "csv"
          : looksLikeStructuredQuizText(text)
            ? "text"
            : "csv";

  if (resolved === "json") return parseJsonQuiz(text);
  if (resolved === "text") return parseStructuredTextQuiz(text);
  return parseCsvQuiz(text, separator, header);
}
