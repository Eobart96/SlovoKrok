import assert from "node:assert/strict";
import test from "node:test";
import { courseTaskDisplayText } from "../../app/data/courseTaskDisplay.ts";

test("task display hides base pack counters without changing stored titles", () => {
  for (const counter of ["1/20", "20/20", "2/2"]) {
    const stored = `[Базовый пакет · ${counter}] Название задания`;
    assert.equal(courseTaskDisplayText(stored), "Название задания");
    assert.equal(stored, `[Базовый пакет · ${counter}] Название задания`);
  }
});

test("task display preserves ordinary bracket text and existing A2 cleanup", () => {
  for (const title of ["Обычное задание", "[Пример] Название", "Текст [Базовый пакет · 1/20]", "[Базовый пакет] Название"]) {
    assert.equal(courseTaskDisplayText(title), title);
  }
  assert.equal(courseTaskDisplayText("A2 · 1.2 · 3. Название"), "Название");
  assert.equal(courseTaskDisplayText("[Практика A2 · 1.2 · 1/10] Название"), "Название");
});
