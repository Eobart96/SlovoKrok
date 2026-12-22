import type { CourseLesson, StepPractice } from "./courseTypes";

export type PracticeMatch = "correct" | "missing_diacritics" | "close" | "incorrect";

export function normalizeAnswer(value: string): string {
  return value
    .normalize("NFC")
    .toLocaleLowerCase("sk")
    .replace(/\p{P}+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function stripAnswerDiacritics(value: string): string {
  return value.normalize("NFD").replace(/\p{M}+/gu, "");
}

function editDistance(left: string, right: string): number {
  const leftChars = Array.from(left);
  const rightChars = Array.from(right);
  const previous = rightChars.map((_, index) => index + 1);
  previous.unshift(0);
  for (let leftIndex = 1; leftIndex <= leftChars.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= rightChars.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + (leftChars[leftIndex - 1] === rightChars[rightIndex - 1] ? 0 : 1),
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[rightChars.length];
}

function getAnswerMatch(answer: string, acceptableAnswers: string[] | undefined, value: string): PracticeMatch {
  // Some exercises explicitly accept a dash for "none". Punctuation-only
  // answers must match an authored alternative, never the normalized empty string.
  const literal = value.normalize("NFC").trim();
  if (literal && [answer, ...(acceptableAnswers ?? [])].some((item) => item.normalize("NFC").trim() === literal)) return "correct";
  const normalized = normalizeAnswer(value);
  const accepted = [...new Set([answer, ...(acceptableAnswers ?? [])].map(normalizeAnswer).filter(Boolean))];
  if (accepted.includes(normalized)) return "correct";
  if (normalized && accepted.some((acceptedAnswer) => stripAnswerDiacritics(acceptedAnswer) === stripAnswerDiacritics(normalized))) return "missing_diacritics";
  const typoThreshold = normalized.length >= 12 ? 2 : normalized.length >= 5 ? 1 : 0;
  if (typoThreshold > 0 && accepted.some((acceptedAnswer) => editDistance(acceptedAnswer, normalized) <= typoThreshold)) return "close";
  return "incorrect";
}

export function getPairAnswers(practice: StepPractice, value: string): string[] {
  const expectedLength = practice.pairs?.length ?? 0;
  if (!value.trim()) return Array(expectedLength).fill("");
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed)) return Array.from({ length: expectedLength }, (_, index) => typeof parsed[index] === "string" ? parsed[index] : "");
  } catch {
    // Older saved answers used one semicolon-separated text field.
  }
  const legacy = value.split(";").map((item) => {
    const trimmed = item.trim();
    const quoted = [...trimmed.matchAll(/«([^»]+)»/gu)].at(-1)?.[1];
    return quoted ?? trimmed.split(/(?:=|→)/u).at(-1)?.trim() ?? trimmed;
  });
  return Array.from({ length: expectedLength }, (_, index) => legacy[index] ?? "");
}

export function getPairMatches(practice: StepPractice, value: string): PracticeMatch[] {
  const answers = getPairAnswers(practice, value);
  return (practice.pairs ?? []).map((pair, index) => getAnswerMatch(pair.answer, pair.acceptableAnswers, answers[index] ?? ""));
}

export function getPracticeMatch(practice: StepPractice, value: string): PracticeMatch {
  if (practice.type === "pairs") {
    const matches = getPairMatches(practice, value);
    if (matches.length > 0 && matches.every((match) => match === "correct")) return "correct";
    if (matches.includes("missing_diacritics")) return "missing_diacritics";
    if (matches.includes("close")) return "close";
    return "incorrect";
  }
  return getAnswerMatch(practice.answer, practice.acceptableAnswers, value);
}

export function isPracticeFilled(practice: StepPractice, value: string): boolean {
  if (practice.type === "pairs") return getPairAnswers(practice, value).every((answer) => answer.trim());
  return Boolean(value.trim());
}

export function isCorePractice(lesson: CourseLesson, practice: StepPractice): boolean {
  return lesson.sections[practice.sectionIndex]?.importance !== "extra";
}

function stableOptionOffset(key: string, optionCount: number): number {
  let hash = 2166136261;
  for (const character of key) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % optionCount;
}

function moveAnswerToPosition(options: string[], answer: string, position: number): string[] {
  const answerIndex = options.indexOf(answer);
  if (answerIndex < 0 || options.length < 2) return [...options];
  const arranged = [...options];
  arranged.splice(answerIndex, 1);
  arranged.splice(position % options.length, 0, answer);
  return arranged;
}

function variedOptionPosition(key: string, optionCount: number, previous: number | undefined): number {
  if (optionCount < 2) return 0;
  const candidate = stableOptionOffset(key, optionCount);
  if (candidate !== previous) return candidate;
  return (candidate + 1 + stableOptionOffset(`${key}:reroll`, optionCount - 1)) % optionCount;
}

function distributePracticeOptionPositions(lessonSlug: string, practices: StepPractice[]): StepPractice[] {
  const previousChoicePositions = new Map<number, number>();
  return practices.map((practice) => {
    let options = practice.options;
    if (options?.length) {
      const position = variedOptionPosition(`${lessonSlug}:${practice.id}`, options.length, previousChoicePositions.get(options.length));
      previousChoicePositions.set(options.length, position);
      options = moveAnswerToPosition(options, practice.answer, position);
    }

    const previousPairPositions = new Map<number, number>();
    const pairs = practice.pairs?.map((pair, pairIndex) => {
      if (!pair.options?.length) return { ...pair };
      const position = variedOptionPosition(
        `${practice.id}:${pairIndex}:${pair.prompt}`,
        pair.options.length,
        previousPairPositions.get(pair.options.length),
      );
      previousPairPositions.set(pair.options.length, position);
      return {
        ...pair,
        options: moveAnswerToPosition(pair.options, pair.answer, position),
      };
    });
    return { ...practice, options, pairs };
  });
}

export function buildStepPractices(lesson: CourseLesson): StepPractice[] {
  return distributePracticeOptionPositions(lesson.slug, lesson.stepPractices);
}

export function buildKnowledgeChecks(lesson: CourseLesson): CourseLesson["knowledgeChecks"] {
  const previousPositions = new Map<number, number>();
  return lesson.knowledgeChecks.map((check) => {
    const position = variedOptionPosition(`${lesson.slug}:${check.id}`, check.options.length, previousPositions.get(check.options.length));
    previousPositions.set(check.options.length, position);
    return { ...check, options: moveAnswerToPosition(check.options, check.answer, position) };
  });
}

export function buildReinforcementPractices(lesson: CourseLesson): StepPractice[] {
  if (lesson.reinforcementPractices?.length) {
    return distributePracticeOptionPositions(lesson.slug, lesson.reinforcementPractices);
  }
  const checkAsPractice = (check: CourseLesson["knowledgeChecks"][number]): StepPractice => ({
    id: check.id,
    sectionIndex: 0,
    type: "choice",
    prompt: check.question,
    options: check.options,
    answer: check.answer,
    hint: "Вспомните соответствующее правило и примеры темы.",
    explanation: check.explanation,
  });
  const firstText = lesson.stepPractices.find((practice) => practice.type === "text");
  const firstOrder = lesson.stepPractices.find((practice) => practice.type === "order");
  const prioritized = [
    lesson.finalChecks[0] ? checkAsPractice(lesson.finalChecks[0]) : null,
    firstText,
    firstOrder,
    ...lesson.knowledgeChecks.map(checkAsPractice),
    ...lesson.stepPractices,
    ...lesson.finalChecks.slice(1).map(checkAsPractice),
  ].filter((practice): practice is StepPractice => practice !== null && practice !== undefined);
  const selected: StepPractice[] = [];
  const usedAnswers = new Set<string>();
  const answerTokens = (answer: string): string[] => normalizeAnswer(answer).split(" ").filter(Boolean);
  const overlapsSelectedConcept = (answer: string): boolean => {
    const candidate = new Set(answerTokens(answer));
    return selected.some((item) => {
      const existing = new Set(answerTokens(item.answer));
      const smaller = candidate.size <= existing.size ? candidate : existing;
      const larger = candidate.size <= existing.size ? existing : candidate;
      return smaller.size > 0 && [...smaller].every((token) => larger.has(token));
    });
  };
  for (const practice of prioritized) {
    const answerKey = normalizeAnswer(practice.answer);
    if (!answerKey || usedAnswers.has(answerKey) || overlapsSelectedConcept(practice.answer)) continue;
    usedAnswers.add(answerKey);
    selected.push({ ...practice, id: `reinforcement:${lesson.slug}:${selected.length + 1}` });
    if (selected.length === 6) break;
  }
  if (selected.length < 6) {
    for (const practice of prioritized) {
      if (selected.some((item) => item.prompt === practice.prompt)) continue;
      selected.push({ ...practice, id: `reinforcement:${lesson.slug}:${selected.length + 1}` });
      if (selected.length === 6) break;
    }
  }
  return distributePracticeOptionPositions(lesson.slug, selected);
}

export type ModuleFinalQuestion = CourseLesson["knowledgeChecks"][number] & { lessonSlug: string; lessonTitle: string };

export function buildModuleFinalQuestions(lessons: CourseLesson[]): ModuleFinalQuestion[] {
  const usedAnswers = new Set<string>();
  const questions = lessons.flatMap((lesson) => {
    const selected: ModuleFinalQuestion[] = [];
    const baseFinalChecks = lesson.finalChecks.filter((check) => !lesson.moduleFinalExtraIds?.includes(check.id));
    const candidates = [lesson.knowledgeChecks[0], baseFinalChecks[0], ...lesson.knowledgeChecks.slice(1), ...baseFinalChecks.slice(1)].filter(Boolean);
    for (const question of candidates) {
      const answerKey = normalizeAnswer(question.answer);
      if (!answerKey || usedAnswers.has(answerKey)) continue;
      usedAnswers.add(answerKey);
      selected.push({ ...question, lessonSlug: lesson.slug, lessonTitle: lesson.title });
      if (selected.length === 2) break;
    }
    return selected;
  });
  // Append after ALL historical selections, so their IDs, answer de-duplication
  // and displayed option positions remain unchanged for saved attempts.
  for (const lesson of lessons) for (const id of lesson.moduleFinalExtraIds ?? []) {
    const check = lesson.finalChecks.find((question) => question.id === id);
    if (check) questions.push({ ...check, lessonSlug: lesson.slug, lessonTitle: lesson.title });
  }
  const previousPositions = new Map<number, number>();
  const moduleKey = lessons.map((lesson) => lesson.slug).join(":");
  return questions.map((question) => {
    const position = variedOptionPosition(
      `${moduleKey}:${question.id}`,
      question.options.length,
      previousPositions.get(question.options.length),
    );
    previousPositions.set(question.options.length, position);
    return {
      ...question,
      options: moveAnswerToPosition(question.options, question.answer, position),
    };
  });
}
