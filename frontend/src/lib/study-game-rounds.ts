import type { Flashcard } from "@/lib/types";

const CLOZE_STOP_WORDS = new Set([
  "algunas", "algunos", "ante", "antes", "aquel", "aquella", "cada", "como",
  "con", "cual", "cuando", "cuya", "cuyo", "desde", "donde", "durante",
  "ella", "ellas", "ellos", "entre", "esta", "estas", "este", "estos",
  "hacia", "hasta", "luego", "mientras", "muchas", "muchos", "otras", "otros",
  "para", "pero", "porque", "segun", "sobre", "tambien", "tanto", "todas",
  "todos", "tras", "unas", "unos",
]);

export interface QuizRound {
  card: Flashcard;
  options: string[];
  answer: number;
}

export interface ClozeRound {
  card: Flashcard;
  prompt: string;
  answer: string;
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

  return {
    quiz: answers.size >= 2 ? unique : [],
    quizAnswers: [...answers].map(([key, { text }]) => ({ key, text })),
    match: unique
      .filter(({ backKey }) => answers.get(backKey)?.count === 1)
      .map(({ card }) => card),
    cloze,
  };
}

export function buildQuiz(
  material: ReturnType<typeof prepareStudyGames>,
  count: number,
): QuizRound[] {
  // Four distinct candidates suffice to provide three distractors for any question.
  const candidates = shuffle(material.quizAnswers).slice(0, 4);
  return shuffle(material.quiz).slice(0, count).map(({ card, backKey }) => {
    const answer = card.back.trim();
    const distractors = candidates.filter(({ key }) => key !== backKey).slice(0, 3);
    const options = shuffle([answer, ...distractors.map(({ text }) => text)]);
    return { card, options, answer: options.indexOf(answer) };
  });
}
