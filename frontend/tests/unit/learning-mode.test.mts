import assert from "node:assert/strict";
import test from "node:test";
import { browserLearningMode, changeBrowserLearningMode, learningModeStorageKey, readLearningMode, requestUsesAi } from "../../app/data/learningMode.ts";
import { requestJson } from "../../app/lib/request.ts";
import { generateSequentialBatch } from "../../app/lib/batchGeneration.ts";
import { ApiRequestError } from "../../app/lib/apiError.ts";

const originalFetch = globalThis.fetch;
const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
const values = new Map<string, string>();
const fakeWindow = Object.assign(new EventTarget(), { localStorage: {
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); },
} });

test.beforeEach(() => {
  Object.defineProperty(globalThis, "window", { value: fakeWindow, configurable: true });
  changeBrowserLearningMode("offline");
});
test.afterEach(() => {
  globalThis.fetch = originalFetch;
  if (windowDescriptor) Object.defineProperty(globalThis, "window", windowDescriptor);
  else Reflect.deleteProperty(globalThis, "window");
});

const aiRoutes = ["/tutor/module1-chat", "/tutor/live-learning", "/tutor/translate", "/tutor/translate-question", "/tutor/settings", "/tutor/codex-login", "/course/exercises", "/course/readings", "/course/homework", "/course/homework/7/question", "/course/mistakes/explain"];
const checks = ["/course/exercises/7/answer", "/course/readings/7/check", "/course/homework/7/submit", "/course/mistakes/check"];

test("ordinary mode is the default and existing explicit choices keep their meaning", () => {
  for (const value of [null, "", "offline", "broken"]) assert.equal(readLearningMode(value), "offline");
  assert.equal(readLearningMode("online"), "online");
  changeBrowserLearningMode("online");
  assert.equal(browserLearningMode(), "online");
  assert.equal(values.get(learningModeStorageKey), "online");
  changeBrowserLearningMode("offline");
  assert.equal(browserLearningMode(), "offline");
});

test("all provider and generation routes are AI; saved materials and local checks are ordinary", () => {
  for (const path of aiRoutes) assert.equal(requestUsesAi(path, { method: "POST" }), true, path);
  assert.equal(requestUsesAi("/tutor/settings"), true);
  for (const path of checks) {
    assert.equal(requestUsesAi(path, { method: "POST", body: JSON.stringify({ assessment_mode: "offline" }) }), false);
    for (const body of [undefined, "{", "null", "{}", '{"assessment_mode":"online"}']) assert.equal(requestUsesAi(path, { method: "POST", body }), true);
  }
  for (const path of ["/course/state", "/course/backup", "/profile", "/course/materials/import", "/course/vocabulary/sync", "/tutor/translation-history?limit=50"]) assert.equal(requestUsesAi(path, { method: "POST" }), false, path);
  for (const path of ["/course/exercises", "/course/readings", "/course/homework", "/course/exercises/7"]) {
    assert.equal(requestUsesAi(path), false);
    assert.equal(requestUsesAi(path, { method: "DELETE" }), false);
  }
});

test("disabled AI never reaches fetch, including stale online assessment closures", async () => {
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return Response.json({}); }) as typeof fetch;
  for (const path of [...aiRoutes, ...checks]) await assert.rejects(requestJson(path, { method: "POST", body: '{"assessment_mode":"online"}' }), /ИИ отключён/);
  await assert.rejects(requestJson("/tutor/settings"), /ИИ отключён/);
  assert.equal(calls, 0);
});

test("ordinary assessment sends the original answer and offline mode without AI", async () => {
  const bodies: unknown[] = [];
  globalThis.fetch = (async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return Response.json({ score: 100 }); }) as typeof fetch;
  for (const path of checks) assert.deepEqual(await requestJson(path, { method: "POST", body: JSON.stringify({ assessment_mode: "offline", answer: "ľúbim" }) }), { score: 100 });
  assert.equal(bodies.length, checks.length);
  assert.ok(bodies.every((body: any) => body.answer === "ľúbim" && body.assessment_mode === "offline"));
});

test("positive control: explicit test mode sends AI requests normally", async () => {
  changeBrowserLearningMode("online");
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return Response.json({ answer: "ok" }); }) as typeof fetch;
  for (const path of aiRoutes) await requestJson(path, { method: "POST" });
  assert.equal(calls, aiRoutes.length);
});

test("switching off cancels a pending AI request but allows a pending local check", async () => {
  changeBrowserLearningMode("online");
  let resolveLocal!: (value: Response) => void;
  globalThis.fetch = ((_url, init) => new Promise((resolve, reject) => {
    if (String(_url).includes("/mistakes/check")) resolveLocal = resolve;
    init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  })) as typeof fetch;
  const ai = requestJson("/tutor/translate", { method: "POST" });
  const local = requestJson("/course/mistakes/check", { method: "POST", body: '{"assessment_mode":"offline"}' });
  const rejected = assert.rejects(ai, (error: unknown) => error instanceof ApiRequestError && error.kind === "cancelled");
  changeBrowserLearningMode("offline");
  resolveLocal(Response.json({ score: 100 }));
  await rejected;
  assert.deepEqual(await local, { score: 100 });
});

test("late AI response bodies are discarded even if fetch ignores cancellation", async () => {
  changeBrowserLearningMode("online");
  let resolveBody!: (value: unknown) => void;
  globalThis.fetch = (async () => ({ ok: true, json: () => new Promise(resolve => { resolveBody = resolve; }) })) as typeof fetch;
  const pending = requestJson("/tutor/translate", { method: "POST" });
  await Promise.resolve();
  changeBrowserLearningMode("offline");
  resolveBody({ translation: "late" });
  await assert.rejects(pending, (error: unknown) => error instanceof ApiRequestError && error.kind === "cancelled");
});

test("a generation batch makes no further fetch calls after AI is disabled", async () => {
  changeBrowserLearningMode("online");
  let calls = 0;
  globalThis.fetch = (async () => { calls++; changeBrowserLearningMode("offline"); return Response.json({ id: 1 }); }) as typeof fetch;
  const batch = await generateSequentialBatch({ count: 20, create: () => requestJson("/course/exercises", { method: "POST" }) });
  assert.equal(calls, 1);
  assert.equal(batch.created, 0);
  assert.equal(batch.stoppedEarly, true);
});

test("mode changes from another tab also cancel AI and prevent new requests", async () => {
  changeBrowserLearningMode("online");
  let calls = 0;
  globalThis.fetch = ((_url, init) => { calls++; return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
  }); }) as typeof fetch;
  const pending = requestJson("/tutor/translate", { method: "POST" });
  values.set(learningModeStorageKey, "offline");
  fakeWindow.dispatchEvent(new Event("storage"));
  await assert.rejects(pending, (error: unknown) => error instanceof ApiRequestError && error.kind === "cancelled");
  assert.equal(browserLearningMode(), "offline");
  await assert.rejects(requestJson("/tutor/translate", { method: "POST" }), /ИИ отключён/);
  assert.equal(calls, 1);
});
