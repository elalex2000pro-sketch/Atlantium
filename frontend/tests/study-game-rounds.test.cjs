const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { test } = require("node:test");

const source = fs.readFileSync(
  path.join(__dirname, "../src/lib/study-game-rounds.ts"),
  "utf8",
);
const exported = {};
vm.runInNewContext(
  ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText,
  { exports: exported },
);

const {
  buildAnswerHint,
  buildQuiz,
  buildRecall,
  buildTrueFalse,
  clozeAnswerKey,
  prepareStudyGames,
} = exported;

const card = (id, front, back) => ({
  id,
  notebook_id: "nb-1",
  front,
  back,
  due_at: "2026-12-16T00:00:00Z",
  interval_days: 1,
  ease_factor: 2.5,
  repetitions: 0,
  created_at: "2026-12-16T00:00:00Z",
  updated_at: "2026-12-16T00:00:00Z",
});

const deck = [
  card("1", "Mitocondria", "Orgánulo celular que produce energía"),
  card("2", "Ribosoma", "Orgánulo celular que sintetiza proteínas"),
  card("3", "Cloroplasto", "Orgánulo vegetal que realiza la fotosíntesis"),
  card("4", "Núcleo", "Centro que guarda el material genético"),
  card("5", "Vacuola", "Bolsa"),
  card("6", "Lisosoma", "Vesícula con enzimas digestivas"),
];

test("prepareStudyGames incluye pools de trueFalse y recall sin perder compatibilidad", () => {
  const material = prepareStudyGames(deck);
  assert.equal(material.quiz.length, 6);
  assert.equal(material.match.length, 6);
  assert.equal(material.trueFalse.length, 6);
  assert.equal(material.recall.length, 6);
  assert.ok(material.recall.every((entry) => entry.reversible === true));

  const sharedBack = prepareStudyGames([
    card("a", "Pregunta 1", "Misma respuesta"),
    card("b", "Pregunta 2", "Misma respuesta"),
    card("c", "Pregunta 3", "Otra respuesta"),
  ]);
  assert.equal(sharedBack.match.length, 1);
  assert.equal(sharedBack.trueFalse.length, 3);
  assert.equal(sharedBack.recall.filter((entry) => entry.reversible).length, 1);
});

test("buildQuiz mantiene 4 opciones únicas y ajusta distractores según dificultad", () => {
  const material = prepareStudyGames(deck);
  for (const difficulty of ["easy", "normal", "hard"]) {
    const rounds = buildQuiz(material, 3, difficulty);
    assert.equal(rounds.length, 3);
    for (const round of rounds) {
      assert.equal(round.options.length, 4);
      assert.equal(new Set(round.options).size, 4);
      assert.equal(round.options[round.answer], round.card.back.trim());
    }
  }
});

test("buildTrueFalse equilibra verdadero/falso y nunca usa la respuesta correcta como falsa", () => {
  const material = prepareStudyGames(deck);
  const rounds = buildTrueFalse(material, 6, "hard");
  assert.equal(rounds.length, 6);
  const trues = rounds.filter((r) => r.isTrue).length;
  const falses = rounds.filter((r) => !r.isTrue).length;
  assert.equal(trues, 3);
  assert.equal(falses, 3);
  for (const round of rounds) {
    if (round.isTrue) {
      assert.equal(round.statement, round.card.back.trim());
    } else {
      assert.notEqual(round.statement, round.card.back.trim());
    }
  }
});

test("buildRecall invierte solo en Difícil cuando la respuesta es única y genera pistas", () => {
  const sharedBack = prepareStudyGames([
    card("a", "Concepto A", "Respuesta compartida"),
    card("b", "Concepto B", "Respuesta compartida"),
    card("c", "Concepto C", "Respuesta única"),
  ]);

  const easyRounds = buildRecall(sharedBack, 3, "easy");
  assert.ok(easyRounds.every((r) => r.reversed === false));
  assert.ok(easyRounds.every((r) => r.hint.length > 0));

  const hardRounds = buildRecall(sharedBack, 3, "hard");
  const reversed = hardRounds.filter((r) => r.reversed);
  assert.equal(reversed.length, 1);
  assert.equal(reversed[0].card.id, "c");
  assert.equal(reversed[0].prompt, "Respuesta única");
  assert.equal(reversed[0].answer, "Concepto C");
});

test("buildAnswerHint y clozeAnswerKey preservan ñ, tildes y símbolos", () => {
  assert.equal(buildAnswerHint("C++"), "Empieza por «C» · 3 caracteres");
  assert.equal(buildAnswerHint("Ácido desoxirribonucleico"), "2 palabras · Á… d…");
  assert.notEqual(clozeAnswerKey("cañon"), clozeAnswerKey("cañón"));
  assert.equal(clozeAnswerKey("  C++  "), clozeAnswerKey("c++"));
});
