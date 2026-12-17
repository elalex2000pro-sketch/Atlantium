import {
  clozeAnswerKey,
  distractorSimilarity,
  shuffle,
  type StudyGameDifficulty,
} from "@/lib/study-game-rounds";
import type { Flashcard, QuizQuestion } from "@/lib/types";

export type ExtractedRuleType =
  | "definition_pair"
  | "heading_list"
  | "natural_definition"
  | "date_event"
  | "qa_pair"
  | "cloze_sentence";

export type RuleQuestionType =
  | "multiple_choice"
  | "reverse_choice"
  | "true_false"
  | "cloze_choice";

export interface ExtractedFact {
  id: string;
  concept: string;
  definition: string;
  topic?: string;
  rule: ExtractedRuleType;
  sourceLine: number;
  rawSentence?: string;
}

export interface GeneratedRuleQuestion extends QuizQuestion {
  id: string;
  rule: ExtractedRuleType;
  questionType: RuleQuestionType;
  included: boolean;
}

export interface GeneratedRuleFlashcard {
  id: string;
  front: string;
  back: string;
  topic?: string;
  rule: ExtractedRuleType;
  included: boolean;
}

export interface RuleGenerationSummary {
  factCount: number;
  byRule: Record<ExtractedRuleType, number>;
  byType: Record<RuleQuestionType, number>;
}

const MAX_GENERATED_QUESTIONS = 50;
const MAX_GENERATED_CARDS = 100;

const STOP_WORDS = new Set([
  "ademas", "algunas", "algunos", "ante", "antes", "aquel", "aquella", "aquellas",
  "aquellos", "cada", "como", "con", "contra", "cual", "cuales", "cuando", "cuya",
  "cuyo", "debe", "deben", "desde", "despues", "donde", "durante", "ella", "ellas",
  "ellos", "entre", "eran", "eres", "esta", "estan", "estas", "este", "esto",
  "estos", "fueron", "hacia", "hasta", "luego", "mediante", "mientras", "muchas",
  "mucho", "muchos", "otras", "otros", "para", "pero", "porque", "puede", "pueden",
  "segun", "siendo", "sobre", "somos", "tales", "tambien", "tanto", "tiene",
  "tienen", "todas", "todos", "tras", "unas", "unos",
]);

const PRONOUN_PREFIX_RE = /^(?:esto|eso|aquello|aqui|alli|asi|algo|nada|todo|que|quien|cual|se|no|si|sí)\b/iu;

const NATURAL_VERBS = [
  "se define como",
  "se caracteriza por",
  "se refiere a",
  "corresponde a",
  "consiste en",
  "significa",
  "permite",
  "produce",
  "sintetiza",
  "almacena",
  "realiza",
  "regula",
  "controla",
  "transporta",
  "transforma",
  "contiene",
  "representa",
  "estudia",
  "analiza",
  "mide",
  "genera",
  "protege",
  "conecta",
  "divide",
  "forma",
] as const;

const NATURAL_VERB_RE = new RegExp(
  `^(?:el|la|los|las|un|una)?\\s*([^,.;:]{2,70}?)\\s+(${NATURAL_VERBS.join("|")})\\s+([^.;]{3,260})$`,
  "iu",
);

const COPULA_RE =
  /^(?:el|la|los|las|un|una)?\s*([^,.;:]{2,68}?)\s+(?:es|son)\s+(?:(?:un|una|el|la|los|las)\s+)?([^.;]{3,260})$/iu;

const DATE_LEADING_RE =
  /^(?:en|hacia|durante|alrededor de|desde)\s+(?:el\s+año\s+)?(\d{3,4})\b[,:\s]+(.{8,240})$/iu;

const DATE_EMBEDDED_RE =
  /^(.{8,190}?)\s+(?:ocurrió|ocurrio|sucedió|sucedio|tuvo lugar|comenzó|comenzo|terminó|termino|finalizó|finalizo|se fundó|se fundo|se aprobó|se aprobo|se publicó|se publico|se firmó|se firmo|nació|nacio)\s+en\s+(?:el\s+año\s+)?(\d{3,4})\b(.*)$/iu;

function stripMarkdown(text: string): string {
  return text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*>\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function normKey(value: string): string {
  return clozeAnswerKey(value)
    .normalize("NFD")
    .replace(/([aeiou])[\u0301\u0308]/gu, "$1")
    .normalize("NFC")
    .replace(/^[¿¡]+|[.!?]+$/gu, "")
    .trim();
}

function isUrlOrTimeColon(line: string, colonIndex: number): boolean {
  const before = line.slice(0, colonIndex);
  const after = line.slice(colonIndex + 1);
  if (/(?:https?|ftp|mailto)$/i.test(before) || after.startsWith("//")) return true;
  if (/\d$/.test(before) && /^\d{2}\b/.test(after)) return true;
  return false;
}

function splitPair(line: string): { left: string; right: string } | null {
  const explicitArrows = [" → ", " -> ", " — ", " – ", " = "];
  for (const sep of explicitArrows) {
    const idx = line.indexOf(sep);
    if (idx > 0) {
      const left = stripMarkdown(line.slice(0, idx));
      const right = stripMarkdown(line.slice(idx + sep.length));
      if (left.length >= 2 && left.length <= 100 && right.length >= 2) {
        return { left, right };
      }
    }
  }

  let searchFrom = 0;
  while (searchFrom < line.length) {
    const colon = line.indexOf(":", searchFrom);
    if (colon < 0) break;
    if (!isUrlOrTimeColon(line, colon)) {
      const left = stripMarkdown(line.slice(0, colon));
      const right = stripMarkdown(line.slice(colon + 1));
      if (left.length >= 2 && left.length <= 100 && right.length >= 2) {
        return { left, right };
      }
    }
    searchFrom = colon + 1;
  }

  const dashIdx = line.indexOf(" - ");
  if (dashIdx > 0) {
    const left = stripMarkdown(line.slice(0, dashIdx));
    const right = stripMarkdown(line.slice(dashIdx + 3));
    if (left.length >= 2 && left.length <= 100 && right.length >= 2) {
      return { left, right };
    }
  }

  return null;
}

function splitSentences(paragraph: string): string[] {
  const protectedText = paragraph
    .replace(/\b(p\.\s*ej\.|etc\.|art\.|cap\.|núm\.|num\.|fig\.|dr\.|dra\.|sr\.|sra\.)/giu, (m) =>
      m.replace(/\./g, "\u0000"),
    );
  return protectedText
    .split(/(?<=[.!?])\s+|\n+/u)
    .map((part) => part.replace(/\u0000/g, ".").trim())
    .filter(Boolean);
}

function pickClozeKeyword(sentence: string): { keyword: string; masked: string } | null {
  const tokens = Array.from(sentence.matchAll(/\S+/gu), (match) => {
    const prefix = match[0].match(/^[¿¡“"«(]+/u)?.[0].length ?? 0;
    const raw = match[0].slice(prefix).replace(/[.,;:!?“”"»)]+$/gu, "");
    return { raw, start: (match.index ?? 0) + prefix };
  }).filter((token) => /[\p{L}\p{N}]/u.test(token.raw));

  if (tokens.length < 4) return null;

  let best: { raw: string; start: number; score: number } | null = null;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const cleanKey = normKey(token.raw);
    if (!cleanKey || STOP_WORDS.has(cleanKey)) continue;
    const letters = Array.from(token.raw.replace(/[^\p{L}]/gu, "")).length;
    const hasDigit = /\d/.test(token.raw);
    if (letters < 4 && !hasDigit) continue;

    let score = Math.min(letters, 14);
    if (i > 0 && /^[A-ZÁÉÍÓÚÑ]/u.test(token.raw)) score += 6;
    if (hasDigit) score += 5;
    if (i === 0) score -= 4;

    if (!best || score > best.score) {
      best = { ...token, score };
    }
  }

  if (!best) return null;
  const masked = `${sentence.slice(0, best.start)}_____${sentence.slice(best.start + best.raw.length)}`;
  return { keyword: best.raw, masked };
}

function capitalizeFirst(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function extractFactsFromNotes(rawText: string): ExtractedFact[] {
  const text = rawText.replace(/\uFEFF/g, "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];

  const facts: ExtractedFact[] = [];
  const seenKeys = new Set<string>();

  function pushFact(fact: Omit<ExtractedFact, "id">) {
    const concept = fact.concept.trim().slice(0, 180);
    const definition = fact.definition.trim().slice(0, 480);
    if (!/[\p{L}\p{N}]/u.test(concept) || !/[\p{L}\p{N}]/u.test(definition)) return;
    const key = `${normKey(concept)}::${normKey(definition)}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    facts.push({
      ...fact,
      id: `fact-${facts.length + 1}-${fact.sourceLine}`,
      concept,
      definition,
    });
  }

  let currentHeading: string | undefined;
  let headingBullets: string[] = [];
  let headingLine = 1;
  let pendingQuestion: { text: string; line: number } | null = null;
  let inCodeBlock = false;

  function flushHeadingBullets() {
    if (currentHeading && headingBullets.length > 0) {
      const joined = headingBullets.slice(0, 5).join("; ");
      if (joined.length >= 4) {
        pushFact({
          concept: currentHeading,
          definition: joined,
          topic: currentHeading,
          rule: "heading_list",
          sourceLine: headingLine,
        });
      }
    }
    headingBullets = [];
  }

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const lineNum = i + 1;
    const trimmed = lines[i].trim();

    if (/^```/.test(trimmed)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    if (!trimmed) {
      flushHeadingBullets();
      pendingQuestion = null;
      continue;
    }

    // Pending "P: ... / R: ..." format
    if (pendingQuestion) {
      const answerMatch = trimmed.match(/^(?:R|Resp\.?|Respuesta)\s*[:=\-]\s*(.+)$/iu);
      if (answerMatch) {
        pushFact({
          concept: pendingQuestion.text,
          definition: stripMarkdown(answerMatch[1]),
          topic: currentHeading,
          rule: "qa_pair",
          sourceLine: pendingQuestion.line,
        });
        pendingQuestion = null;
        continue;
      }
      pendingQuestion = null;
    }

    const questionPrefixMatch = trimmed.match(/^(?:P|Preg\.?|Pregunta)\s*[:=\-]\s*(.+)$/iu);
    if (questionPrefixMatch) {
      pendingQuestion = { text: stripMarkdown(questionPrefixMatch[1]), line: lineNum };
      continue;
    }

    // Markdown headings
    if (/^#{1,6}\s+/.test(trimmed)) {
      flushHeadingBullets();
      currentHeading = stripMarkdown(trimmed.replace(/^#{1,6}\s+/, ""));
      headingLine = lineNum;
      continue;
    }

    // Bullets or numbered items
    const bulletMatch = trimmed.match(/^(?:[-*+•]|\d+[.)])\s+(.+)$/u);
    if (bulletMatch) {
      const itemText = bulletMatch[1].trim();
      const pair = splitPair(itemText);
      if (pair) {
        pushFact({
          concept: pair.left,
          definition: pair.right,
          topic: currentHeading,
          rule: "definition_pair",
          sourceLine: lineNum,
        });
        continue;
      }
      if (currentHeading) {
        headingBullets.push(stripMarkdown(itemText));
        continue;
      }
    }

    // Standalone Q&A on same line: "¿...? Respuesta"
    const inlineQa = trimmed.match(/^(¿[^?]{5,180}\?)\s+(.{2,300})$/u);
    if (inlineQa) {
      pushFact({
        concept: stripMarkdown(inlineQa[1]),
        definition: stripMarkdown(inlineQa[2]),
        topic: currentHeading,
        rule: "qa_pair",
        sourceLine: lineNum,
      });
      continue;
    }

    // Direct pair line
    if (trimmed.length <= 320 && !trimmed.endsWith(":")) {
      const pair = splitPair(trimmed);
      if (pair) {
        pushFact({
          concept: pair.left,
          definition: pair.right,
          topic: currentHeading,
          rule: "definition_pair",
          sourceLine: lineNum,
        });
        continue;
      }
    }

    // Prose paragraph -> analyze sentence by sentence
    const sentences = splitSentences(stripMarkdown(trimmed));
    for (const sentence of sentences) {
      if (sentence.length < 16) continue;

      const dateLead = sentence.match(DATE_LEADING_RE);
      if (dateLead) {
        const year = dateLead[1];
        const eventText = dateLead[2].replace(/[.]+$/u, "").trim();
        if (eventText.length >= 8) {
          pushFact({
            concept: capitalizeFirst(eventText),
            definition: year,
            topic: currentHeading,
            rule: "date_event",
            sourceLine: lineNum,
            rawSentence: sentence,
          });
          continue;
        }
      }

      const dateEmb = sentence.match(DATE_EMBEDDED_RE);
      if (dateEmb) {
        const eventHead = dateEmb[1].trim();
        const year = dateEmb[2];
        const verbMatch = sentence.match(
          /\s+(ocurrió|ocurrio|sucedió|sucedio|tuvo lugar|comenzó|comenzo|terminó|termino|finalizó|finalizo|se fundó|se fundo|se aprobó|se aprobo|se publicó|se publico|se firmó|se firmo|nació|nacio)\s+en/iu,
        );
        const eventText = `${eventHead}${verbMatch ? ` (${verbMatch[1]})` : ""}`.replace(/[.]+$/u, "").trim();
        if (eventHead.length >= 6) {
          pushFact({
            concept: capitalizeFirst(eventText),
            definition: year,
            topic: currentHeading,
            rule: "date_event",
            sourceLine: lineNum,
            rawSentence: sentence,
          });
          continue;
        }
      }

      const cleanSentence = sentence.replace(/[.]+$/u, "").trim();
      const natMatch = cleanSentence.match(NATURAL_VERB_RE);
      if (natMatch && !PRONOUN_PREFIX_RE.test(natMatch[1].trim())) {
        const subject = capitalizeFirst(natMatch[1]);
        const verb = natMatch[2].toLowerCase();
        const predicate = natMatch[3].trim();
        const def =
          verb === "se define como" || verb === "significa" || verb === "se refiere a" || verb === "consiste en"
            ? capitalizeFirst(predicate)
            : `${verb} ${predicate}`;
        pushFact({
          concept: subject,
          definition: def,
          topic: currentHeading,
          rule: "natural_definition",
          sourceLine: lineNum,
          rawSentence: sentence,
        });
        continue;
      }

      const copulaMatch = cleanSentence.match(COPULA_RE);
      if (copulaMatch && !PRONOUN_PREFIX_RE.test(copulaMatch[1].trim())) {
        pushFact({
          concept: capitalizeFirst(copulaMatch[1]),
          definition: capitalizeFirst(copulaMatch[2]),
          topic: currentHeading,
          rule: "natural_definition",
          sourceLine: lineNum,
          rawSentence: sentence,
        });
        continue;
      }

      const cloze = pickClozeKeyword(cleanSentence);
      if (cloze && cleanSentence.length >= 24 && cleanSentence.length <= 220) {
        pushFact({
          concept: cloze.masked,
          definition: cloze.keyword,
          topic: currentHeading,
          rule: "cloze_sentence",
          sourceLine: lineNum,
          rawSentence: sentence,
        });
      }
    }
  }

  flushHeadingBullets();
  return facts;
}

export function factsFromFlashcards(cards: readonly Flashcard[]): ExtractedFact[] {
  const facts: ExtractedFact[] = [];
  const seen = new Set<string>();
  cards.forEach((card, index) => {
    const concept = card.front.trim();
    const definition = card.back.trim();
    if (!concept || !definition) return;
    const key = `${normKey(concept)}::${normKey(definition)}`;
    if (seen.has(key)) return;
    seen.add(key);
    facts.push({
      id: `card-${card.id}`,
      concept,
      definition,
      rule: concept.endsWith("?") ? "qa_pair" : "definition_pair",
      sourceLine: index + 1,
    });
  });
  return facts;
}

function buildYearDistractors(yearStr: string, difficulty: StudyGameDifficulty): string[] {
  const year = Number(yearStr);
  if (!Number.isInteger(year)) return [];
  const deltas =
    difficulty === "easy"
      ? [-120, -60, 55, 110, -80, 90]
      : difficulty === "hard"
        ? [-5, -2, 2, 4, -8, 10]
        : [-25, -12, 14, 28, -18, 20];
  const out: string[] = [];
  for (const delta of shuffle(deltas)) {
    const candidate = year + delta;
    if (candidate > 0 && candidate <= 2100 && String(candidate) !== yearStr && !out.includes(String(candidate))) {
      out.push(String(candidate));
    }
    if (out.length === 3) break;
  }
  return out;
}

function rankPoolDistractors(
  pool: ReadonlyArray<{ key: string; text: string }>,
  excludeKey: string,
  targetText: string,
  count: number,
  difficulty: StudyGameDifficulty,
): string[] {
  const available = pool.filter(({ key }) => key !== excludeKey);
  if (available.length <= count) return shuffle(available).map(({ text }) => text);
  if (difficulty === "normal") return shuffle(available).slice(0, count).map(({ text }) => text);

  const scored = shuffle(available).map((entry) => ({
    text: entry.text,
    score: distractorSimilarity(targetText, entry.text),
  }));
  scored.sort((a, b) => (difficulty === "hard" ? b.score - a.score : a.score - b.score));
  return scored.slice(0, count).map(({ text }) => text);
}

function buildDefinitionQuestionPrompt(fact: ExtractedFact, variantIndex: number): string {
  if (fact.rule === "qa_pair" || fact.concept.endsWith("?")) {
    return fact.concept;
  }
  if (fact.rule === "date_event") {
    return `¿En qué año se sitúa este hecho: «${fact.concept}»?`;
  }
  if (fact.rule === "heading_list") {
    return `¿Qué ideas corresponden al apartado «${fact.concept}»?`;
  }
  const templates = fact.topic
    ? [
        `En «${fact.topic}», ¿qué define o describe mejor a «${fact.concept}»?`,
        `¿Cuál es la descripción correcta de «${fact.concept}» (${fact.topic})?`,
      ]
    : [
        `¿Qué define o caracteriza mejor a «${fact.concept}»?`,
        `Sobre «${fact.concept}», ¿cuál es la respuesta correcta?`,
      ];
  return templates[variantIndex % templates.length];
}

export function generateRuleBasedQuestions({
  facts,
  types,
  difficulty = "normal",
  maxQuestions = 15,
}: {
  facts: readonly ExtractedFact[];
  types: readonly RuleQuestionType[];
  difficulty?: StudyGameDifficulty;
  maxQuestions?: number;
}): { questions: GeneratedRuleQuestion[]; summary: RuleGenerationSummary } {
  const activeTypes = types.length ? [...new Set(types)] : (["multiple_choice"] as RuleQuestionType[]);
  const targetCount = Math.max(1, Math.min(MAX_GENERATED_QUESTIONS, maxQuestions));

  const byRule: Record<ExtractedRuleType, number> = {
    definition_pair: 0,
    heading_list: 0,
    natural_definition: 0,
    date_event: 0,
    qa_pair: 0,
    cloze_sentence: 0,
  };
  const byType: Record<RuleQuestionType, number> = {
    multiple_choice: 0,
    reverse_choice: 0,
    true_false: 0,
    cloze_choice: 0,
  };

  for (const fact of facts) {
    byRule[fact.rule] += 1;
  }

  const nonClozeFacts = facts.filter((fact) => fact.rule !== "cloze_sentence");
  const answerPoolMap = new Map<string, string>();
  const conceptPoolMap = new Map<string, string>();
  const answerCounts = new Map<string, number>();

  for (const fact of nonClozeFacts) {
    const aKey = normKey(fact.definition);
    const cKey = normKey(fact.concept);
    if (!answerPoolMap.has(aKey)) answerPoolMap.set(aKey, fact.definition);
    answerCounts.set(aKey, (answerCounts.get(aKey) ?? 0) + 1);
    if (fact.rule !== "qa_pair" && fact.rule !== "date_event" && !fact.concept.endsWith("?")) {
      if (!conceptPoolMap.has(cKey)) conceptPoolMap.set(cKey, fact.concept);
    }
  }

  const answerPool = [...answerPoolMap].map(([key, text]) => ({ key, text }));
  const conceptPool = [...conceptPoolMap].map(([key, text]) => ({ key, text }));

  // Keyword pool for cloze_choice questions
  const keywordPoolMap = new Map<string, string>();
  for (const fact of facts) {
    if (fact.rule === "cloze_sentence") {
      keywordPoolMap.set(normKey(fact.definition), fact.definition);
    } else {
      const candidate = pickClozeKeyword(fact.definition);
      if (candidate) keywordPoolMap.set(normKey(candidate.keyword), candidate.keyword);
    }
  }
  const keywordPool = [...keywordPoolMap].map(([key, text]) => ({ key, text }));

  const questions: GeneratedRuleQuestion[] = [];
  const seenQuestionKeys = new Set<string>();
  const orderedFacts = shuffle(facts);
  let trueFalseBalance = 0;

  function addQuestion(candidate: Omit<GeneratedRuleQuestion, "id" | "included">) {
    const key = `${normKey(candidate.question)}::${candidate.options.map(normKey).sort().join("|")}`;
    if (seenQuestionKeys.has(key)) return false;
    if (candidate.options.length < 2 || candidate.options.length > 4) return false;
    if (new Set(candidate.options.map(normKey)).size !== candidate.options.length) return false;
    if (candidate.answer < 0 || candidate.answer >= candidate.options.length) return false;
    seenQuestionKeys.add(key);
    byType[candidate.questionType] += 1;
    questions.push({
      ...candidate,
      id: `gen-q-${questions.length + 1}`,
      included: true,
    });
    return true;
  }

  // Pass 1: try to cover each fact once with rotated allowed question types
  for (let pass = 0; pass < 2 && questions.length < targetCount; pass += 1) {
    for (let idx = 0; idx < orderedFacts.length && questions.length < targetCount; idx += 1) {
      const fact = orderedFacts[idx];
      const preferredType = activeTypes[(idx + pass) % activeTypes.length];
      const tryOrder = [preferredType, ...activeTypes.filter((item) => item !== preferredType)];

      for (const qType of tryOrder) {
        if (qType === "cloze_choice") {
          if (fact.rule === "cloze_sentence") {
            const distractors = rankPoolDistractors(
              keywordPool,
              normKey(fact.definition),
              fact.definition,
              3,
              difficulty,
            );
            if (distractors.length >= 1) {
              const options = shuffle([fact.definition, ...distractors]);
              if (
                addQuestion({
                  question: `Completa el hueco: «${fact.concept}»`,
                  options,
                  answer: options.indexOf(fact.definition),
                  explanation: fact.rawSentence
                    ? `Enunciado completo: «${fact.rawSentence}».`
                    : `Palabra correcta: ${fact.definition}.`,
                  rule: fact.rule,
                  questionType: "cloze_choice",
                })
              ) {
                break;
              }
            }
          } else if (fact.rule !== "date_event") {
            const cloze = pickClozeKeyword(fact.definition);
            if (cloze) {
              const distractors = rankPoolDistractors(
                keywordPool,
                normKey(cloze.keyword),
                cloze.keyword,
                3,
                difficulty,
              );
              if (distractors.length >= 1) {
                const options = shuffle([cloze.keyword, ...distractors]);
                if (
                  addQuestion({
                    question: `Completa la palabra clave en «${fact.concept}»: «${cloze.masked}»`,
                    options,
                    answer: options.indexOf(cloze.keyword),
                    explanation: `Respuesta completa: «${fact.concept}: ${fact.definition}».`,
                    rule: fact.rule,
                    questionType: "cloze_choice",
                  })
                ) {
                  break;
                }
              }
            }
          }
          continue;
        }

        if (fact.rule === "cloze_sentence") continue;

        if (qType === "multiple_choice") {
          const distractors =
            fact.rule === "date_event"
              ? buildYearDistractors(fact.definition, difficulty)
              : rankPoolDistractors(
                  answerPool,
                  normKey(fact.definition),
                  fact.definition,
                  3,
                  difficulty,
                );
          if (distractors.length >= 1) {
            const options = shuffle([fact.definition, ...distractors]);
            const topicNote = fact.topic ? ` (${fact.topic})` : "";
            if (
              addQuestion({
                question: buildDefinitionQuestionPrompt(fact, idx),
                options,
                answer: options.indexOf(fact.definition),
                explanation: `Según tus apuntes${topicNote}: «${fact.concept}: ${fact.definition}».`,
                rule: fact.rule,
                questionType: "multiple_choice",
              })
            ) {
              break;
            }
          }
        } else if (qType === "reverse_choice") {
          const isUniqueBack = (answerCounts.get(normKey(fact.definition)) ?? 0) === 1;
          if (
            isUniqueBack &&
            fact.rule !== "qa_pair" &&
            fact.rule !== "date_event" &&
            !fact.concept.endsWith("?")
          ) {
            const distractors = rankPoolDistractors(
              conceptPool,
              normKey(fact.concept),
              fact.concept,
              3,
              difficulty,
            );
            if (distractors.length >= 1) {
              const options = shuffle([fact.concept, ...distractors]);
              if (
                addQuestion({
                  question: `¿A qué concepto corresponde esta descripción? «${fact.definition}»`,
                  options,
                  answer: options.indexOf(fact.concept),
                  explanation: `Corresponde a «${fact.concept}».`,
                  rule: fact.rule,
                  questionType: "reverse_choice",
                })
              ) {
                break;
              }
            }
          }
        } else if (qType === "true_false") {
          const shouldBeTrue = trueFalseBalance <= 0;
          if (shouldBeTrue) {
            if (
              addQuestion({
                question: `Verdadero o falso · «${fact.concept}»: ${fact.definition}`,
                options: ["Verdadero", "Falso"],
                answer: 0,
                explanation: `Verdadero. ${fact.concept}: ${fact.definition}.`,
                rule: fact.rule,
                questionType: "true_false",
              })
            ) {
              trueFalseBalance += 1;
              break;
            }
          } else {
            const [wrongDef] =
              fact.rule === "date_event"
                ? buildYearDistractors(fact.definition, difficulty)
                : rankPoolDistractors(
                    answerPool,
                    normKey(fact.definition),
                    fact.definition,
                    1,
                    difficulty,
                  );
            if (wrongDef) {
              if (
                addQuestion({
                  question: `Verdadero o falso · «${fact.concept}»: ${wrongDef}`,
                  options: ["Verdadero", "Falso"],
                  answer: 1,
                  explanation: `Falso. La respuesta correcta para «${fact.concept}» es: ${fact.definition}.`,
                  rule: fact.rule,
                  questionType: "true_false",
                })
              ) {
                trueFalseBalance -= 1;
                break;
              }
            }
          }
        }
      }
    }
  }

  return {
    questions,
    summary: {
      factCount: facts.length,
      byRule,
      byType,
    },
  };
}

export function generateRuleBasedFlashcards(
  rawText: string,
  maxCards = MAX_GENERATED_CARDS,
): { cards: GeneratedRuleFlashcard[]; byRule: Record<ExtractedRuleType, number> } {
  const facts = extractFactsFromNotes(rawText);
  const byRule: Record<ExtractedRuleType, number> = {
    definition_pair: 0,
    heading_list: 0,
    natural_definition: 0,
    date_event: 0,
    qa_pair: 0,
    cloze_sentence: 0,
  };

  const primaryFacts = facts.filter((fact) => fact.rule !== "cloze_sentence");
  const sourceFacts = primaryFacts.length > 0 ? primaryFacts : facts;
  const limit = Math.max(1, Math.min(MAX_GENERATED_CARDS, maxCards));
  const cards: GeneratedRuleFlashcard[] = [];

  for (const fact of sourceFacts.slice(0, limit)) {
    byRule[fact.rule] += 1;
    const front =
      fact.rule === "heading_list"
        ? `¿Qué es o incluye «${fact.concept}»?`
        : fact.rule === "date_event"
          ? `¿En qué año ocurrió: ${fact.concept}?`
          : fact.rule === "cloze_sentence"
            ? `Completa: ${fact.concept}`
            : fact.concept;

    cards.push({
      id: `gen-card-${cards.length + 1}`,
      front: front.slice(0, 500),
      back: fact.definition.slice(0, 2000),
      topic: fact.topic,
      rule: fact.rule,
      included: true,
    });
  }

  return { cards, byRule };
}
