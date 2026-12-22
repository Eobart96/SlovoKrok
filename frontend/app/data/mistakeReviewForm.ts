import type { CourseExercise } from "../lib/api";
import type { StepPractice, KnowledgeCheck } from "./courseTypes";
import type { MistakeReviewInteraction, MistakeReviewTask } from "./taskMistakes";

export function exerciseReviewInteraction(exercise: Pick<CourseExercise, "interaction_type" | "options" | "tokens" | "pair_prompts" | "pair_options">): MistakeReviewInteraction {
  return { interaction_type: exercise.interaction_type ?? "text", options: [...exercise.options ?? []], tokens: [...exercise.tokens ?? []], pair_prompts: [...exercise.pair_prompts ?? []], pair_options: [...exercise.pair_options ?? []] };
}

export function mistakeReviewInteraction(practice?: StepPractice, check?: KnowledgeCheck, snapshot?: MistakeReviewTask | null, exercise?: CourseExercise, legacyPrompt?: string): MistakeReviewInteraction | null {
  if (practice) return practice.type === "pairs" ? null : exerciseReviewInteraction({ interaction_type: practice.type, options: practice.options, tokens: practice.tokens });
  if (check) return exerciseReviewInteraction({ interaction_type: "choice", options: check.options });
  if (snapshot?.interaction) return snapshot.interaction;
  // A restored ID can refer to a different exercise. Use only the matching task.
  if (exercise && (snapshot?.prompt.trim() === `${exercise.question}\n${exercise.instruction}`.trim() || (!snapshot && legacyPrompt?.startsWith(`${exercise.lesson_title} · ${exercise.question}\n${exercise.instruction}\nВаш ответ:`)))) return exerciseReviewInteraction(exercise);
  return null;
}
