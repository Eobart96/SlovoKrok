import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

import { ApiError } from "../../app/lib/apiError.ts";
import type { CourseState, CourseStateResponse } from "../../app/lib/api.ts";
import type { CoursePersistence } from "../../app/lib/coursePersistence.ts";

// Real persistence source and the hook's lock-owning effect, no React/DOM/browser.
// Only API, storage, timers and setters are stubbed. This is not a lifecycle test.
const persistenceFile = new URL("../../app/lib/coursePersistence.ts", import.meta.url);
const persistenceCode = ts.transpileModule(readFileSync(persistenceFile, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const hookFile = new URL("../../app/hooks/useCourseSession.ts", import.meta.url);
const hookSource = readFileSync(hookFile, "utf8");
const hookAst = ts.createSourceFile(hookFile.pathname, hookSource, ts.ScriptTarget.Latest, true);
const hooks = hookAst.statements.filter((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === "useCourseSession");
assert.equal(hooks.length, 1);
const initialization = hooks[0].body!.statements.filter((node): node is ts.ExpressionStatement =>
  ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) && node.expression.expression.getText(hookAst) === "useEffect" && node.expression.arguments[0].getText(hookAst).includes("new CoursePersistence("));
assert.equal(initialization.length, 1, "Exactly one lock-owning initialization effect must exist");
const effect = (initialization[0].expression as ts.CallExpression).arguments[0].getText(hookAst);
const effectCode = ts.transpileModule(`globalThis.cleanup = (${effect})();`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

// Exercise actual public setter bindings separately from React rendering.
const sessionReturn = hooks[0].body!.statements.find(ts.isReturnStatement)?.expression;
assert.ok(sessionReturn && ts.isObjectLiteralExpression(sessionReturn));
const guardedSetters = hooks[0].body!.statements.flatMap((node) => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : [])
  .find((node) => node.name.getText(hookAst) === "guardedSetters");
function publicSetters(persistence: CoursePersistence) {
  const calls: string[] = [];
  const received: unknown[] = [];
  const owner = { current: persistence };
  const record = (name: string) => (value: unknown) => { calls.push(name); received.push(value); };
  const sandbox: Record<string, unknown> = {
    persistenceRef: owner,
    useMemo: (factory: () => unknown) => factory(),
  };
  for (const property of sessionReturn.properties) {
    if (ts.isShorthandPropertyAssignment(property)) {
      const name = property.name.text;
      sandbox[name] = name.startsWith("set") ? record(name) : null;
    }
  }
  const actionType = hookAst.statements.find((node): node is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(node) && node.name.text === "CourseSessionActions");
  assert.ok(actionType && ts.isTypeLiteralNode(actionType.type));
  for (const member of actionType.type.members) {
    if (member.name && member.name.getText(hookAst).startsWith("set")) {
      const name = member.name.getText(hookAst);
      sandbox[name] = record(name);
    }
  }
  const declaration = guardedSetters ? `const guardedSetters = ${guardedSetters.initializer!.getText(hookAst)};` : "";
  const code = ts.transpileModule(`${declaration} globalThis.actions = ${sessionReturn.getText(hookAst)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, sandbox);
  return { calls, received, owner, actions: sandbox.actions as Record<string, (value: unknown) => void> };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function until(predicate: () => boolean) {
  // Await explicit progress rather than assuming one cross-VM microtask turn.
  for (let turn = 0; turn < 20; turn++) {
    if (predicate()) return;
    await Promise.resolve();
  }
  assert.ok(predicate(), "Expected asynchronous test step did not occur");
}
function state(answer: string): CourseState {
  return {
    activeLevel: "A2", activeModule: 2, selectedSlug: "a2-example",
    levelPositions: { A1: { activeModule: 1, selectedSlug: "greetings" }, A2: { activeModule: 2, selectedSlug: "a2-example" } },
    fontSize: "large", progress: { greetings: "completed", "a2-example": "in_progress" },
    lessonSteps: { greetings: 3 }, checkSelections: { check1: "A" },
    practiceAnswers: { example: answer }, practiceResults: { example: true },
    mistakes: {}, finalSelections: { final1: "B" }, finalCompleted: true,
    finalCompletedModules: { "a1:1": true, "a2:2": false }, chatHistories: {}, lessonSummaries: {},
    personalCheatSheets: [],
  };
}
function server(state: CourseState | null, revision: string | null): CourseStateResponse {
  return { exists: state !== null, schema_version: 3, state, revision, updated_at: null };
}
function harness(dirty = false, revision: string | null = null, local = state("local answer")) {
  const gets: ReturnType<typeof deferred<CourseStateResponse>>[] = [];
  const saves: { state: CourseState; revision: string | null; response: ReturnType<typeof deferred<CourseStateResponse>> }[] = [];
  const cache: { state: CourseState; dirty: boolean; revision: string | null }[] = [];
  const applied: CourseState[] = [];
  const timers = new Map<number, { callback: () => void; delay: number }>();
  let timerId = 0;
  let readOnly = true;
  let storageReady = false;
  let recoverable = false;
  let message = "";
  const readOnlyTransitions: boolean[] = [];
  const timerFunctions = {
    setTimeout: (callback: () => void, delay: number) => { const id = ++timerId; timers.set(id, { callback, delay }); return id; },
    clearTimeout: (id: number) => timers.delete(id),
  };
  const api = {
    ApiError,
    getCourseState: () => { const response = deferred<CourseStateResponse>(); gets.push(response); return response.promise; },
    saveCourseState: (snapshot: CourseState, revision: string | null) => {
      const response = deferred<CourseStateResponse>();
      saves.push({ state: structuredClone(snapshot), revision, response });
      return response.promise;
    },
  };
  const exports = {} as { CoursePersistence: typeof CoursePersistence };
  vm.runInNewContext(persistenceCode, {
    exports, Error, ...timerFunctions,
    require: (name: string) => { assert.equal(name, "./api"); return api; },
  }, { filename: persistenceFile.pathname });
  const persistenceRef = { current: null as CoursePersistence | null };
  const sandbox = {
    Error, AbortController, CoursePersistence: exports.CoursePersistence, persistenceRef,
    navigator: { locks: { request: async (_name: string, _options: unknown, callback: () => Promise<void>) => callback() } },
    readLegacySession: () => ({ ...local, _sync: { dirty, revision } }),
    resolveSession: (value: CourseState & { _sync?: unknown }) => {
      const { _sync, ...session } = value;
      return session;
    },
    toCourseState: (value: CourseState) => value,
    applySession: (value: CourseState) => applied.push(structuredClone(value)),
    writeLegacySession: (value: CourseState, dirty: boolean, revision: string | null) => cache.push({ state: structuredClone(value), dirty, revision }),
    setStorageReady: (value: boolean) => { storageReady = value; },
    setReadOnly: (value: boolean) => { readOnly = value; readOnlyTransitions.push(value); },
    setCanDiscardLocalChanges: (value: boolean) => { recoverable = value; },
    setPersistenceError: (value: string) => { message = value; },
    cleanup: () => {},
  };
  vm.runInNewContext(effectCode, sandbox, { filename: hookFile.pathname });
  return {
    gets, saves, cache, applied, readOnlyTransitions,
    persistence: () => { assert.ok(persistenceRef.current); return persistenceRef.current; },
    readOnly: () => readOnly, storageReady: () => storageReady,
    recoverable: () => recoverable, message: () => message,
    pendingTimers: () => [...timers.values()].map((timer) => timer.delay),
    runTimer: (delay: number) => {
      const timer = [...timers].find(([, value]) => value.delay === delay);
      assert.ok(timer, `A timer with delay ${delay} must exist`);
      timers.delete(timer[0]); timer[1].callback();
    },
    stop: () => sandbox.cleanup(),
  };
}

test("editing stays locked until the delayed initial GET has applied server progress", async (t) => {
  const h = harness();
  t.after(h.stop);
  const loading = h.persistence().flush();
  assert.equal(h.gets.length, 1);
  assert.equal(h.storageReady(), true);
  assert.equal(h.readOnly(), true, "Local storage being loaded must not unlock editing before GET");
  const saved = state("saved server answer");
  h.gets[0].resolve(server(saved, "server-revision"));
  await loading;
  assert.equal(h.readOnly(), false);
  assert.equal(h.recoverable(), false);
  assert.equal(h.saves.length, 0);
  assert.deepEqual(h.applied.at(-1), saved);
  assert.deepEqual(h.cache.at(-1), { state: saved, dirty: false, revision: "server-revision" });
});

test("an early update cannot dirty the cache or turn initial GET into a false conflict", async (t) => {
  const h = harness();
  t.after(h.stop);
  const loading = h.persistence().flush();
  h.persistence().update(state("too early"));
  assert.equal(h.cache.length, 0, "No unbased user snapshot may replace the cache before initialization");
  const saved = state("saved server answer");
  h.gets[0].resolve(server(saved, "server-revision"));
  await loading;
  assert.equal(h.recoverable(), false);
  assert.equal(h.saves.length, 0);
  assert.deepEqual(h.applied.at(-1), saved);
  assert.equal(h.readOnly(), false);
});

test("maintenance requested during initial loading is rejected without executing its operation", async (t) => {
  const h = harness();
  t.after(h.stop);
  const loading = h.persistence().flush();
  let operations = 0;
  const blocked = assert.rejects(h.persistence().maintenance(async () => { operations++; }), /Сеанс курса ещё не готов/);
  h.gets[0].resolve(server(state("server answer"), "server-revision"));
  await loading;
  await blocked;
  assert.equal(operations, 0);
});

test("public session setters do not change React state before initial readiness", async (t) => {
  const h = harness();
  t.after(h.stop);
  const setters = publicSetters(h.persistence());
  setters.actions.setFontSize("normal");
  setters.actions.setPracticeAnswers({ example: "too early" });
  assert.deepEqual(setters.calls, [], "Settings outside the inert course section must also respect readiness");
  const loading = h.persistence().flush();
  h.gets[0].resolve(server(state("server answer"), "server-revision"));
  await loading;
  setters.actions.setFontSize("normal");
  setters.actions.setPracticeAnswers({ example: "after initialization" });
  assert.deepEqual(setters.calls, ["setFontSize", "setPracticeAnswers"]);
});

test("an empty server preserves local A1/A2 progress and unlocks only after the first PUT", async (t) => {
  const local = state("legacy local answer");
  const h = harness(false, null, local);
  t.after(h.stop);
  const loading = h.persistence().flush();
  h.gets[0].resolve(server(null, null));
  await until(() => h.saves.length === 1);
  assert.equal(h.readOnly(), true);
  assert.equal(h.saves.length, 1);
  assert.deepEqual(h.saves[0].state, local);
  assert.equal(h.saves[0].revision, null);
  h.saves[0].response.resolve(server(local, "initial-revision"));
  await loading;
  assert.equal(h.readOnly(), false);
  assert.deepEqual(h.cache.at(-1), { state: local, dirty: false, revision: "initial-revision" });
});

test("dirty cache based on the same revision is saved without replacing local answers", async (t) => {
  const local = state("unsaved local answer");
  const h = harness(true, "same-revision", local);
  t.after(h.stop);
  const loading = h.persistence().flush();
  h.gets[0].resolve(server(state("older server answer"), "same-revision"));
  await until(() => h.saves.length === 1);
  assert.equal(h.readOnly(), true);
  assert.deepEqual(h.saves[0].state, local);
  assert.equal(h.saves[0].revision, "same-revision");
  h.saves[0].response.resolve(server(local, "saved-revision"));
  await loading;
  assert.deepEqual(h.applied, [local]);
  assert.deepEqual(h.cache.at(-1), { state: local, dirty: false, revision: "saved-revision" });
  assert.equal(h.readOnly(), false);
});

test("a genuine initial revision conflict keeps dirty local data and requires explicit recovery", async (t) => {
  const local = state("unsaved local answer");
  const h = harness(true, "old-revision", local);
  t.after(h.stop);
  const loading = h.persistence().flush();
  const failed = assert.rejects(loading, /устаревшей версии/);
  h.gets[0].resolve(server(state("newer server answer"), "new-revision"));
  await failed;
  assert.equal(h.readOnly(), true);
  assert.equal(h.recoverable(), true);
  assert.deepEqual(h.applied, [local]);
  assert.equal(h.cache.length, 0, "Dirty cache must not be cleared or overwritten");
  assert.equal(h.saves.length, 0);
  assert.equal(h.pendingTimers().includes(1500), false);
  await assert.rejects(h.persistence().maintenance(async () => {}), /приостановлена/);
});

test("initial GET failure keeps editing locked and scheduled retry unlocks after success", async (t) => {
  const h = harness();
  t.after(h.stop);
  const loading = h.persistence().flush();
  const failed = assert.rejects(loading, /server offline/);
  h.gets[0].reject(new Error("server offline"));
  await failed;
  assert.equal(h.readOnly(), true);
  assert.equal(h.recoverable(), false);
  assert.equal(h.cache.length, 0);
  assert.equal(h.message(), "server offline");
  h.runTimer(1500);
  const retry = h.persistence().flush();
  assert.equal(h.gets.length, 2);
  const saved = state("saved after retry");
  h.gets[1].resolve(server(saved, "server-revision"));
  await retry;
  assert.equal(h.readOnly(), false);
  assert.equal(h.message(), "");
  assert.deepEqual(h.cache.at(-1), { state: saved, dirty: false, revision: "server-revision" });
});

test("failed initial PUT does not unlock editing and retry preserves the dirty snapshot", async (t) => {
  const local = state("local answer");
  const h = harness(false, null, local);
  t.after(h.stop);
  const loading = h.persistence().flush();
  const failed = assert.rejects(loading, /save offline/);
  h.gets[0].resolve(server(null, null));
  await until(() => h.saves.length === 1);
  h.saves[0].response.reject(new Error("save offline"));
  await failed;
  assert.equal(h.readOnly(), true);
  assert.equal(h.cache.length, 0);
  h.persistence().update(state("too early after failed PUT"));
  h.runTimer(1500);
  const retry = h.persistence().flush();
  assert.equal(h.gets.length, 1);
  assert.deepEqual(h.saves[1].state, local);
  h.saves[1].response.resolve(server(local, "saved-revision"));
  await retry;
  assert.equal(h.readOnly(), false);
  assert.deepEqual(h.cache.at(-1), { state: local, dirty: false, revision: "saved-revision" });
});

test("initial PUT conflict does not discard dirty cache or enable editing", async (t) => {
  const local = state("unsaved local answer");
  const h = harness(true, "same-revision", local);
  t.after(h.stop);
  const loading = h.persistence().flush();
  const failed = assert.rejects(loading, /state conflict/);
  h.gets[0].resolve(server(state("server answer"), "same-revision"));
  await until(() => h.saves.length === 1);
  h.saves[0].response.reject(new ApiError("state conflict", 409));
  await failed;
  assert.equal(h.readOnly(), true);
  assert.equal(h.recoverable(), true);
  assert.equal(h.cache.length, 0);
  assert.deepEqual(h.applied, [local]);
});

test("stopping during initial GET ignores late data and cannot unlock an obsolete session", async () => {
  const h = harness();
  const loading = h.persistence().flush();
  h.stop();
  h.gets[0].resolve(server(state("late server answer"), "late-revision"));
  await loading;
  assert.equal(h.readOnly(), true);
  assert.equal(h.cache.length, 0);
  assert.equal(h.saves.length, 0);
  assert.equal(h.pendingTimers().length, 0);
  assert.equal(h.applied.length, 1);
  assert.equal(h.persistence().canEdit(), false);
});

test("autosave after readiness keeps the latest answer and acknowledges only its own snapshot", async (t) => {
  const h = harness();
  t.after(h.stop);
  const loading = h.persistence().flush();
  h.gets[0].resolve(server(state("server answer"), "initial-revision"));
  await loading;
  const first = state("first edit");
  const second = state("second edit while saving");
  h.persistence().update(first);
  const saving = h.persistence().flush();
  h.persistence().update(second);
  h.saves[0].response.resolve(server(first, "first-revision"));
  await until(() => h.saves.length === 2);
  assert.deepEqual(h.cache.at(-1), { state: second, dirty: true, revision: "first-revision" });
  assert.deepEqual(h.saves[1].state, second);
  assert.equal(h.saves[1].revision, "first-revision");
  h.saves[1].response.resolve(server(second, "second-revision"));
  await saving;
  assert.deepEqual(h.cache.at(-1), { state: second, dirty: false, revision: "second-revision" });
  assert.deepEqual(h.readOnlyTransitions, [false], "Readiness notification must not re-enable editing on every autosave");
});

test("post-initialization conflict pauses setters and keeps the new answer in dirty cache", async (t) => {
  const h = harness();
  t.after(h.stop);
  const loading = h.persistence().flush();
  h.gets[0].resolve(server(state("server answer"), "initial-revision"));
  await loading;
  const local = state("new unsaved answer");
  h.persistence().update(local);
  const saving = h.persistence().flush();
  const failed = assert.rejects(saving, /state conflict/);
  h.saves[0].response.reject(new ApiError("state conflict", 409));
  await failed;
  assert.equal(h.readOnly(), true);
  assert.equal(h.recoverable(), true);
  assert.deepEqual(h.cache.at(-1), { state: local, dirty: true, revision: "initial-revision" });
  const setters = publicSetters(h.persistence());
  setters.actions.setPracticeAnswers({ example: "must not overwrite conflict" });
  assert.deepEqual(setters.calls, []);
});

test("backup maintenance after readiness blocks setters and resumes with the restored snapshot", async (t) => {
  const h = harness();
  t.after(h.stop);
  const loading = h.persistence().flush();
  h.gets[0].resolve(server(state("old server answer"), "old-revision"));
  await loading;
  const restored = state("restored answer");
  const response = deferred<{ state: CourseState; revision: string }>();
  const operationStarted = deferred<void>();
  const maintaining = h.persistence().maintenance(async (revision) => {
    assert.equal(revision, "old-revision");
    operationStarted.resolve();
    return response.promise;
  });
  await operationStarted.promise;
  const setters = publicSetters(h.persistence());
  setters.actions.setPracticeAnswers({ example: "must not overwrite restore" });
  assert.deepEqual(setters.calls, []);
  response.resolve({ state: restored, revision: "restored-revision" });
  await maintaining;
  assert.deepEqual(h.applied.at(-1), restored);
  assert.deepEqual(h.cache.at(-1), { state: restored, dirty: false, revision: "restored-revision" });
  setters.actions.setPracticeAnswers({ example: "next answer" });
  assert.deepEqual(setters.calls, ["setPracticeAnswers"]);
});

test("stopping during the first PUT suppresses late readiness and cache acknowledgment", async () => {
  const h = harness();
  const loading = h.persistence().flush();
  h.gets[0].resolve(server(null, null));
  await until(() => h.saves.length === 1);
  h.stop();
  h.saves[0].response.resolve(server(h.saves[0].state, "late-revision"));
  await loading;
  assert.equal(h.readOnly(), true);
  assert.equal(h.cache.length, 0);
  assert.equal(h.persistence().canEdit(), false);
});

test("a server reset cannot silently overwrite dirty changes based on an older revision", async (t) => {
  const h = harness(true, "deleted-server-revision");
  t.after(h.stop);
  const loading = h.persistence().flush();
  const failed = assert.rejects(loading, /устаревшей версии/);
  h.gets[0].resolve(server(null, null));
  await failed;
  assert.equal(h.recoverable(), true);
  assert.equal(h.saves.length, 0);
  assert.equal(h.cache.length, 0);
});

test("a temporary autosave error after readiness still allows local edits without dropping dirty data", async (t) => {
  const h = harness();
  t.after(h.stop);
  const loading = h.persistence().flush();
  h.gets[0].resolve(server(state("server answer"), "initial-revision"));
  await loading;
  h.persistence().update(state("first edit"));
  const saving = h.persistence().flush();
  const failed = assert.rejects(saving, /save offline/);
  h.saves[0].response.reject(new Error("save offline"));
  await failed;
  assert.equal(h.readOnly(), false);
  assert.equal(h.recoverable(), false);
  const second = state("second edit while offline");
  h.persistence().update(second);
  assert.deepEqual(h.cache.at(-1), { state: second, dirty: true, revision: "initial-revision" });
  h.runTimer(350);
  const retry = h.persistence().flush();
  assert.deepEqual(h.saves[1].state, second);
  h.saves[1].response.resolve(server(second, "saved-revision"));
  await retry;
  assert.deepEqual(h.cache.at(-1), { state: second, dirty: false, revision: "saved-revision" });
});

test("discarding a conflict clears the dirty flag only on an explicit recovery action", () => {
  const declaration = hooks[0].body!.statements.flatMap((node) => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : [])
    .find((node) => node.name.getText(hookAst) === "discardLocalChanges");
  assert.ok(declaration?.initializer);
  const local = { ...state("local answer"), _sync: { dirty: true, revision: "old-revision" } };
  const writes: { key: string; value: unknown }[] = [];
  let reloads = 0;
  const sandbox = {
    readJsonObject: () => structuredClone(local), sessionStorageKey: "slovak-module-1-beta-session-v1",
    window: { localStorage: { setItem: (key: string, value: string) => writes.push({ key, value: JSON.parse(value) }) }, location: { reload: () => reloads++ } },
    discard: () => {},
  };
  const code = ts.transpileModule(`globalThis.discard = ${declaration.initializer.getText(hookAst)};`, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, sandbox);
  assert.equal(writes.length, 0);
  assert.equal(reloads, 0);
  sandbox.discard();
  assert.deepEqual(writes, [{ key: "slovak-module-1-beta-session-v1", value: { ...local, _sync: { dirty: false, revision: "old-revision" } } }]);
  assert.equal(reloads, 1);
});

test("every public setter forwards its updater unchanged and consults the current lock owner", async (t) => {
  const first = harness();
  const second = harness();
  t.after(first.stop); t.after(second.stop);
  const setters = publicSetters(first.persistence());
  const names = Object.keys(setters.actions).filter((name) => name.startsWith("set"));
  const updater = (value: unknown) => value;
  for (const name of names) setters.actions[name](updater);
  assert.deepEqual(setters.calls, []);
  const loading = first.persistence().flush();
  first.gets[0].resolve(server(state("first owner"), "first-revision"));
  await loading;
  for (const name of names) setters.actions[name](updater);
  assert.deepEqual(setters.calls, names);
  assert.ok(setters.received.every((value) => value === updater));
  setters.calls.length = 0;
  setters.owner.current = second.persistence();
  for (const name of names) setters.actions[name](updater);
  assert.deepEqual(setters.calls, [], "An old ready owner must not unlock a new loading owner");
  const loadingSecond = second.persistence().flush();
  second.gets[0].resolve(server(state("second owner"), "second-revision"));
  await loadingSecond;
  for (const name of names) setters.actions[name](updater);
  assert.deepEqual(setters.calls, names);
  second.stop();
  setters.calls.length = 0;
  for (const name of names) setters.actions[name](updater);
  assert.deepEqual(setters.calls, []);
});
