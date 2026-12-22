function words(value: string): string[] {
  return value.normalize("NFC").toLocaleLowerCase("sk").match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function isGenericMistakeExplanation(value: string): boolean {
  return !value.trim() || /Ответ (?:не совпал|отличается|совпадает).*эталон|Сравните свой вариант с исправлением/u.test(value);
}

export function mistakeDifference(answer: string, reference: string): string {
  if (!answer.trim()) return "Прежний ответ не сохранён: сравните новый ответ с образцом после проверки.";
  const actual = words(answer);
  const expected = words(reference);
  if (actual.join(" ") === expected.join(" ")) return "Слова и их порядок совпадают с образцом. Различие может быть в знаках препинания или способе записи ответа; само по себе оно не доказывает грамматическую ошибку.";
  const sorted = (items: string[]) => [...items].sort().join("\u0000");
  if (actual.length && sorted(actual) === sorted(expected)) {
    const position = actual.findIndex((word, index) => word !== expected[index]);
    return `Все слова из образца присутствуют, но стоят в другом порядке. Первое отличие — слово ${position + 1}: у вас «${actual[position]}», в образце «${expected[position]}». Сравните начало: «${actual.slice(0, 4).join(" ")}» → «${expected.slice(0, 4).join(" ")}». Это различие с образцом; допустимость другого порядка зависит от контекста.`;
  }
  const strip = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "");
  if (strip(actual.join(" ")) === strip(expected.join(" "))) return `Различаются знаки над буквами: «${answer}» → «${reference}». В словацком á, é, í и другие буквы с диакритикой могут менять звучание, форму и значение слова.`;
  const missing = [...expected];
  const extra: string[] = [];
  for (const word of actual) { const index = missing.indexOf(word); if (index >= 0) missing.splice(index, 1); else extra.push(word); }
  return [extra.length ? `В вашем ответе: «${extra.slice(0, 12).join(", ")}».` : "", missing.length ? `В образце на их месте или дополнительно: «${missing.slice(0, 12).join(", ")}».` : "", "Сравните эти слова и их формы в полном предложении."].filter(Boolean).join(" ");
}
