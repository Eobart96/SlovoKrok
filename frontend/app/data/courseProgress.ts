import { buildReinforcementPractices, isCorePractice } from "./coursePractice.ts";
import { scoreLessonUnderstanding } from "./courseScoring.ts";
import type { MistakeReviewTask } from "./taskMistakes.ts";
import { type CourseLesson, type LessonStatus, type StepPractice } from "./courseTypes.ts";
import type { PracticeAttemptHistory } from "./practiceAttempts.ts";

export type MistakeRecord = { id: string; lessonSlug: string; prompt: string; answer: string; attempts: number; mastered: boolean; reviewStage?: number; dueAt?: string; reviewTask?: MistakeReviewTask | null; rulesReviewedAttempts?: number | null };
export type LessonSummary = { understanding: number; level: string; strengths: string[]; mistakes?: string[]; review: string[]; userTurns: number; evidence?: { coreCorrect: number; coreTotal: number } };
export type FinalQuestionForMistakes = { id: string; lessonSlug: string; question: string; answer: string };

export function summaryForCurrentReinforcement(summary: LessonSummary | undefined, practiceCount: number): LessonSummary | undefined {
  return summary && summary.userTurns >= practiceCount ? summary : undefined;
}

const dayMs = 86400000;

// A checked correction completes the work on this error immediately. Keep its
// attempt history for course statistics, but exclude it from active reviews.
export function completeMistakeReview(previous: MistakeRecord, correct: boolean, nowMs: number): MistakeRecord {
  if (!correct) return nextMistakeRecord({ ...previous, previous, correct, nowMs })!;
  const { dueAt: _dueAt, ...record } = previous;
  return { ...record, mastered: true, reviewStage: 2 };
}

export type CourseResetScope = { lessonSlugs: Set<string>; activityIds: Set<string> };

export function buildCourseResetScope(lessons: CourseLesson[]): CourseResetScope {
  return {
    lessonSlugs: new Set(lessons.map((lesson) => lesson.slug)),
    activityIds: new Set(lessons.flatMap((lesson) => [...(lesson.legacyActivityIds ?? []), ...lesson.stepPractices.map((practice) => practice.id), ...buildReinforcementPractices(lesson).map((practice) => practice.id), ...lesson.knowledgeChecks.map((check) => check.id), ...lesson.finalChecks.map((check) => check.id)])),
  };
}

export function removeActivityScope<Value>(record: Record<string, Value>, scope: CourseResetScope): Record<string, Value> {
  return Object.fromEntries(Object.entries(record).filter(([id]) => !scope.activityIds.has(id)));
}

export function removeLessonScope<Value>(record: Record<string, Value>, scope: CourseResetScope): Record<string, Value> {
  return Object.fromEntries(Object.entries(record).filter(([slug]) => !scope.lessonSlugs.has(slug)));
}

export function removeMistakeScope(record: Record<string, MistakeRecord>, scope: CourseResetScope): Record<string, MistakeRecord> {
  return Object.fromEntries(Object.entries(record).filter(([, mistake]) => !scope.lessonSlugs.has(mistake.lessonSlug)));
}

export function resetProgressScope(progress: Record<string, LessonStatus>, scope: CourseResetScope): Record<string, LessonStatus> {
  return { ...progress, ...Object.fromEntries([...scope.lessonSlugs].map((slug) => [slug, "not_started" as const])) };
}

export function nextMistakeRecord({ previous, id, lessonSlug, prompt, answer, correct, nowMs }: { previous?: MistakeRecord; id: string; lessonSlug: string; prompt: string; answer: string; correct: boolean; nowMs: number }): MistakeRecord | null {
  if (correct && !previous) return null;
  // Rechecking a corrected answer before its scheduled review is practice,
  // not evidence of retention. Preserve the existing schedule and stage.
  if (correct && previous?.dueAt && Date.parse(previous.dueAt) > nowMs) return { ...previous };
  const nextStage = correct ? Math.min((previous?.reviewStage ?? 0) + 1, 2) : 0;
  return {
    id,
    lessonSlug,
    prompt,
    answer,
    attempts: (previous?.attempts ?? 0) + (correct ? 0 : 1),
    mastered: correct && nextStage >= 2,
    reviewStage: nextStage,
    dueAt: new Date(nowMs + (correct ? (nextStage === 1 ? 3 : 7) * dayMs : 0)).toISOString(),
    ...(previous?.reviewTask ? { reviewTask: previous.reviewTask } : {}),
    ...(previous?.rulesReviewedAttempts != null ? { rulesReviewedAttempts: previous.rulesReviewedAttempts } : {}),
  };
}

export function recordFinalAttemptMistakes(
  current: Record<string, MistakeRecord>,
  questions: FinalQuestionForMistakes[],
  selections: Record<string, string>,
  nowMs: number,
): Record<string, MistakeRecord> {
  const next = { ...current };
  for (const question of questions) {
    const record = nextMistakeRecord({
      previous: next[question.id],
      id: question.id,
      lessonSlug: question.lessonSlug,
      prompt: question.question,
      answer: question.answer,
      correct: selections[question.id] === question.answer,
      nowMs,
    });
    if (record) next[question.id] = record;
  }
  return next;
}

export function buildLessonSummary({ lesson, reinforcementPractices, practiceResults, checkSelections, mistakes, practiceAttempts = {}, userTurns }: { lesson: CourseLesson; reinforcementPractices: StepPractice[]; practiceResults: Record<string, boolean>; checkSelections: Record<string, string>; mistakes: Record<string, MistakeRecord>; practiceAttempts?: PracticeAttemptHistory; userTurns: number }): LessonSummary {
  const scoredKnowledgeChecks = lesson.assessmentMode === "interactive" ? [] : lesson.knowledgeChecks;
  const optionalIds = new Set(lesson.stepPractices.filter((practice) => !isCorePractice(lesson, practice)).map((practice) => practice.id));
  const corePractices = lesson.stepPractices.filter((practice) => isCorePractice(lesson, practice));
  const successfulPractices = corePractices.filter((practice) => practiceResults[practice.id] === true);
  const successfulChecks = scoredKnowledgeChecks.filter((check) => checkSelections[check.id] === check.answer);
  const activities = [...corePractices.map((practice) => practiceResults[practice.id] === true), ...scoredKnowledgeChecks.map((check) => checkSelections[check.id] === check.answer), ...reinforcementPractices.map((practice) => practiceResults[practice.id] === true)];
  const lessonMistakes = Object.values(mistakes).filter((mistake) => mistake.lessonSlug === lesson.slug && !mistake.mastered && !optionalIds.has(mistake.id));
  const scoredIds = new Set([...corePractices, ...scoredKnowledgeChecks, ...reinforcementPractices].map((activity) => activity.id));
  const incorrectIds = Object.keys(practiceAttempts).filter((id) => scoredIds.has(id) && practiceAttempts[id].incorrect > 0);
  const penaltyIds = new Set([...lessonMistakes.map((mistake) => mistake.id), ...incorrectIds]);
  const understanding = scoreLessonUnderstanding(activities, penaltyIds.size);
  const strengths = [...new Set([...successfulPractices.slice(0, 2).map((practice) => `Выполнено: ${practice.prompt}`), ...successfulChecks.slice(0, 1).map((check) => `Распознана нормативная форма: ${check.answer}`), ...(userTurns > 0 ? [`Выполнено заданий на закрепление: ${userTurns}`] : [])])].slice(0, 3);
  const unfinishedExtraSections = lesson.sections.filter((section, index) => section.importance === "extra" && !lesson.stepPractices.some((practice) => practice.sectionIndex === index && practiceResults[practice.id] === true));
  const review = [...(lessonMistakes.length ? [`Исправьте и повторите: ${lessonMistakes[0].prompt} → ${lessonMistakes[0].answer}`] : []), ...(incorrectIds.length ? [`В ${incorrectIds.length} заданиях были ошибки при прохождении. Повторите их без подсказки; исправления не стирают историю попыток.`] : []), ...(userTurns < reinforcementPractices.length ? [`Завершите задания на закрепление: осталось ${reinforcementPractices.length - userTurns}.`] : []), "Повторите ключевые формы без подсказки через 3 дня.", ...(unfinishedExtraSections.length ? [`По желанию изучите дополнительный раздел «${unfinishedExtraSections[0].title}».`] : [])].slice(0, 3);
  return { understanding, level: understanding >= 85 ? "Уверенное понимание" : understanding >= 65 ? "Хорошая основа" : "Нужно повторение", strengths: strengths.length ? strengths : lesson.goals.slice(0, 1), mistakes: lessonMistakes.slice(0, 3).map((mistake) => `${mistake.prompt} → нормативно: ${mistake.answer}`), review, userTurns, evidence: { coreCorrect: activities.filter(Boolean).length, coreTotal: activities.length } };
}
