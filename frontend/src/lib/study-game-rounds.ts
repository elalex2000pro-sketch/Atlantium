import type { Flashcard } from "@/lib/types";

const CLOZE_STOP_WORDS = new Set([
  "algunas", "algunos", "ante", "antes", "aquel", "aquella", "cada", "como",
  "con", "cual", "cuando", "cuya", "cuyo", "desde", "donde", "durante",
  "ella", "ellas", "ellos", "entre", "esta", "estas", "este", "estos",
  "hacia", "hasta", "luego", "mientras", "muchas", "muchos", "otras", "otros",
  "para", "pero", "porque", "segun", "sobre", "tambien", "tanto", "todas",
  "todos", "tras", "unas", "unos",
]);

export type StudyGameDifficulty = "easy" | "normal" | "hard";

export interface QuizRound {
  card: Flashcard;
  options: string[];
  answer: number;
}

export interface ClozeRound {
  card: Flashcard;
  prompt: string;
  answer: string;
  choices?: string[];
}

export interface TrueFalseRound {
  card: Flashcard;
  statement: string;
  isTrue: boolean;
}

export interface RecallRound {
  card: Flashcard;
  prompt: string;
  answer: string;
  reversed: boolean;
  hint: string;
}

export function shuffle<T>(items: readonly T[]): T[] {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const random = Math.floor(Math.random() * (index + 1));
    [next[index], next[random]] = [next[random], next[index]];
  }
  return next;
}

export function clozeAnswerKey(value: string): string {
  return value.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ");
}

export function recallAnswerMatches(input: string, expected: string): boolean {
  const stripTrailingPunct = (value: string) =>
    clozeAnswerKey(value).replace(/^[¿¡]+|[.,;:!?…]+$/gu, "").trim();
  return clozeAnswerKey(input) === clozeAnswerKey(expected) ||
    stripTrailingPunct(input) === stripTrailingPunct(expected);
}

function comparisonKey(value: string): string {
  // Fold Spanish vowel marks for duplicate detection while preserving ñ and symbols.
  return clozeAnswerKey(value)
    .normalize("NFD")
    .replace(/([aeiou])[\u0301\u0308]/gu, "$1")
    .normalize("NFC")
    .replace(/^[¿¡]+|[.!?]+$/gu, "")
    .trim();
}

function words(text: string) {
  return Array.from(text.matchAll(/\S+/gu), (match) => {
    const prefix = match[0].match(/^[¿¡“"«]+/u)?.[0].length ?? 0;
    const answer = match[0].slice(prefix).replace(/[.,;:!?“”"»]+$/gu, "");
    return { answer, start: match.index + prefix };
  });
}

function wordSet(value: string): Set<string> {
  return new Set(
    comparisonKey(value)
      .split(/\s+/u)
      .filter((token) => token.length >= 2),
  );
}

export function distractorSimilarity(target: string, candidate: string): number {
  const targetLen = Array.from(target.trim()).length;
  const candidateLen = Array.from(candidate.trim()).length;
  const maxLen = Math.max(1, targetLen, candidateLen);
  const lengthScore = 1 - Math.abs(targetLen - candidateLen) / maxLen;

  const targetWords = wordSet(target);
  const candidateWords = wordSet(candidate);
  let overlap = 0;
  for (const token of targetWords) {
    if (candidateWords.has(token)) overlap += 1;
  }
  const union = targetWords.size + candidateWords.size - overlap;
  const tokenScore = union > 0 ? overlap / union : 0;

  return lengthScore * 0.6 + tokenScore * 0.4;
}

function pickDistractors(
  pool: ReadonlyArray<{ key: string; text: string }>,
  excludeKey: string,
  targetText: string,
  count: number,
  difficulty: StudyGameDifficulty,
): string[] {
  const available = pool.filter(({ key }) => key !== excludeKey);
  if (available.length <= count) {
    return shuffle(available).map(({ text }) => text);
  }
  if (difficulty === "normal") {
    return shuffle(available).slice(0, count).map(({ text }) => text);
  }

  const scored = shuffle(available).map((entry) => ({
    text: entry.text,
    score: distractorSimilarity(targetText, entry.text),
  }));
  scored.sort((a, b) => (difficulty === "hard" ? b.score - a.score : a.score - b.score));
  return scored.slice(0, count).map(({ text }) => text);
}

export function buildAnswerHint(answer: string): string {
  const trimmed = answer.trim();
  const chars = Array.from(trimmed);
  if (!chars.length) return "";
  const first = chars[0];
  const tokens = trimmed.split(/\s+/u).filter(Boolean);
  if (tokens.length === 1) {
    return `Empieza por «${first}» · ${chars.length} ${chars.length === 1 ? "carácter" : "caracteres"}`;
  }
  const initials = tokens
    .slice(0, 4)
    .map((token) => `${Array.from(token)[0] ?? ""}…`)
    .join(" ");
  const suffix = tokens.length > 4 ? ` (+${tokens.length - 4})` : "";
  return `${tokens.length} palabras · ${initials}${suffix}`;
}

function prepareCloze(card: Flashcard): ClozeRound | null {
  if (card.back.includes("_____")) return null;
  const tokens = words(card.back);
  const keys = tokens.map(({ answer }) => comparisonKey(answer));
  if (keys.filter((key) => /[\p{L}\p{N}]/u.test(key)).length < 2) return null;

  const seen = new Set(words(card.front).map(({ answer }) => comparisonKey(answer)));
  const repeated = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) repeated.add(key);
    seen.add(key);
  }

  const token = tokens.find(({ answer }, index) =>
    !repeated.has(keys[index]) && !CLOZE_STOP_WORDS.has(keys[index]) &&
    (/\p{L}.*\p{L}.*\p{L}.*\p{L}/u.test(answer) ||
      (/\p{L}/u.test(answer) && /[+#\p{Sm}]/u.test(answer))),
  );
  if (!token) return null;
  const { answer, start } = token;
  const prompt = `${card.back.slice(0, start)}_____${card.back.slice(start + answer.length)}`;
  return { card, prompt, answer };
}

export function prepareStudyGames(cards: readonly Flashcard[]) {
  const byFront = new Map<string, { card: Flashcard; backKey: string } | null>();
  for (const card of cards) {
    const frontKey = comparisonKey(card.front);
    const backKey = comparisonKey(card.back);
    const meaningful = /[\p{L}\p{N}\p{S}%#]/u;
    if (!meaningful.test(frontKey) || !meaningful.test(backKey)) continue;
    const previous = byFront.get(frontKey);
    if (previous === undefined) {
      byFront.set(frontKey, { card, backKey });
    } else if (previous && previous.backKey !== backKey) {
      byFront.set(frontKey, null);
    }
  }

  const unique = Array.from(byFront.values()).filter((entry) => entry !== null);
  const answers = new Map<string, { text: string; count: number }>();
  const cloze: ClozeRound[] = [];
  for (const { card, backKey } of unique) {
    const previous = answers.get(backKey);
    if (previous) previous.count += 1;
    else answers.set(backKey, { text: card.back.trim(), count: 1 });
    const round = prepareCloze(card);
    if (round) cloze.push(round);
  }

  const quizAnswers = [...answers].map(([key, { text }]) => ({ key, text }));
  const uniqueBackEntries = unique.filter(({ backKey }) => answers.get(backKey)?.count === 1);

  return {
    quiz: answers.size >= 2 ? unique : [],
    quizAnswers,
    match: uniqueBackEntries.map(({ card }) => card),
    cloze,
    trueFalse: answers.size >= 2 ? unique : [],
    recall: unique.map((entry) => ({
      ...entry,
      reversible: answers.get(entry.backKey)?.count === 1,
    })),
  };
}

export function buildQuiz(
  material: ReturnType<typeof prepareStudyGames>,
  count: number,
  difficulty: StudyGameDifficulty = "normal",
): QuizRound[] {
  return shuffle(material.quiz).slice(0, count).map(({ card, backKey }) => {
    const answer = card.back.trim();
    const distractors = pickDistractors(material.quizAnswers, backKey, answer, 3, difficulty);
    const options = shuffle([answer, ...distractors]);
    return { card, options, answer: options.indexOf(answer) };
  });
}

export function buildTrueFalse(
  material: ReturnType<typeof prepareStudyGames>,
  count: number,
  difficulty: StudyGameDifficulty = "normal",
): TrueFalseRound[] {
  const picked = shuffle(material.trueFalse).slice(0, count);
  if (!picked.length) return [];

  const flags = shuffle(picked.map((_, index) => index % 2 === 0));
  return picked.map(({ card, backKey }, index) => {
    const correctAnswer = card.back.trim();
    const isTrue = flags[index];
    if (isTrue) {
      return { card, statement: correctAnswer, isTrue: true };
    }
    const [distractor] = pickDistractors(material.quizAnswers, backKey, correctAnswer, 1, difficulty);
    if (!distractor) {
      return { card, statement: correctAnswer, isTrue: true };
    }
    return { card, statement: distractor, isTrue: false };
  });
}

export function buildRecall(
  material: ReturnType<typeof prepareStudyGames>,
  count: number,
  difficulty: StudyGameDifficulty = "normal",
): RecallRound[] {
  return shuffle(material.recall).slice(0, count).map(({ card, reversible }) => {
    const reversed = difficulty === "hard" && reversible;
    const prompt = (reversed ? card.back : card.front).trim();
    const answer = (reversed ? card.front : card.back).trim();
    return {
      card,
      prompt,
      answer,
      reversed,
      hint: buildAnswerHint(answer),
    };
  });
}

export function buildMatchPairs(
  material: ReturnType<typeof prepareStudyGames>,
  count: number,
  difficulty: StudyGameDifficulty = "normal",
): Flashcard[] {
  const pool = shuffle(material.match);
  if (pool.length <= count || difficulty === "normal") {
    return pool.slice(0, count);
  }

  // Greedy selection relative to a shuffled anchor card:
  // Easy maximizes dissimilarity; Hard maximizes similarity among definitions.
  const selected: Flashcard[] = [pool[0]];
  const remaining = pool.slice(1);
  while (selected.length < count && remaining.length > 0) {
    let bestIndex = 0;
    let bestScore = difficulty === "hard" ? -Infinity : Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i];
      let avgSim = 0;
      for (const picked of selected) {
        avgSim += distractorSimilarity(picked.back, candidate.back);
      }
      avgSim /= selected.length;
      if (difficulty === "hard" ? avgSim > bestScore : avgSim < bestScore) {
        bestScore = avgSim;
        bestIndex = i;
      }
    }
    selected.push(remaining.splice(bestIndex, 1)[0]);
  }
  return shuffle(selected);
}

export function buildClozeRounds(
  material: ReturnType<typeof prepareStudyGames>,
  count: number,
  difficulty: StudyGameDifficulty = "normal",
): ClozeRound[] {
  const base = shuffle(material.cloze);
  if (!base.length) return [];

  let ordered: ClozeRound[];
  if (difficulty === "easy") {
    ordered = [...base].sort(
      (a, b) => Array.from(a.answer).length - Array.from(b.answer).length,
    );
  } else if (difficulty === "hard") {
    ordered = [...base].sort(
      (a, b) => Array.from(b.answer).length - Array.from(a.answer).length,
    );
  } else {
    ordered = base;
  }

  const picked = shuffle(ordered.slice(0, count));
  if (difficulty !== "easy") return picked;

  const wordPool = Array.from(
    new Map(
      material.cloze.map((item) => [clozeAnswerKey(item.answer), item.answer]),
    ).entries(),
  ).map(([key, text]) => ({ key, text }));

  return picked.map((round) => {
    const distractors = pickDistractors(
      wordPool,
      clozeAnswerKey(round.answer),
      round.answer,
      3,
      "easy",
    );
    const choices = distractors.length >= 1 ? shuffle([round.answer, ...distractors]) : undefined;
    return { ...round, choices };
  });
}
