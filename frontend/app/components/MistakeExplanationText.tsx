"use client";

import { useEffect, useState } from "react";
import { explainCourseMistake } from "../lib/api";
import { isGenericMistakeExplanation, mistakeDifference } from "../data/mistakeExplanation";

export function MistakeExplanationText({ prompt, answer, reference, explanation, online, cache }: {
  prompt: string; answer: string; reference: string; explanation: string; online: boolean;
  cache: Map<string, Promise<string>>;
}) {
  const [detail, setDetail] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  const generic = isGenericMistakeExplanation(explanation);
  useEffect(() => {
    setDetail(""); setError(""); setLoading(false);
    if (!online || !generic || !answer.trim()) return;
    let cancelled = false;
    const key = JSON.stringify([prompt, answer, reference]);
    setLoading(true); setError("");
    let request = cache.get(key);
    if (!request) {
      request = explainCourseMistake({ prompt, learner_answer: answer, reference_answer: reference }).then((result) => result.explanation);
      cache.set(key, request);
    }
    void request.then((text) => { if (!cancelled) setDetail(text); }).catch((cause) => {
      if (cache.get(key) === request) cache.delete(key);
      if (!cancelled) setError(cause instanceof Error ? cause.message : "Не удалось получить подробное объяснение.");
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [prompt, answer, reference, online, generic, cache, retry]);
  return <>
    <p style={{ whiteSpace: "pre-wrap" }}>{mistakeDifference(answer, reference)}</p>
    {!generic && <p style={{ whiteSpace: "pre-wrap" }}>{explanation}</p>}
    {online && generic && detail && <p style={{ whiteSpace: "pre-wrap" }}>{detail}</p>}
    {online && generic && loading && <p role="status">Преподаватель разбирает вашу ошибку…</p>}
    {online && generic && error && <div><p role="alert">Подробный разбор сейчас недоступен: {error}</p><button type="button" onClick={() => setRetry((value) => value + 1)}>Получить объяснение ещё раз</button></div>}
    {!online && generic && <p>Выше показаны различия с образцом. Правило можно повторить в материалах темы.</p>}
  </>;
}
