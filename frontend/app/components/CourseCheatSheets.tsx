"use client";

import { type Dispatch, type SetStateAction, useMemo, useState } from "react";

import { type CourseLesson, type CourseModule } from "../data/courseTypes";
import { type PersonalCheatSheet } from "../lib/api";

type CheatSheetLesson = { lesson: CourseLesson; moduleOrder: number; moduleTitle: string };

export function CourseCheatSheets({ modules, completedLessonSlugs, openLesson }: {
  modules: CourseModule[];
  completedLessonSlugs: string[];
  personalCheatSheets: PersonalCheatSheet[];
  setPersonalCheatSheets: Dispatch<SetStateAction<PersonalCheatSheet[]>>;
  openLesson: (moduleOrder: number, lesson: CourseLesson) => void;
}) {
  const [moduleFilter, setModuleFilter] = useState("all");
  const [query, setQuery] = useState("");
  const completed = useMemo(() => new Set(completedLessonSlugs), [completedLessonSlugs]);
  const sheets = useMemo<CheatSheetLesson[]>(() => modules.flatMap((module) =>
    module.lessons
      .filter((lesson) => completed.has(lesson.slug))
      .map((lesson) => ({ lesson, moduleOrder: module.order, moduleTitle: module.title })),
  ), [completed, modules]);
  const normalizedQuery = query.trim().toLocaleLowerCase("ru-RU");
  const visible = sheets.filter(({ lesson, moduleOrder }) =>
    (moduleFilter === "all" || moduleOrder === Number(moduleFilter))
    && (!normalizedQuery || `${lesson.title} ${lesson.slovakTitle} ${lesson.theory.summary}`.toLocaleLowerCase("ru-RU").includes(normalizedQuery)),
  );
  const availableModules = modules.filter((module) => module.lessons.some((lesson) => completed.has(lesson.slug)));
  return <section className="course-cheats" aria-labelledby="course-cheats-title">
    <header className="course-section-heading">
      <div><span>Быстрое повторение</span><h3 id="course-cheats-title">Шпаргалки</h3></div>
      <p>Короткие правила, примеры и план повторения по завершённым темам.</p>
    </header>

    {sheets.length === 0 ? <div className="course-empty"><strong>Шпаргалок пока нет</strong><p>Завершите первую тему — её краткая памятка появится здесь автоматически.</p></div> : <>
      <div className="course-cheats-toolbar">
        <label><span>Модуль</span><select aria-label="Модуль шпаргалок" value={moduleFilter} onChange={(event) => setModuleFilter(event.target.value)}>
          <option value="all">Все пройденные модули</option>
          {availableModules.map((module) => <option value={module.order} key={module.slug}>{module.title}</option>)}
        </select></label>
        <label><span>Найти тему</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Например: падежи" /></label>
        <strong>{visible.length} из {sheets.length}</strong>
      </div>

      {visible.length === 0 ? <div className="course-empty"><strong>Ничего не найдено</strong><p>Измените запрос или выберите другой модуль.</p></div> : <div className="course-cheats-list">
        {visible.map(({ lesson, moduleOrder, moduleTitle }) => <details className="course-cheat-card" key={lesson.slug}>
          <summary><span>Модуль {moduleOrder}</span><div><strong>{lesson.title}</strong><small lang="sk">{lesson.slovakTitle}</small></div></summary>
          <div className="course-cheat-content">
            <section className="course-cheat-summary"><span>Суть темы</span><p>{lesson.theory.summary}</p></section>
            <section><h4>Главные правила</h4><ul>{lesson.theory.rules.map((rule) => <li key={rule}>{rule}</li>)}</ul></section>
            <section><h4>Примеры</h4><div className="course-cheat-examples">{lesson.theory.examples.map((example, index) => <article key={`${index}:${example.slovak}`}><strong lang="sk">{example.slovak}</strong><span>{example.russian}</span><small>{example.explanation}</small></article>)}</div></section>
            <section className="course-cheat-plan"><h4>План действий</h4><ol><li>Прочитайте правила и назовите главное своими словами.</li><li>Закройте перевод и повторите словацкие примеры вслух.</li><li>Проверьте себя: {lesson.goals.join("; ").toLocaleLowerCase("ru-RU")}.</li></ol></section>
            <footer><span>{moduleTitle}</span><button type="button" onClick={() => openLesson(moduleOrder, lesson)}>Открыть полную тему →</button></footer>
          </div>
        </details>)}
      </div>}
    </>}
  </section>;
}
