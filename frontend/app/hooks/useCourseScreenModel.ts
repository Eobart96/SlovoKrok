"use client";

import { useEffect, useMemo, useState } from "react";
import { getCourseModule, orderedModuleLessons as getOrderedModuleLessons } from "../data/courseEngine";
import { filterCourseMistakes } from "../data/courseGenerationScope";
import { completeMistakeReview, nextMistakeRecord } from "../data/courseProgress";
import { personalizeModule } from "../data/personalizeCourse";
import type { CourseLesson, CourseModule } from "../data/courseTypes";
import type { TaskMistakeInput } from "../data/taskMistakes";
import { emptyLearnerProfile, getLearnerProfile } from "../lib/api";
import { useCourseProgressController } from "./useCourseProgressController";
import type { CourseSession } from "./useCourseSession";

/** Shared course model. Edition screens only select available modules and controls. */
export function useCourseScreenModel(courseModules: CourseModule[], session: CourseSession) {
  const { activeModule, selectedSlug, mistakes, persistenceError } = session;
  const [learnerProfile, setLearnerProfile] = useState(emptyLearnerProfile);
  const [profileError, setProfileError] = useState("");
  const [profileReady, setProfileReady] = useState(false);
  useEffect(() => { let cancelled = false; void getLearnerProfile().then((profile) => { if (!cancelled) setLearnerProfile(profile); }).catch((cause) => { if (!cancelled) setProfileError(cause instanceof Error ? cause.message : "Не удалось загрузить профиль."); }).finally(() => { if (!cancelled) setProfileReady(true); }); return () => { cancelled = true; }; }, []);
  const courseLessons = courseModules.flatMap((module) => module.lessons);
  const levelMistakes = filterCourseMistakes(courseModules, mistakes);
  const canonicalModule = useMemo(() => getCourseModule(courseModules, activeModule), [courseModules, activeModule]);
  const activeCourseModule = useMemo(() => personalizeModule(canonicalModule, learnerProfile), [canonicalModule, learnerProfile]);
  // AI receives canonical course text; personalized names/cities are not implicit consent to share a profile.
  const liveLesson = canonicalModule.lessons.find((lesson) => lesson.slug === selectedSlug) ?? canonicalModule.lessons[0];
  const orderedModuleLessons = useMemo(() => getOrderedModuleLessons(activeCourseModule), [activeCourseModule]);
  const displayLessonNumber = (lesson: CourseLesson): number => orderedModuleLessons.findIndex((item) => item.slug === lesson.slug) + 1;
  const selectedLesson = useMemo(
    () => activeCourseModule.lessons.find((lesson) => lesson.slug === selectedSlug) ?? activeCourseModule.lessons[0],
    [activeCourseModule, selectedSlug],
  );
  const progressController = useCourseProgressController({ module: activeCourseModule, lesson: selectedLesson, session });
  const { completedCount, reinforcementPractices, activeLessonSlugs, activeMistakes, dueMistakes, totalPracticeCount, correctPracticeCount, accuracy, finalQuestions, finalCompleted, finalScore, finalPassed, currentSummary, finalPassingPercent } = progressController.selectors;
  const allLessonsCompleted = completedCount === activeCourseModule.lessons.length;
  const generatedMistakeHints = Object.values(levelMistakes).filter((mistake) => !mistake.mastered).map((mistake) => ({ lessonSlug: mistake.lessonSlug, text: `${mistake.prompt}: ${mistake.answer}` }));
  const mistakesDisabled = session.readOnly || Boolean(persistenceError);
  const recordedMistakeIds = Object.values(levelMistakes).filter((mistake) => !mistake.mastered).map((mistake) => mistake.id);
  const recordTaskMistake = (input: TaskMistakeInput) => {
    if (mistakesDisabled) return;
    session.setMistakes((current) => {
      if (current[input.id] && !current[input.id].mastered) return current;
      const record = nextMistakeRecord({ ...input, previous: current[input.id], correct: false, nowMs: Date.now() });
      return record ? { ...current, [input.id]: { ...record, ...(input.reviewTask ? { reviewTask: input.reviewTask } : {}) } } : current;
    });
  };
  const checkTaskMistake = (id: string, correct: boolean, reviewTask?: TaskMistakeInput["reviewTask"]) => {
    if (mistakesDisabled) return;
    session.setMistakes((current) => {
      const previous = current[id];
      if (!previous) return current;
      return { ...current, [id]: { ...completeMistakeReview(previous, correct, Date.now()), ...(!correct && reviewTask ? { reviewTask } : {}) } };
    });
  };
  return { learnerProfile, setLearnerProfile, profileError, profileReady, courseLessons, levelMistakes, canonicalModule, activeCourseModule, liveLesson, orderedModuleLessons, displayLessonNumber, selectedLesson, progressController, allLessonsCompleted, generatedMistakeHints, mistakesDisabled, recordedMistakeIds, recordTaskMistake, checkTaskMistake, completedCount, reinforcementPractices, activeLessonSlugs, activeMistakes, dueMistakes, totalPracticeCount, correctPracticeCount, accuracy, finalQuestions, finalCompleted, finalScore, finalPassed, currentSummary, finalPassingPercent };
}
