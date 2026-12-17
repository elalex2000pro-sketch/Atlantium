const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { test } = require("node:test");

function loadTsModule(filePath, mocks = {}) {
  const source = fs.readFileSync(filePath, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  const requireFn = (id) => {
    if (id in mocks) return mocks[id];
    throw new Error(`Unexpected require: ${id}`);
  };
  vm.runInNewContext(compiled, { exports: mod.exports, module: mod, require: requireFn });
  return mod.exports;
}

const studyRounds = loadTsModule(path.join(__dirname, "../src/lib/study-game-rounds.ts"));
const generator = loadTsModule(path.join(__dirname, "../src/lib/rule-question-generator.ts"), {
  "@/lib/study-game-rounds": studyRounds,
});

const {
  extractFactsFromNotes,
  factsFromFlashcards,
  generateRuleBasedFlashcards,
  generateRuleBasedQuestions,
} = generator;

test("extractFactsFromNotes extrae encabezados, pares, oraciones, fechas y P/R sin confundir URLs", () => {
  const notes = [
    "# Biología celular",
    "- Mitocondria: produce ATP mediante la respiración celular.",
    "- Ribosoma — sintetiza proteínas esenciales.",
    "El cloroplasto realiza la fotosíntesis en las células vegetales.",
    "La ósmosis es el paso de agua por una membrana semipermeable.",
    "",
    "# Historia",
    "- Revolución Francesa",
    "- Declaración de Derechos",
    "En 1789 comenzó la Revolución Francesa en París.",
    "P: ¿Qué es la homeostasis?",
    "R: Equilibrio interno del organismo.",
    "Recurso en https://example.org/recurso publicado a las 10:30.",
  ].join("\n");

  const facts = extractFactsFromNotes(notes);
  assert.ok(facts.some((f) => f.concept === "Mitocondria" && f.topic === "Biología celular" && f.rule === "definition_pair"));
  assert.ok(facts.some((f) => f.concept === "Ribosoma" && f.definition.includes("sintetiza proteínas")));
  assert.ok(facts.some((f) => f.concept === "Cloroplasto" && f.rule === "natural_definition"));
  assert.ok(facts.some((f) => f.concept === "Ósmosis" && f.rule === "natural_definition"));
  assert.ok(facts.some((f) => f.concept === "Historia" && f.rule === "heading_list" && f.definition.includes("Revolución Francesa")));
  assert.ok(facts.some((f) => f.definition === "1789" && f.rule === "date_event"));
  assert.ok(facts.some((f) => f.concept === "¿Qué es la homeostasis?" && f.rule === "qa_pair"));
  assert.ok(!facts.some((f) => f.concept.includes("https") || f.concept === "10"));
});

test("generateRuleBasedQuestions genera múltiples formatos, distractores válidos y fechas cercanas en Difícil", () => {
  const notes = [
    "Mitocondria: orgánulo celular que produce energía ATP.",
    "Ribosoma: orgánulo celular que sintetiza proteínas.",
    "Cloroplasto: orgánulo vegetal que realiza la fotosíntesis.",
    "Núcleo: centro que almacena el material genético.",
    "En 1789 comenzó la Revolución Francesa.",
    "En 1945 terminó la Segunda Guerra Mundial.",
  ].join("\n");

  const facts = extractFactsFromNotes(notes);
  const { questions, summary } = generateRuleBasedQuestions({
    facts,
    types: ["multiple_choice", "reverse_choice", "true_false", "cloze_choice"],
    difficulty: "hard",
    maxQuestions: 12,
  });

  assert.ok(questions.length >= 6);
  assert.ok(summary.factCount >= 6);
  const generatedTypes = new Set(questions.map((q) => q.questionType));
  assert.ok(generatedTypes.has("multiple_choice"));
  assert.ok(generatedTypes.has("true_false"));

  for (const q of questions) {
    assert.ok(q.question.trim().length > 0);
    assert.ok(q.options.length >= 2 && q.options.length <= 4);
    assert.equal(new Set(q.options.map((o) => o.trim().toLowerCase())).size, q.options.length);
    assert.ok(q.answer >= 0 && q.answer < q.options.length);
    assert.ok(q.explanation && q.explanation.length > 0);
  }

  const dateQ = questions.find((q) => q.rule === "date_event" && q.questionType === "multiple_choice");
  if (dateQ) {
    const correctYear = Number(dateQ.options[dateQ.answer]);
    const numericDistractors = dateQ.options.filter((_, idx) => idx !== dateQ.answer).map(Number);
    assert.ok(numericDistractors.every((y) => Math.abs(y - correctYear) <= 10), "Hard date distractors stay within 10 years");
  }
});

test("factsFromFlashcards y generateRuleBasedFlashcards conservan datos y deduplican", () => {
  const cards = [
    { id: "1", front: "ADN", back: "Ácido desoxirribonucleico", notebook_id: "n1" },
    { id: "2", front: "ADN", back: "ácido desoxirribonucleico", notebook_id: "n1" },
    { id: "3", front: "ARN", back: "Ácido ribonucleico", notebook_id: "n1" },
  ];
  const cardFacts = factsFromFlashcards(cards);
  assert.equal(cardFacts.length, 2);

  const generated = generateRuleBasedFlashcards(
    "La fotosíntesis es el proceso mediante el cual las plantas generan glucosa.\nLa respiración celular produce ATP.\n# Partes\n- Membrana\n- Citoplasma",
    10,
  );
  assert.equal(generated.cards.length, 3);
  assert.ok(generated.cards.every((c) => c.front.length > 0 && c.back.length > 0));
});
