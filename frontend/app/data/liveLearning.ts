import type { CourseLesson } from "./courseTypes";
import type { ChatMessage } from "../hooks/useCourseSession";

export type LiveLearningTask = {
  id: string;
  title: string;
  optional?: boolean;
  steps: Array<{ id: string; prompt: string; context: string; sourceText?: string; reference: string; criteria: string }>;
};
export type LiveLearningStep = LiveLearningTask["steps"][number] & { title: string; taskId: string; optional?: boolean };
export type LiveVerdict = "correct" | "incorrect" | "partial" | "not_assessed" | "discussed";
export const liveHistoryKey = (level: string, slug: string) => `live:v1:${level}:${slug}`;
export const liveHistoryLimit = 500;
export const authoredLiveLessonSlugs = [
  "a2-readiness-for-a2", "a2-verb-aspect", "a2-clitics-word-order", "a2-word-families",
  "a2-case-map-government", "a2-coherence-focus", "a2-connected-pronunciation",
];

export type LiveStepStats = {
  attempts: number; correct: number; incorrect: number; partial: number; questions: number;
  discussed: number; firstTryCorrect: boolean; lastVerdict: LiveVerdict | null;
};

// Assessments, rather than message count, define attempts. Questions and provider failures do not.
export function liveLearningStats(messages: ChatMessage[], steps: LiveLearningStep[]) {
  const byStep: Record<string, LiveStepStats> = Object.fromEntries(steps.map((step) => [step.id, {
    attempts: 0, correct: 0, incorrect: 0, partial: 0, questions: 0,
    discussed: 0, firstTryCorrect: false, lastVerdict: null,
  }]));
  const pending = new Map<string, ChatMessage>();
  for (const item of messages) {
    const id = item.diagnostic?.stepId;
    if (typeof id !== "string" || !Object.hasOwn(byStep, id) || item.diagnostic?.kind === "position") continue;
    const stats = byStep[id];
    if (item.role === "user") {
      pending.set(id, item);
      if (item.interactionKind === "clarification") stats.questions++;
      continue;
    }
    const user = pending.get(id);
    if (!user) continue;
    pending.delete(id);
    const verdict = item.diagnostic?.verdict;
    if (user.interactionKind === "clarification") continue;
    if (verdict === "not_assessed") { stats.questions++; continue; }
    if (verdict === "discussed") { stats.discussed++; stats.lastVerdict = verdict; continue; }
    if (verdict !== "correct" && verdict !== "incorrect" && verdict !== "partial") continue;
    stats.attempts++; stats[verdict]++; stats.lastVerdict = verdict;
    if (stats.attempts === 1) stats.firstTryCorrect = verdict === "correct";
  }
  const values = Object.values(byStep);
  const sum = (key: "attempts" | "correct" | "incorrect" | "partial" | "questions" | "discussed") => values.reduce((total, item) => total + item[key], 0);
  const attempts = sum("attempts"), correct = sum("correct");
  return {
    byStep, attempts, correct, incorrect: sum("incorrect"), partial: sum("partial"), questions: sum("questions"),
    discussed: sum("discussed"), firstTryCorrect: values.filter((item) => item.firstTryCorrect).length,
    solved: values.filter((item) => item.lastVerdict === "correct").length,
    accuracy: attempts ? Math.round(correct / attempts * 100) : null,
  };
}

// Course exercises already have explicit conditions and references. Never parse prose headings.
export function buildLiveLearningTasks(lesson: CourseLesson): LiveLearningTask[] {
  lesson = lesson.liveLearningSource ?? lesson;
  return lesson.stepPractices.map((practice) => {
    const section = lesson.sections[practice.sectionIndex];
    const context = [lesson.theory.summary, ...lesson.theory.rules, section?.title,
      ...(section?.paragraphs ?? []), ...(section?.items ?? []),
      ...(section?.table ? [section.table.headers.join(" | "), ...section.table.rows.map((row) => row.join(" | "))] : []),
    ].filter(Boolean).join("\n\n");
    const criteria = `Проверь весь указанный пункт и смысл условия. Допустимы нормативные варианты. ${practice.explanation}`;
    const parts = practice.pairs?.length ? practice.pairs : [practice];
    return {
      id: `live-${practice.id}`,
      title: section?.title ?? practice.prompt,
      steps: parts.map((part, index) => ({
        id: `live-${practice.id}-${index + 1}`,
        prompt: [practice.prompt, part !== practice ? part.prompt : "",
          part.options?.length ? `Варианты: ${part.options.join(" · ")}` : "",
          part === practice && practice.tokens?.length ? `Слова: ${practice.tokens.join(" · ")}` : "",
        ].filter(Boolean).join("\n\n"),
        context,
        reference: [part.answer, ...(part.acceptableAnswers ?? [])].join("\n"),
        criteria,
      })),
    };
  });
}

export function liveSteps(tasks: LiveLearningTask[]): LiveLearningStep[] {
  return tasks.flatMap((task) => task.steps.map((step, index) => ({
    ...step, title: `${task.title}${task.steps.length > 1 ? ` · пункт ${index + 1}/${task.steps.length}` : ""}`, taskId: task.id, optional: task.optional ?? false,
  })));
}

// Keep the short main route separate from preserved, optional practice.
export function livePracticeSteps(steps: LiveLearningStep[], current?: LiveLearningStep): LiveLearningStep[] {
  return steps.filter((step) => Boolean(step.optional) === Boolean(current?.optional));
}

export function currentLiveStep(messages: ChatMessage[], steps: LiveLearningStep[]): LiveLearningStep | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const id = messages[index].diagnostic?.stepId;
    const found = steps.find((step) => step.id === id);
    if (found) return found;
  }
  return steps[0];
}

export function liveStepPassed(messages: ChatMessage[], stepId: string): boolean {
  // A later incorrect retry revokes the current pass; questions keep the last assessment.
  for (let index = messages.length - 1; index >= 0; index--) {
    const item = messages[index];
    if (item.role !== "assistant" || item.diagnostic?.stepId !== stepId) continue;
    const verdict = item.diagnostic?.verdict;
    if (verdict === "not_assessed" || !verdict) continue;
    return verdict === "correct" || verdict === "discussed";
  }
  return false;
}

export function liveTutorHistory(messages: ChatMessage[], step: LiveLearningStep) {
  const scoped = messages.filter((item) => item.diagnostic?.taskId === step.taskId && item.diagnostic?.kind !== "position");
  // Keep one actual answer from each earlier part even after many clarification turns.
  // Authored compound tasks have at most six parts; cap anchors and reserve recent dialogue.
  const anchors = new Map<string, ChatMessage>();
  const pending = new Map<string, ChatMessage>();
  for (const item of scoped) {
    const id = item.diagnostic?.stepId;
    if (typeof id !== "string" || id === step.id) continue;
    if (item.role === "user") pending.set(id, item);
    else {
      const candidate = pending.get(id);
      const verdict = item.diagnostic?.verdict;
      if (candidate && candidate.interactionKind !== "clarification" && ["correct", "incorrect", "partial", "discussed"].includes(String(verdict))) anchors.set(id, candidate);
      pending.delete(id);
    }
  }
  const pinned = [...anchors.values()].slice(-6);
  const pinnedIds = new Set(pinned.map((item) => item.id));
  const recent = scoped.filter((item) => !pinnedIds.has(item.id)).slice(-(12 - pinned.length));
  return [
    ...pinned.map((item) => ({ role: item.role, content: `Ответ ученика на предыдущую часть ${item.diagnostic?.stepId}:\n${item.text}` })),
    ...recent.map((item) => ({ role: item.role, content: item.text })),
  ];
}

export function liveStepFitsContract(step: LiveLearningStep): boolean {
  return step.id.length <= 160 && step.title.length <= 500 && step.prompt.length <= 8000 &&
    step.context.length <= 12000 && step.reference.length <= 8000 && step.criteria.length <= 4000;
}

export function appendLiveMessages(current: ChatMessage[], entries: Array<Omit<ChatMessage, "id">>): ChatMessage[] {
  if (current.length + entries.length > liveHistoryLimit) return current;
  const firstId = Math.max(Date.now(), ...current.map((message) => message.id + 1));
  return [...current, ...entries.map((entry, index) => ({ ...entry, id: firstId + index }))];
}
