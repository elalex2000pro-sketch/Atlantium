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
  buildClozeRounds,
  buildMatchPairs,
  buildQuiz,
  buildRecall,
  buildTrueFalse,
  clozeAnswerKey,
  distractorSimilarity,
  prepareStudyGames,
  recallAnswerMatches,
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

test("buildAnswerHint, clozeAnswerKey y recallAnswerMatches preservan ñ, tildes y símbolos", () => {
  assert.equal(buildAnswerHint("C++"), "Empieza por «C» · 3 caracteres");
  assert.equal(buildAnswerHint("Ácido desoxirribonucleico"), "2 palabras · Á… d…");
  assert.notEqual(clozeAnswerKey("cañon"), clozeAnswerKey("cañón"));
  assert.equal(clozeAnswerKey("  C++  "), clozeAnswerKey("c++"));
  assert.equal(recallAnswerMatches("Almendra en contexto", "Almendra en contexto."), true);
  assert.equal(recallAnswerMatches("C++", "C++"), true);
  assert.equal(recallAnswerMatches("cañon", "cañón"), false);
});

test("buildMatchPairs y buildClozeRounds diferencian Fácil frente a Difícil", () => {
  const richMaterial = prepareStudyGames([
    card("1", "Célula A", "Orgánulo celular que produce energía rápida"),
    card("2", "Célula B", "Orgánulo celular que produce proteínas nuevas"),
    card("3", "Célula C", "Orgánulo celular que produce lípidos suaves"),
    card("4", "Volcán", "Abertura en la corteza terrestre con magma"),
    card("5", "Río", "Corriente natural de agua continua"),
    card("6", "Átomo", "Partícula elemental indivisible"),
  ]);

  const avgSim = (items) => {
    let sum = 0;
    let pairs = 0;
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        sum += distractorSimilarity(items[i].back, items[j].back);
        pairs++;
      }
    }
    return sum / Math.max(1, pairs);
  };

  let easySum = 0;
  let hardSum = 0;
  for (let run = 0; run < 10; run++) {
    easySum += avgSim(buildMatchPairs(richMaterial, 3, "easy"));
    hardSum += avgSim(buildMatchPairs(richMaterial, 3, "hard"));
  }
  assert.ok(hardSum > easySum, "Hard match should select closer definitions on average");

  const easyCloze = buildClozeRounds(richMaterial, 2, "easy");
  const hardCloze = buildClozeRounds(richMaterial, 2, "hard");
  assert.equal(easyCloze.length, 2);
  assert.ok(easyCloze.every((r) => Array.isArray(r.choices) && r.choices.includes(r.answer)));
  assert.ok(hardCloze.every((r) => r.choices === undefined));
});
