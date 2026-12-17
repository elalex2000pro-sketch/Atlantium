const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { test } = require("node:test");

function loadTsModule(relativePath, localRequires = {}) {
  const source = fs.readFileSync(path.join(__dirname, relativePath), "utf8");
  const exported = {};
  const moduleObj = { exports: exported };
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const runner = vm.runInThisContext(`(function(exports, module, require) {\n${transpiled}\n})`);
  runner(exported, moduleObj, (specifier) => {
    if (specifier in localRequires) return localRequires[specifier];
    throw new Error(`Unexpected require: ${specifier}`);
  });
  return moduleObj.exports;
}

const flashcardParser = loadTsModule("../src/components/review/flashcard-import-parser.ts");
const quizParser = loadTsModule("../src/components/review/quiz-import-parser.ts", {
  "./flashcard-import-parser": flashcardParser,
});

// ---------------------------------------------------------------------------
// Tarjetas de estudio (CSV/TXT + JSON)
// ---------------------------------------------------------------------------

test("flashcards: CSV mantiene compatibilidad con BOM, comillas, multilínea y cabecera", () => {
  const csv = '\uFEFFPregunta,Respuesta\r\n"¿Qué es el ñandú?","Ave, ""avestruz"""\r\n"Doble","Línea 1\r\nLínea 2"';
  const result = flashcardParser.previewImport(csv, "auto", "auto");
  assert.equal(result.format, "csv");
  assert.equal(result.separator, ",");
  assert.equal(result.headerLine, 1);
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].front, "¿Qué es el ñandú?");
  assert.equal(result.rows[0].back, 'Ave, "avestruz"');
  assert.equal(result.rows[1].back, "Línea 1\nLínea 2");
});

test("flashcards: JSON admite lista de objetos, claves en español, envoltorio y tuplas", () => {
  const wrapped = JSON.stringify({
    tarjetas: [
      { pregunta: "Mitocondria", respuesta: "Produce ATP" },
      { front: "Ribosoma", back: "Sintetiza proteínas" },
      ["Cloroplasto", "Realiza la fotosíntesis"],
    ],
  });
  const result = flashcardParser.previewImport(wrapped, "auto", "auto");
  assert.equal(result.format, "json");
  assert.equal(result.rows.length, 3);
  assert.deepEqual(
    result.rows.map((r) => [r.front, r.back, r.formatError]),
    [
      ["Mitocondria", "Produce ATP", undefined],
      ["Ribosoma", "Sintetiza proteínas", undefined],
      ["Cloroplasto", "Realiza la fotosíntesis", undefined],
    ],
  );
});

test("flashcards: JSON detecta sintaxis inválida y entradas malformadas sin perder el lote", () => {
  assert.throws(
    () => flashcardParser.previewImport("{ inválido", "auto", "auto"),
    /El JSON no es válido/,
  );

  const mixed = JSON.stringify([
    { front: "Válida", back: "Correcta" },
    { front: 123, back: "No texto" },
    ["Solo una columna"],
    null,
  ]);
  const result = flashcardParser.previewImport(mixed, "auto", "auto", "json");
  assert.equal(result.rows.length, 4);
  assert.equal(flashcardParser.validateImportRow(result.rows[0]), undefined);
  assert.match(flashcardParser.validateImportRow(result.rows[1]), /deben ser texto/);
  assert.match(flashcardParser.validateImportRow(result.rows[2]), /exactamente pregunta y respuesta/);
  assert.match(flashcardParser.validateImportRow(result.rows[3]), /formato de tarjeta válido/);
});

// ---------------------------------------------------------------------------
// Preguntas de examen (Texto estructurado, CSV/TSV, JSON)
// ---------------------------------------------------------------------------

test("quiz: texto estructurado detecta asterisco, Respuesta y Explicación", () => {
  const input = [
    "1. ¿Cuál es la capital de Francia?",
    "A) Madrid",
    "*B) París",
    "C) Roma",
    "Explicación: París es capital desde el siglo X.",
    "",
    "2. ¿Qué orgánulo genera energía?",
    "a) Ribosoma",
    "b) Mitocondria",
    "c) Vacuola",
    "Respuesta: B",
  ].join("\n");

  const result = quizParser.previewQuizImport(input, "auto", "auto", "auto");
  assert.equal(result.format, "text");
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].question, "¿Cuál es la capital de Francia?");
  assert.deepEqual(result.rows[0].options, ["Madrid", "París", "Roma"]);
  assert.equal(result.rows[0].answer, 1);
  assert.equal(result.rows[0].explanation, "París es capital desde el siglo X.");
  assert.equal(quizParser.validateQuizImportRow(result.rows[0]), undefined);

  assert.equal(result.rows[1].question, "¿Qué orgánulo genera energía?");
  assert.equal(result.rows[1].answer, 1);
  assert.equal(quizParser.validateQuizImportRow(result.rows[1]), undefined);
});

test("quiz: texto estructurado marca errores de múltiples respuestas o más de 4 opciones", () => {
  const input = [
    "¿Pregunta con dos marcadas?",
    "*A) Uno",
    "*B) Dos",
    "",
    "¿Demasiadas opciones?",
    "A) 1",
    "B) 2",
    "C) 3",
    "D) 4",
    "A) 5",
    "Respuesta: A",
  ].join("\n");

  const result = quizParser.previewQuizImport(input, "text");
  assert.match(quizParser.validateQuizImportRow(result.rows[0]), /una respuesta correcta/);
  assert.match(quizParser.validateQuizImportRow(result.rows[1]), /entre 2 y 4 opciones/);
});

test("quiz: CSV con cabecera soporta preguntas de 2 y 4 opciones y explicación opcional", () => {
  const csv = [
    "Pregunta;A;B;C;D;Correcta;Explicación",
    '"¿Agua en estado sólido?";Hielo;Vapor;Nube;Lluvia;A;"Por debajo de 0 °C"',
    "¿La Tierra es plana?;Verdadero;Falso;;;B;Es un geoide",
  ].join("\n");

  const result = quizParser.previewQuizImport(csv, "auto", "auto", "auto");
  assert.equal(result.format, "csv");
  assert.equal(result.separator, ";");
  assert.equal(result.headerLine, 1);
  assert.equal(result.rows.length, 2);

  assert.deepEqual(result.rows[0].options, ["Hielo", "Vapor", "Nube", "Lluvia"]);
  assert.equal(result.rows[0].answer, 0);
  assert.equal(result.rows[0].explanation, "Por debajo de 0 °C");
  assert.equal(quizParser.validateQuizImportRow(result.rows[0]), undefined);

  assert.deepEqual(result.rows[1].options, ["Verdadero", "Falso"]);
  assert.equal(result.rows[1].answer, 1);
  assert.equal(result.rows[1].explanation, "Es un geoide");
  assert.equal(quizParser.validateQuizImportRow(result.rows[1]), undefined);
});

test("quiz: JSON soporta envoltorio con título, claves en español y opciones individuales", () => {
  const json = JSON.stringify({
    titulo: "Biología Tema 1",
    preguntas: [
      {
        enunciado: "¿Dónde está el ADN?",
        opciones: ["Núcleo", "Pared celular", "Vacuola"],
        correcta: "A",
        explicacion: "En células eucariotas se guarda en el núcleo.",
      },
      {
        question: "¿Qué gas absorbemos al respirar?",
        a: "Nitrógeno",
        b: "Oxígeno",
        answer: "Oxígeno",
      },
    ],
  });

  const result = quizParser.previewQuizImport(json, "auto");
  assert.equal(result.format, "json");
  assert.equal(result.suggestedTitle, "Biología Tema 1");
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].answer, 0);
  assert.equal(quizParser.validateQuizImportRow(result.rows[0]), undefined);
  assert.deepEqual(result.rows[1].options, ["Nitrógeno", "Oxígeno"]);
  assert.equal(result.rows[1].answer, 1);
  assert.equal(quizParser.validateQuizImportRow(result.rows[1]), undefined);
});

test("quiz: validación rechaza opciones duplicadas normalizadas y genera clave de duplicado independiente del orden", () => {
  const duplicateOptionsRow = {
    line: 1,
    question: "¿Qué número es par?",
    options: ["  Dos ", "dos"],
    answer: 0,
    explanation: "",
    excluded: false,
  };
  assert.match(quizParser.validateQuizImportRow(duplicateOptionsRow), /deben ser distintas/);

  const keyA = quizParser.quizQuestionKey("¿Capital de España?", ["Madrid", "Barcelona"]);
  const keyB = quizParser.quizQuestionKey("  ¿capital  de españa? ", ["barcelona", "MADRID"]);
  assert.equal(keyA, keyB);

  const manual = quizParser.toManualQuizQuestion({
    line: 2,
    question: "  ¿2 + 2?  ",
    options: [" 3 ", " 4 "],
    answer: 1,
    explanation: "  Suma básica ",
    excluded: false,
  });
  assert.deepEqual(manual, {
    question: "¿2 + 2?",
    options: ["3", "4"],
    answer: 1,
    explanation: "Suma básica",
  });
});
