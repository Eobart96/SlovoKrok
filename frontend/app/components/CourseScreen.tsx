"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { a1CourseModules } from "../data/a1Course";
import { getCourseModule } from "../data/courseEngine";
import { clearCourseMistakes } from "../data/courseGenerationScope";
import { orderedModuleLessons as getOrderedModuleLessons } from "../data/courseEngine";
import { type CourseLesson, type CourseModule } from "../data/courseTypes";
import { taskMistakeSource, type TaskOpenRequest } from "../data/taskMistakes";
import type { LearningMode } from "../data/learningMode";
import { useCourseScreenModel } from "../hooks/useCourseScreenModel";
import { useCourseSession, type CourseSession } from "../hooks/useCourseSession";
import { CourseListening } from "./CourseListening";
import { CourseMaterialView } from "./CourseMaterialView";
import { CourseReinforcementView } from "./CourseReinforcementView";
import { CourseTopicsView } from "./CourseTopicsView";
import { markTopicRulesReviewed } from "../data/frequentMistakeTopics";
import { CourseFinalView, CourseReviewView } from "./CourseProgressViews";
import { LearnerProfileSettings } from "./LearnerProfileSettings";

const CourseExercises = dynamic(() => import("./CourseExercises").then((module) => module.CourseExercises));
const CourseReading = dynamic(() => import("./CourseReading").then((module) => module.CourseReading));
const CourseVocabulary = dynamic(() => import("./CourseVocabulary").then((module) => module.CourseVocabulary));
const CourseHomework = dynamic(() => import("./CourseHomework").then((module) => module.CourseHomework));
const CourseCheatSheets = dynamic(() => import("./CourseCheatSheets").then((module) => module.CourseCheatSheets));
const CourseStatsPanel = dynamic(() => import("./CourseStatsPanel").then((module) => module.CourseStatsPanel));
const CourseBackupPanel = dynamic(() => import("./CourseBackupPanel").then((module) => module.CourseBackupPanel));
const CourseAppearanceControls = dynamic(() => import("./CourseAppearanceControls").then((module) => module.CourseAppearanceControls));
const SettingsPanel = dynamic(() => import("./SettingsPanel").then((module) => module.SettingsPanel));

type CourseView = "topics" | "live" | "material" | "listening" | "cheats" | "exercises" | "reading" | "vocabulary" | "homework" | "reinforcement" | "review" | "final" | "stats";
type ModuleArea = "learning" | "live" | "cheats" | "exercises" | "reading" | "vocabulary" | "homework" | "review";
const settingsSectionsStorageKey = "slovokrok-settings-sections-v1";
type SettingsSection = "appearance" | "backup" | "mistakes";
const defaultSettingsSections: Record<SettingsSection, boolean> = { appearance: false, backup: false, mistakes: false };

type CourseScreenProps = { learningMode: LearningMode; requestedArea?: ModuleArea; onAreaChange?: (area: ModuleArea) => void; settingsOpen?: boolean; onSettingsClose?: () => void; themeControl?: ReactNode };

export function CourseScreen(props: CourseScreenProps) {
  // A1-only production build: the course catalog is a single static level.
  const session = useCourseSession();
  return <CourseScreenContent {...props} session={session} courseCatalog={a1CourseModules} />;
}

function CourseScreenContent({ learningMode, requestedArea = "learning", onAreaChange, settingsOpen = false, onSettingsClose = () => {}, themeControl, session, courseCatalog }: CourseScreenProps & { session: CourseSession; courseCatalog: CourseModule[] }) {
  const [view, setView] = useState<CourseView>("topics");
  const [exerciseOpenRequest, setExerciseOpenRequest] = useState<TaskOpenRequest | null>(null);
  const [homeworkOpenRequest, setHomeworkOpenRequest] = useState<TaskOpenRequest | null>(null);
  const taskRequestNonce = useRef(0);
  const [topicGroup, setTopicGroup] = useState("root");
  const [manualPreview, setManualPreview] = useState<{ lessonSlug: string; step: number } | null>(null);
  const [materialRevision, setMaterialRevision] = useState(0);
  const [settingsSections, setSettingsSections] = useState(defaultSettingsSections);
  const [settingsSectionsReady, setSettingsSectionsReady] = useState(false);
  const testDestination = useRef<CourseView | null>(null);
  const { activeLevel, activeModule, selectedSlug, fontSize, progress, lessonSteps, checkSelections, practiceAnswers, practiceResults, mistakes, finalSelections, lessonSummaries, personalCheatSheets, setActiveModule, setSelectedSlug, setPersonalCheatSheets, persistenceError } = session;

  const courseModules = courseCatalog;
  const { learnerProfile, setLearnerProfile, profileError, profileReady, courseLessons, levelMistakes, canonicalModule, activeCourseModule, liveLesson, orderedModuleLessons, displayLessonNumber, selectedLesson, progressController, allLessonsCompleted, generatedMistakeHints, mistakesDisabled, recordedMistakeIds, recordTaskMistake, checkTaskMistake, completedCount, reinforcementPractices, activeLessonSlugs, activeMistakes, dueMistakes, totalPracticeCount, correctPracticeCount, accuracy, finalQuestions, finalCompleted, finalScore, finalPassed, currentSummary, finalPassingPercent } = useCourseScreenModel(courseModules, session);
  const openTaskMistake = (id: string) => {
    const source = taskMistakeSource(id);
    if (!source) return;
    const request = { id: source.id, nonce: ++taskRequestNonce.current };
    const area = source.kind === "exercise" ? "exercises" : "homework";
    if (source.kind === "exercise") setExerciseOpenRequest(request);
    else setHomeworkOpenRequest(request);
    setView(area);
    onAreaChange?.(area);
  };

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(settingsSectionsStorageKey) ?? "{}");
      if (saved && typeof saved === "object" && !Array.isArray(saved)) {
        setSettingsSections(Object.fromEntries(Object.entries(defaultSettingsSections).map(([section, fallback]) => [section, typeof (saved as Record<string, unknown>)[section] === "boolean" ? (saved as Record<string, boolean>)[section] : fallback])) as Record<SettingsSection, boolean>);
      }
    } catch { /* Invalid saved UI state falls back to the defaults. */ }
    setSettingsSectionsReady(true);
  }, []);

  useEffect(() => {
    if (!settingsSectionsReady) return;
    try { window.localStorage.setItem(settingsSectionsStorageKey, JSON.stringify(settingsSections)); }
    catch { /* Section state still applies until this tab is closed. */ }
  }, [settingsSections, settingsSectionsReady]);

  const changeSettingsSection = (section: SettingsSection, open: boolean) => {
    setSettingsSections((current) => current[section] === open ? current : { ...current, [section]: open });
  };

  useEffect(() => {
    if (requestedArea === "learning" && testDestination.current) {
      setView(testDestination.current);
      testDestination.current = null;
      return;
    }
    if (requestedArea === "learning") { setView("topics"); return; }
    if (requestedArea === "live") { setView(learningMode === "online" ? "live" : "topics"); return; }
    setView(requestedArea === "cheats" ? "cheats" : requestedArea === "exercises" ? "exercises" : requestedArea === "reading" ? "reading" : requestedArea === "vocabulary" ? "vocabulary" : requestedArea === "homework" ? "homework" : "review");
  }, [requestedArea]);

  useEffect(() => {
    if (learningMode === "offline" && view === "live") { setView("topics"); onAreaChange?.("learning"); }
  }, [learningMode, view, onAreaChange]);

  const openTestView = (destination: CourseView) => {
    if (requestedArea !== "learning" && onAreaChange) {
      testDestination.current = destination;
      onAreaChange("learning");
    }
    setView(destination);
  };

  const openMaterial = (lesson: CourseLesson) => {
    setManualPreview(null);
    setSelectedSlug(lesson.slug);
    progressController.actions.startLesson(lesson);
    setView("material");
  };
  const selectModule = (moduleOrder: number) => {
    const nextModule = getCourseModule(courseModules, moduleOrder);
    setActiveModule(nextModule.order);
    setTopicGroup("root");
    setSelectedSlug(nextModule.lessons[0].slug);
    setView("topics");
  };

  const continueAfterSummary = () => {
    const nextLesson = orderedModuleLessons[displayLessonNumber(selectedLesson)];
    if (nextLesson) openMaterial(nextLesson);
    else setView("final");
  };
  return (
    <>
    {session.readOnly && <div role="status" className="course-persistence-error"><p>{persistenceError || "Курс занят другой вкладкой или сохраняет данные. Дождитесь завершения операции либо закройте другую вкладку курса."}</p>{persistenceError && (session.canDiscardLocalChanges ? <button type="button" onClick={() => { if (window.confirm("Удалить несохранённые изменения этой вкладки и загрузить более новую сохранённую версию?")) session.discardLocalChanges(); }}>Загрузить сохранённую версию</button> : <button type="button" onClick={() => window.location.reload()}>Перезагрузить страницу</button>)}</div>}
    <section className="course" inert={session.readOnly} data-font-size={fontSize} aria-labelledby="course-title" data-report-view={view} data-report-module={activeCourseModule.title} data-report-lesson={selectedLesson.title} data-report-step={view === "material" ? (manualPreview?.step ?? lessonSteps[selectedLesson.slug] ?? 0) + 1 : undefined}>
      <header className="course-hero">
        <div className="course-hero-content">
          <label className="course-module-switcher">
            <span>Учебный модуль</span>
            <select value={activeModule} onChange={(event) => selectModule(Number(event.target.value))} aria-label="Выберите учебный модуль">
              {courseModules.map((module) => <option value={module.order} key={module.slug}>{module.title}</option>)}
            </select>
          </label>
          <span className="course-kicker">Интерактивный курс · {activeCourseModule.level.replace("Slovak ", "")}</span>
          <h2 id="course-title">{activeCourseModule.title}</h2>
          <p>{activeCourseModule.description}</p>
        </div>
        <div className="course-progress" aria-label={`Завершено ${completedCount} из ${activeCourseModule.lessons.length} тем`}>
          <strong>{completedCount}/{activeCourseModule.lessons.length}</strong>
          <span>тем завершено</span>
          <div><i style={{ width: `${(completedCount / activeCourseModule.lessons.length) * 100}%` }} /></div>
        </div>
      </header>
      {persistenceError && <p className="course-persistence-error" role="alert">Данные временно не синхронизированы с базой: {persistenceError}</p>}

      {requestedArea === "learning" && <nav className="course-breadcrumbs" aria-label={`Навигация обучения ${activeCourseModule.title}`}>
        <button type="button" className={view === "topics" ? "active" : ""} onClick={() => setView("topics")}>Темы</button>
        <span>›</span>
        <button type="button" className={view === "material" ? "active" : ""} disabled={view === "topics"} onClick={() => setView("material")}>Материал</button>
        <span>›</span>
        <button type="button" className={view === "reinforcement" ? "active" : ""} disabled={progress[selectedLesson.slug] === "not_started"} onClick={() => setView("reinforcement")}>Закрепление</button>
        <span>·</span>
        <button type="button" className={view === "final" ? "active" : ""} disabled={!allLessonsCompleted} onClick={() => setView("final")}>Итоговый тест</button>
        <span>·</span>
        <button type="button" className={view === "stats" ? "active" : ""} onClick={() => setView("stats")}>Статистика</button>
      </nav>}

      {view === "topics" && <CourseTopicsView
        model={{ module: activeCourseModule, lessons: orderedModuleLessons, selectedGroupId: topicGroup, progress, mistakeCount: Object.keys(levelMistakes).length, activeMistakeCount: activeMistakes.length, finalCompleted, finalPassed, finalScore, finalQuestionCount: finalQuestions.length, completedCount, accuracy, correctPracticeCount, totalPracticeCount }}
        actions={{
          selectGroup: setTopicGroup,
          openLesson: openMaterial,
          openReview: () => setView("review"),
          openFinal: () => setView("final"),
          openStats: () => setView("stats"),
        }}
      />}
      <div hidden={view !== "cheats"}><CourseCheatSheets key={activeLevel} modules={courseModules}
        completedLessonSlugs={courseLessons.filter((lesson) => progress[lesson.slug] === "completed").map((lesson) => lesson.slug)}
        personalCheatSheets={personalCheatSheets}
        setPersonalCheatSheets={setPersonalCheatSheets}
        openLesson={(moduleOrder, lesson) => { setActiveModule(moduleOrder); setSelectedSlug(lesson.slug); openTestView("material"); }}
      /></div>
      <div hidden={view !== "exercises"}><CourseExercises modules={courseModules} key={`${activeLevel}:${materialRevision}`} completedLessonSlugs={courseLessons.filter((lesson) => progress[lesson.slug] === "completed").map((lesson) => lesson.slug)} mistakeHints={generatedMistakeHints} learningMode={learningMode} recordedMistakeIds={recordedMistakeIds} mistakesDisabled={mistakesDisabled} onRecordMistake={recordTaskMistake} onTaskChecked={checkTaskMistake} openRequest={exerciseOpenRequest} /></div>
      <div hidden={view !== "reading"}><CourseReading active={view === "reading" && !settingsOpen} modules={courseModules} key={`${activeLevel}:${materialRevision}`} completedLessonSlugs={courseLessons.filter((lesson) => progress[lesson.slug] === "completed").map((lesson) => lesson.slug)} learningMode={learningMode} /></div>
      <div hidden={view !== "vocabulary"}><CourseVocabulary key={activeLevel} modules={courseModules} completedLessonSlugs={courseLessons.filter((lesson) => progress[lesson.slug] === "completed").map((lesson) => lesson.slug)} /></div>
      <div hidden={view !== "homework"}><CourseHomework modules={courseModules} key={`${activeLevel}:${materialRevision}`} completedLessonSlugs={courseLessons.filter((lesson) => progress[lesson.slug] === "completed").map((lesson) => lesson.slug)} mistakeHints={generatedMistakeHints} learningMode={learningMode} personalCheatSheets={personalCheatSheets} recordedMistakeIds={recordedMistakeIds} mistakesDisabled={mistakesDisabled} onRecordMistake={recordTaskMistake} onTaskChecked={checkTaskMistake} openRequest={homeworkOpenRequest} /></div>

      {view === "listening" && <CourseListening key={selectedLesson.slug} lesson={selectedLesson} back={() => setView("material")} />}
      {view === "material" && selectedLesson.listening?.length && <button type="button" className="course-listening-launch" onClick={() => setView("listening")}>Послушать сообщения</button>}
      {view === "material" && <CourseMaterialView
        model={{ activeModule: activeCourseModule, lessons: orderedModuleLessons, selectedLesson, progress, lessonStep: manualPreview?.lessonSlug === selectedLesson.slug ? manualPreview.step : lessonSteps[selectedLesson.slug] ?? 0, practiceAnswers, practiceResults, checkSelections, reinforcementPractices, manualPreview: manualPreview?.lessonSlug === selectedLesson.slug }}
        actions={{
          openLesson: openMaterial,
          setStep: (step) => manualPreview?.lessonSlug === selectedLesson.slug ? setManualPreview({ lessonSlug: selectedLesson.slug, step }) : progressController.actions.setLessonStep(step),
          updatePractice: manualPreview ? () => {} : progressController.actions.updatePractice,
          checkPractice: manualPreview ? () => {} : progressController.actions.checkPractice,
          selectKnowledgeAnswer: manualPreview ? () => {} : progressController.actions.selectKnowledgeAnswer,
          checkAllReinforcement: manualPreview ? () => {} : progressController.actions.checkAllReinforcement,
          resetLesson: (lesson) => { if (progressController.actions.resetLesson(lesson)) setView("topics"); },
          backToTopics: () => { setManualPreview(null); setView("topics"); },
          openChat: () => setView("reinforcement"),
          finishInteractiveAssessment: () => { progressController.actions.finishReinforcement(); setView("reinforcement"); },
        }}
      />}
      <div hidden={view !== "review"}><CourseReviewView
        learningMode={learningMode} disabled={mistakesDisabled} onChecked={checkTaskMistake} onRulesReviewed={(lessonSlug) => { if (!mistakesDisabled) session.setMistakes((current) => markTopicRulesReviewed(current, lessonSlug)); }}
        key={activeLevel} model={{ mistakes: levelMistakes, modules: courseModules, savedAnswers: { ...finalSelections, ...checkSelections, ...practiceAnswers }, level: activeLevel }}
        actions={{ openTask: openTaskMistake, openTheory: (targetModule, lesson) => { setManualPreview(null); setActiveModule(targetModule.order); setSelectedSlug(lesson.slug); session.setLessonSteps((current) => ({ ...current, [lesson.slug]: 0 })); setTopicGroup("root"); openTestView("material"); }, openMistake: (targetModule, lesson, mistake) => { setManualPreview(null); setActiveModule(targetModule.order); setTopicGroup("root"); progressController.actions.openMistake(lesson, mistake); openTestView("material"); }, back: () => { setView("topics"); onAreaChange?.("learning"); } }}
      /></div>
      {view === "final" && <CourseFinalView
        model={{ module: activeCourseModule, moduleCount: Math.max(...courseModules.map((module) => module.order)), lessons: orderedModuleLessons, questions: finalQuestions, selections: finalSelections, completed: finalCompleted, passingPercent: finalPassingPercent }}
        actions={{
          selectAnswer: progressController.actions.selectFinalAnswer,
          submit: progressController.actions.submitFinal,
          startAttempt: progressController.actions.startFinalAttempt,
          back: () => setView("topics"),
          openLesson: openMaterial,
          nextModule: () => selectModule(activeModule + 1),
        }}
      />}
      {view === "stats" && <CourseStatsPanel
        modules={courseModules}
        module={activeCourseModule}
        lessons={orderedModuleLessons}
        progress={progress}
        practiceResults={practiceResults}
        checkSelections={checkSelections}
        mistakes={levelMistakes}
        summaries={lessonSummaries}
        completedCount={completedCount}
        accuracy={accuracy}
        correctPracticeCount={correctPracticeCount}
        totalPracticeCount={totalPracticeCount}
        dueCount={dueMistakes.length}
        back={() => setView("topics")}
        reset={() => { if (progressController.actions.resetModule()) setView("topics"); }}
      />}
      {view === "reinforcement" && <CourseReinforcementView
        model={{ lesson: selectedLesson, lessonNumber: displayLessonNumber(selectedLesson), lessonCount: orderedModuleLessons.length, summary: currentSummary, practices: reinforcementPractices, practiceAnswers, practiceResults }}
        actions={{
          backToMaterial: () => setView("material"),
          updatePractice: progressController.actions.updatePractice,
          checkPractice: progressController.actions.checkPractice,
          checkAll: progressController.actions.checkAllReinforcement,
          finish: progressController.actions.finishReinforcement,
          continueAfterSummary,
        }}
      />}
    </section>
    {settingsOpen && <SettingsPanel
      open={settingsOpen}
      profile={profileReady ? <LearnerProfileSettings aiEnabled={false} profile={learnerProfile} onSaved={setLearnerProfile} loadError={profileError} /> : <p>Загружаю профиль…</p>}
      onClose={onSettingsClose}
      settingsSections={settingsSections}
      onSettingsSectionChange={changeSettingsSection}
      appearance={<div className="course-test-grid course-settings-appearance"><CourseAppearanceControls session={session} showTitle={false} themeControl={themeControl} /></div>}
      mistakes={<div className="course-mistake-settings"><p>Сохранено ошибок {activeLevel}: {Object.keys(levelMistakes).length}. Удаление очистит активные и закреплённые ошибки и план повторения только уровня {activeLevel}. Прогресс уроков, ответы и задания сохранятся.</p><button type="button" disabled={session.readOnly || Boolean(persistenceError) || !Object.keys(levelMistakes).length} onClick={() => { if (!session.readOnly && !persistenceError && window.confirm(`Удалить ошибки и план повторения только уровня ${activeLevel}? Ошибки другого уровня, прогресс уроков и задания останутся. Отменить удаление можно только восстановлением резервной копии.`)) session.setMistakes((current) => clearCourseMistakes(courseModules, current)); }}>Удалить ошибки {activeLevel}</button>{persistenceError && <p role="alert">Сначала устраните ошибку сохранения курса.</p>}</div>}
      backup={<CourseBackupPanel session={session} onRestored={() => { setMaterialRevision((current) => current + 1); setManualPreview(null); setTopicGroup("root"); setExerciseOpenRequest(null); setHomeworkOpenRequest(null); setView("topics"); onAreaChange?.("learning"); }} open={settingsSections.backup} onOpenChange={(open) => changeSettingsSection("backup", open)} />}
    />}
    </>
  );
}
