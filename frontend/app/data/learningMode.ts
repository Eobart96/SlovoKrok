import { isServerMode } from "../lib/appMode.ts";

export type LearningMode = "online" | "offline";

export const learningModeStorageKey = "slovokrok-learning-mode-v1";
export const learningModeChangedEvent = "slovokrok-learning-mode-changed";

let currentMode: LearningMode | undefined;
let memoryOnly = false;

export function readLearningMode(value: string | null): LearningMode {
  return !isServerMode && value === "online" ? "online" : "offline";
}

export function browserLearningMode(): LearningMode {
  if (isServerMode) return "offline";
  if (memoryOnly && currentMode) return currentMode;
  try { return readLearningMode(window.localStorage.getItem(learningModeStorageKey)); }
  catch { return currentMode ?? "offline"; }
}

export function changeBrowserLearningMode(mode: LearningMode): void {
  if (isServerMode) return;
  currentMode = mode;
  try { window.localStorage.setItem(learningModeStorageKey, mode); memoryOnly = false; }
  catch { memoryOnly = true; /* The choice still applies in this tab. */ }
  window.dispatchEvent(new Event(learningModeChangedEvent));
}

// Fail closed for checks with a missing or malformed assessment mode.
export function requestUsesAi(path: string, init: { method?: string; body?: unknown } = {}): boolean {
  const route = path.split("?")[0];
  if (route.startsWith("/tutor/")) return !route.startsWith("/tutor/translation-history");
  const method = (init.method ?? "GET").toUpperCase();
  if (method !== "POST") return false;
  if (["/course/exercises", "/course/readings", "/course/homework", "/course/mistakes/explain"].includes(route)) return true;
  if (/^\/course\/homework\/\d+\/question$/.test(route)) return true;
  if (route === "/course/mistakes/check" || /^\/course\/(exercises\/\d+\/answer|readings\/\d+\/check|homework\/\d+\/submit)$/.test(route)) {
    try { return JSON.parse(String(init.body)).assessment_mode !== "offline"; }
    catch { return true; }
  }
  return false;
}
