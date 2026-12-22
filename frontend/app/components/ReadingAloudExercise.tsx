"use client";

import { useMemo, useRef, useState } from "react";
import { assessReadAloud, compareReadAloud } from "../data/readingAloud";
import { ReadingDictation } from "./ReadingDictation";

export function ReadingAloudExercise({ text, active, disabled, combined, onContinue }: { text: string; active: boolean; disabled: boolean; combined: boolean; onContinue: () => void }) {
  const [transcript, setTranscript] = useState("");
  const transcriptBuffer = useRef("");
  const [listening, setListening] = useState(false);
  const [take, setTake] = useState(0);
  const [limitReached, setLimitReached] = useState(false);
  const locked = disabled || !active || listening;
  const comparison = useMemo(() => !listening && transcript.trim() ? compareReadAloud(text, transcript) : null, [listening, text, transcript]);
  const assessment = comparison ? assessReadAloud(comparison) : null;

  return <section className="reading-practice-card reading-aloud-exercise" aria-label="Чтение вслух по-словацки">
    {combined && <ol className="reading-aloud-steps" aria-label="Этапы упражнения"><li aria-current="step"><span>1</span> Чтение вслух</li><li><span>2</span> Пересказ по-русски</li></ol>}
    <div className="reading-aloud-heading"><h5>Прочитайте текст вслух по-словацки</h5><p>Включите микрофон, прочитайте текст выше и остановите запись. Оценка появится автоматически.</p></div>
    <ReadingDictation key={take} active={active} disabled={disabled || limitReached} language="sk-SK" onListeningChange={setListening} onText={(phrase) => {
      const next = transcriptBuffer.current + (transcriptBuffer.current ? " " : "") + phrase;
      transcriptBuffer.current = next.slice(0, 16000);
      setTranscript(transcriptBuffer.current);
      if (next.length >= 16000) setLimitReached(true);
    }} />
    <p className="reading-aloud-note">Сравниваем слова, а не произношение. Распознавание может ошибаться.</p>
    {limitReached && <p role="status">Достигнут предел записи. Начните чтение заново.</p>}
    {transcript && !comparison && <div className="reading-aloud-transcript"><strong>Распознанный текст</strong><p lang="sk">{transcript}</p></div>}
    {comparison && <div className="reading-aloud-comparison">
      {comparison.tooLong ? <p role="status">Текст слишком длинный для автоматического сравнения. Сравните запись с текстом самостоятельно.</p> : <>
        <div className="reading-aloud-result" role="status">
          {assessment ? <><strong>Чтение: {assessment.score}/100</strong><span>Оценка по распознанным словам · без оценки произношения</span><p>{assessment.feedback}</p><span>Совпало по порядку: {comparison.matched} из {comparison.original.length} слов. Не совпало в тексте: {assessment.unmatched}. Лишние или заменённые в записи: {assessment.extra}.</span></> : <strong>Для оценки не удалось распознать слова. Попробуйте прочитать текст ещё раз.</strong>}
        </div>
        <p className="reading-aloud-legend"><mark>Выделены различия</mark> — проверьте эти места. Это могут быть ошибки распознавания.</p>
      </>}
      <div className="reading-aloud-columns">
        <section aria-label="Исходный текст"><strong>В тексте</strong><p lang="sk">{comparison.tooLong ? text : comparison.original.map((word, index) => <span key={index}>{index > 0 ? " " : ""}{word.changed ? <mark>{word.text}</mark> : word.text}</span>)}</p></section>
        <section aria-label="Распознанный текст"><strong>Распознано</strong><p lang="sk">{comparison.tooLong ? transcript : comparison.recognized.map((word, index) => <span key={index}>{index > 0 ? " " : ""}{word.changed ? <mark>{word.text}</mark> : word.text}</span>)}</p></section>
      </div>
    </div>}
    <div className="reading-aloud-actions">
      {combined && <button className="reading-aloud-primary" type="button" disabled={locked || !transcript.trim()} onClick={onContinue}>К пересказу →</button>}
      {transcript && <button type="button" disabled={locked} onClick={() => { transcriptBuffer.current = ""; setTranscript(""); setLimitReached(false); setTake((current) => current + 1); }}>Прочитать заново</button>}
    </div>
    <details className="reading-aloud-help"><summary>Как считается оценка?</summary><p>100 баллов — все слова распознаны в исходном порядке. Пропуски, замены, повторы и лишние слова снижают балл. Пунктуация, регистр и написание диакритики не влияют на совпадение. Распознавание может ошибаться даже при правильном чтении; оценка не проверяет произношение, ударение или интонацию по звуку. Запись и оценка не сохраняются в результатах пересказа.</p></details>
    {combined ? <>
      <details><summary>Не получается включить микрофон?</summary><p>Прочитайте текст вслух самостоятельно, затем перейдите к пересказу. Автоматического подтверждения чтения в этом случае нет.</p><button type="button" disabled={locked} onClick={onContinue}>Я прочитал вслух самостоятельно — к пересказу</button></details>
    </> : <p>После чтения можно начать заново или выбрать другой текст. Запись и сравнение не сохраняются в результатах пересказа.</p>}
  </section>;
}
