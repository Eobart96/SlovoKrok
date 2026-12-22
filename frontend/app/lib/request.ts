import { ApiError, ApiRequestError, apiErrorMessage } from "./apiError.ts";
import { browserLearningMode, learningModeChangedEvent, requestUsesAi } from "../data/learningMode.ts";

export const defaultRequestTimeoutMs = 30_000;
export const aiRequestTimeoutMs = 310_000;
export const backupRequestTimeoutMs = 310_000;

export type ApiRequestInit = RequestInit & { timeoutMs?: number };

const directBackendOrigin = (process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://127.0.0.1:8000").replace(/\/$/, "");

export function apiRequestUrl(path: string, isBrowser = typeof window !== "undefined"): string {
  const apiPath = `/api/v1${path}`;
  return isBrowser ? `${directBackendOrigin}${apiPath}` : apiPath;
}

export async function requestJson<T>(path: string, init: ApiRequestInit = {}): Promise<T> {
  const ai = typeof window !== "undefined" && requestUsesAi(path, init);
  if (ai && browserLearningMode() !== "online") throw new Error("ИИ отключён. Его функции доступны только в тестовом режиме ИИ.");
  const { timeoutMs = defaultRequestTimeoutMs, signal: callerSignal, ...fetchInit } = init;
  const controller = new AbortController();
  let timedOut = false;
  let modeCancelled = false;
  const cancelWhenOffline = () => {
    if (browserLearningMode() !== "online") { modeCancelled = true; controller.abort(); }
  };
  if (ai) {
    window.addEventListener(learningModeChangedEvent, cancelWhenOffline);
    window.addEventListener("storage", cancelWhenOffline);
  }
  const cancelFromCaller = () => controller.abort(callerSignal?.reason);

  if (callerSignal?.aborted) cancelFromCaller();
  else callerSignal?.addEventListener("abort", cancelFromCaller, { once: true });

  const timeout = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    let response: Response;
    try {
      response = await fetch(apiRequestUrl(path), {
        ...fetchInit,
        headers: { "Content-Type": "application/json", ...fetchInit.headers },
        signal: controller.signal,
      });
    } catch (error) {
      if (timedOut) throw new ApiRequestError("Сервер не ответил вовремя. Попробуйте ещё раз.", "timeout", error);
      if (modeCancelled || callerSignal?.aborted) throw new ApiRequestError("Запрос отменён.", "cancelled", error);
      throw new ApiRequestError("Не удалось связаться с локальным сервером.", "network", error);
    }
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      throw new ApiError(apiErrorMessage(body, response.status), response.status, body);
    }
    try {
      const result = await response.json() as T;
      if (modeCancelled) throw new ApiRequestError("Запрос отменён.", "cancelled");
      return result;
    } catch (error) {
      if (timedOut) throw new ApiRequestError("Сервер не ответил вовремя. Попробуйте ещё раз.", "timeout", error);
      if (modeCancelled || callerSignal?.aborted) throw new ApiRequestError("Запрос отменён.", "cancelled", error);
      throw new ApiRequestError("Локальный сервер вернул некорректный ответ.", "invalid-response", error);
    }
  } finally {
    globalThis.clearTimeout(timeout);
    callerSignal?.removeEventListener("abort", cancelFromCaller);
    if (ai) {
      window.removeEventListener(learningModeChangedEvent, cancelWhenOffline);
      window.removeEventListener("storage", cancelWhenOffline);
    }
  }
}
