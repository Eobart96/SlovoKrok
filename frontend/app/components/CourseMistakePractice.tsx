"use client";

import { useEffect, useRef, useState } from "react";
import type { MistakeRecord } from "../data/courseProgress";
import type { CourseModule } from "../data/courseTypes";
import type { MistakeReviewTask } from "../data/taskMistakes";
import type { LearningMode } from "../data/learningMode";
import { buildReinforcementPractices, getPairAnswers, getPairMatches, getPracticeMatch, isPracticeFilled } from "../data/coursePractice";
import { readableMistakeAnswer } from "../data/mistakeReviewContext";
import { taskMistakeKind, taskMistakeSource } from "../data/taskMistakes";
import { checkCourseMistake, getCourseExercises, type CourseExercise, type MistakeReviewAssessment } from "../lib/api";
import { mistakeReviewInteraction } from "../data/mistakeReviewForm";
import { CourseExercisePlayer } from "./CourseExercisePlayer";
import { CoursePairPracticeEditor } from "./CoursePairPracticeEditor";
import { HomeworkAnswerComparison } from "./HomeworkAnswerComparison";
import { MistakeExplanationText } from "./MistakeExplanationText";

function HomeworkMistakeExplanation({ original, corrected, explanation, prompt, online, cache }: { original: string; corrected: string; explanation: string; prompt: string; online: boolean; cache: Map<string, Promise<string>> }) {
  return <div>
    <HomeworkAnswerComparison original={original} corrected={corrected} />
    <article className="course-mistake-explanation">
      <h4>Почему так</h4>
      <MistakeExplanationText key={JSON.stringify([prompt, original, corrected])} prompt={prompt} answer={original} reference={corrected} explanation={explanation} online={online} cache={cache} />
    </article>
  </div>;
}

function reviewTask(mistake: MistakeRecord, modules: CourseModule[], savedAnswers: Record<string, string>, exercises: CourseExercise[]) {
  const lesson = modules.flatMap((module) => module.lessons).find((item) => item.slug === mistake.lessonSlug);
  const practice = lesson && [...lesson.stepPractices, ...buildReinforcementPractices(lesson)].find((item) => item.id === mistake.id);
  const check = lesson && [...lesson.knowledgeChecks, ...lesson.finalChecks].find((item) => item.id === mistake.id);
  // Older manual records put the answer and explanation after this marker.
  const [prompt, previous = ""] = mistake.prompt.split("\nВаш ответ:");
  const snapshot = mistake.reviewTask;
  const source = taskMistakeSource(mistake.id);
  const exercise = source?.kind === "exercise" ? exercises.find((item) => item.id === source.id) : undefined;
  const interaction = mistakeReviewInteraction(practice, check, snapshot, exercise, mistake.prompt);
  const previousAnswer = snapshot?.learnerAnswer ?? (previous.split("\n")[0].trim() || savedAnswers[mistake.id] || "");
  const pairAnswers = practice ? getPairAnswers(practice, previousAnswer) : [];
  const pairMatches = practice ? getPairMatches(practice, previousAnswer) : [];
  const pairs = practice?.pairs?.map((pair, index) => ({ prompt: pair.prompt, answer: pair.answer, previous: pairAnswers[index], correct: pairMatches[index] === "correct" })) ?? [];
  return { pairs, practice, interaction, prompt: practice ? practice.prompt : check?.question ?? snapshot?.prompt ?? (exercise && interaction ? `${exercise.question}\n${exercise.instruction}` : prompt), learnerAnswer: readableMistakeAnswer(previousAnswer), explanation: [practice?.hint, practice?.explanation].filter(Boolean).join("\n") || check?.explanation || snapshot?.explanation || lesson?.theory.summary || "Сравните свой вариант с исправлением и обратите внимание на форму слов.", acceptedAnswers: practice?.acceptableAnswers ?? [], kind: snapshot?.kind ?? (taskMistakeKind(mistake.id) === "homework" ? "open" as const : "exact" as const) };
}

export function CourseMistakePractice({ mistakes, modules, savedAnswers, learningMode, disabled, onChecked, onActiveChange }: { mistakes: Record<string, MistakeRecord>; modules: CourseModule[]; savedAnswers: Record<string, string>; learningMode: LearningMode; disabled: boolean; onChecked: (id: string, correct: boolean, reviewTask?: MistakeReviewTask) => void; onActiveChange: (active: boolean) => void }) {
  const [queue, setQueue] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [stage, setStage] = useState<"understand" | "practice" | "result">("understand");
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<MistakeReviewAssessment | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [exercises, setExercises] = useState<CourseExercise[]>([]);
  const [sourceStatus, setSourceStatus] = useState<"idle" | "loading" | "ready" | "failed">("idle");
  const [editorVersion, setEditorVersion] = useState(0);
  const field = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);
  const explanationCache = useRef(new Map<string, Promise<string>>());
  const current = mistakes[queue[index]];
  const task = current ? reviewTask(current, modules, savedAnswers, exercises) : null;
  const needsSource = Boolean(current && taskMistakeSource(current.id)?.kind === "exercise" && !current.reviewTask?.interaction);
  useEffect(() => {
    if (!needsSource || sourceStatus !== "idle") return;
    setSourceStatus("loading");
    void getCourseExercises().then((items) => {
      setExercises(items); setSourceStatus("ready");
    }).catch(() => { setSourceStatus("failed"); });
  }, [needsSource, sourceStatus]);
  const sourceLoading = needsSource && (sourceStatus === "idle" || sourceStatus === "loading");
  const answerReady = Boolean(task && (task.practice ? isPracticeFilled(task.practice, answer) : answer.trim()));
  const active = Object.values(mistakes).filter((item) => !item.mastered);
  const isDue = (item: MistakeRecord) => !item.dueAt || Date.parse(item.dueAt) <= Date.now();
  const resetStep = (item?: MistakeRecord) => {
    setEditorVersion((value) => value + 1);
    setAnswer(""); setResult(null); setError("");
    setStage(item && (item.reviewStage ?? 0) > 0 && isDue(item) ? "practice" : "understand");
  };
  const start = () => {
    const selected = [...active].sort((a, b) => Number(isDue(b)) - Number(isDue(a)) || b.attempts - a.attempts).slice(0, 5);
    setQueue(selected.map((item) => item.id)); setIndex(0); resetStep(selected[0]);
    onActiveChange(true);
  };
  const stop = () => { setQueue([]); onActiveChange(false); };
  const submit = async () => {
    if (!current || !task || !answerReady || sourceLoading || disabled || busy.current) return;
    busy.current = true; setChecking(true); setError("");
    try {
      const source = taskMistakeSource(current.id);
      const correct = task.practice ? getPracticeMatch(task.practice, answer) === "correct" : false;
      const assessment: MistakeReviewAssessment = task.practice
        ? { is_correct: correct, score: correct ? 100 : 0, corrected_answer: current.answer, explanation: correct ? "Ответ совпадает с эталоном задания." : task.explanation, next_exercise: correct ? "Ошибка исправлена." : "Попробуйте снова." }
        : await checkCourseMistake({ prompt: task.prompt, expected_answer: current.answer, accepted_answers: task.acceptedAnswers, answer: answer.trim(), kind: task.kind, source_exercise_id: source?.kind === "exercise" ? source.id : undefined, assessment_mode: learningMode });
      onChecked(current.id, assessment.is_correct, { ...current.reviewTask, prompt: task.prompt, learnerAnswer: answer.trim(), explanation: task.explanation, kind: task.kind, ...(task.interaction && !task.practice ? { interaction: task.interaction } : {}) }); setResult(assessment); setStage("result");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Не удалось проверить ответ. Ваш ответ сохранён на экране."); }
    finally { busy.current = false; setChecking(false); }
  };
  const insert = (text: string) => {
    const start = field.current?.selectionStart ?? answer.length;
    const end = field.current?.selectionEnd ?? start;
    setAnswer(answer.slice(0, start) + text + answer.slice(end));
    requestAnimationFrame(() => { field.current?.focus(); field.current?.setSelectionRange(start + text.length, start + text.length); });
  };
  if (!queue.length) return <section className="course-mistake-practice" data-report-task-type="mistake" data-report-task-id={current?.id} data-report-stage={stage}><h3>Работа над ошибками</h3><p>Разберите ошибку и ответьте снова. После правильного ответа ошибка исчезнет из списка. До пяти заданий за один подход.</p><button type="button" onClick={start} disabled={disabled || !active.length}>Начать работу над ошибками</button>{!active.length && <p>Активных ошибок нет.</p>}</section>;
  if (index >= queue.length) return <section className="course-mistake-practice" role="status"><h3>Тренировка завершена</h3><p>Вы проработали {queue.length} ошибок. Исправленные ошибки убраны из списка.</p><button type="button" onClick={stop}>К списку ошибок</button></section>;
  if (!current || !task) return <section className="course-mistake-practice" data-report-task-type="mistake" data-report-task-id={current?.id} data-report-stage={stage}><p>Эта ошибка уже удалена.</p><button type="button" onClick={() => { const next = index + 1; setIndex(next); resetStep(mistakes[queue[next]]); }}>Продолжить</button></section>;
  const homework = taskMistakeKind(current.id) === "homework";
  return <section className="course-mistake-practice" data-report-task-type="mistake" data-report-task-id={current?.id} data-report-stage={stage}>
    <div className="course-section-heading"><div><span>Ошибка {index + 1} из {queue.length}</span><h3>{stage === "understand" ? "1. Разобраться" : stage === "practice" ? "2. Попробовать снова" : "3. Закрепить"}</h3></div><button type="button" disabled={checking} onClick={stop}>К списку ошибок</button></div>
    {homework && stage !== "practice" ? <details key={`${current.id}:${stage}`}><summary>Условие домашнего задания</summary><p style={{ whiteSpace: "pre-wrap" }}>{task.prompt}</p></details> : <p style={{ whiteSpace: "pre-wrap" }}>{task.prompt}</p>}
    {stage === "understand" && <>{homework ? <HomeworkMistakeExplanation key={current.id} original={task.learnerAnswer} corrected={current.answer} explanation={task.explanation} prompt={task.prompt} online={learningMode === "online" && !disabled} cache={explanationCache.current} /> : <article className="course-mistake-explanation" style={{ whiteSpace: "pre-wrap" }}><h4>В чём ошибка</h4>{task.learnerAnswer ? <p><b>Ваш прежний ответ:</b>{"\n"}{task.learnerAnswer}</p> : <p>Прежний ответ не сохранён. Ниже — правильный вариант и объяснение.</p>}<p><b>Правильный вариант:</b> {current.answer}</p>{task.pairs.length > 0 && <ol>{task.pairs.map((pair, index) => <li key={index}><b>{pair.prompt}</b><p>{pair.correct ? "Этот пункт верный." : `Нужно исправить: ${pair.previous || "ответ не дан"} → ${pair.answer}`}</p></li>)}</ol>}<b>Почему:</b><MistakeExplanationText key={JSON.stringify([current.id, task.prompt, task.learnerAnswer, current.answer])} prompt={task.prompt} answer={task.learnerAnswer} reference={current.answer} explanation={task.explanation} online={learningMode === "online" && !disabled} cache={explanationCache.current} /></article>}<button type="button" disabled={disabled} onClick={() => { setStage("practice"); setAnswer(""); }}>{homework ? "Исправить свой ответ →" : "Попробовать без подсказки →"}</button></>}
    {stage === "practice" && <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>{homework ? <HomeworkAnswerComparison original={task.learnerAnswer} corrected={current.answer} /> : task.learnerAnswer && <p style={{ whiteSpace: "pre-wrap" }}><b>Ваш прежний ответ:</b>{"\n"}{task.learnerAnswer}</p>}{sourceLoading ? <p role="status">Восстанавливаю форму исходного упражнения…</p> : <><fieldset className="course-mistake-editor" disabled={checking || disabled}><legend>{task.practice?.type === "pairs" ? "Заполните каждый пункт" : "Ваш новый ответ"}</legend>{task.practice?.type === "pairs" ? <CoursePairPracticeEditor key={`${current.id}:${editorVersion}`} practice={task.practice} value={answer} checked={false} onChange={setAnswer} /> : <CourseExercisePlayer key={`${current.id}:${editorVersion}`} exercise={{ ...(task.interaction ?? { interaction_type: "text" }), tokenSeparator: task.practice?.tokenSeparator, showSlovakKeyboard: task.practice?.showSlovakKeyboard }} answer={answer} onAnswerChange={setAnswer} answerRef={field} disabled={checking || disabled} onInsertKey={insert} />}</fieldset>{needsSource && !task.interaction && <p>{sourceStatus === "failed" ? "Не удалось загрузить исходное упражнение. Пока можно ввести ответ текстом." : "Исходная форма задания недоступна. Можно ввести ответ текстом."}</p>}</>}{task.kind === "open" && learningMode === "offline" && <p>Ответ сравнивается с сохранённым образцом. Другая правильная формулировка может потребовать самостоятельной сверки.</p>}<button type="submit" disabled={checking || disabled || sourceLoading || !answerReady}>{checking ? "Проверяю…" : "Проверить ответ"}</button><button type="button" disabled={checking} onClick={() => { setStage("understand"); }}>Разобрать ещё раз</button></form>}
    {error && <p role="alert" className="course-persistence-error">{error}</p>}
    {stage === "result" && result && <div role="status"><h4>{result.is_correct ? "Правильно" : "Нужно исправить"} · {result.score}/100</h4>{result.is_correct ? <p>{result.explanation}</p> : <MistakeExplanationText key={JSON.stringify([current.id, task.prompt, answer, result.corrected_answer])} prompt={task.prompt} answer={answer} reference={result.corrected_answer} explanation={result.explanation} online={learningMode === "online" && !disabled} cache={explanationCache.current} />}{!result.is_correct && <p><b>Исправленный вариант:</b> {result.corrected_answer}</p>}{result.is_correct ? <><p>Ошибка исправлена и убрана из списка.</p><button type="button" onClick={() => { const next = index + 1; setIndex(next); resetStep(mistakes[queue[next]]); }}>{index + 1 === queue.length ? "Завершить тренировку" : "Следующая ошибка →"}</button></> : <><button type="button" onClick={() => { setStage("understand"); setResult(null); }}>Разобраться ещё раз</button><button type="button" onClick={() => { setStage("practice"); setResult(null); setAnswer(""); }}>Попробовать снова</button></>}</div>}
  </section>;
}
