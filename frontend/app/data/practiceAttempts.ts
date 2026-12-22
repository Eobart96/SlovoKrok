export type PracticeAttempt = { attempts: number; incorrect: number; lastAnswer: string };
export type PracticeAttemptHistory = Record<string, PracticeAttempt>;

// Checking the same unchanged answer again is not another learner attempt.
export function recordPracticeAttempt(history: PracticeAttemptHistory, id: string, answer: string, correct: boolean): PracticeAttemptHistory {
  if (!answer.trim() || answer.length > 2000) return history;
  const previous = history[id];
  if (previous?.lastAnswer === answer) return history;
  const attempts = Math.min(10000, (previous?.attempts ?? 0) + 1);
  return { ...history, [id]: {
    attempts,
    incorrect: Math.min(attempts, (previous?.incorrect ?? 0) + (correct ? 0 : 1)),
    lastAnswer: answer,
  } };
}
