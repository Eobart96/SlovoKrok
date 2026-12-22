// Keep aligned with backend/app/routers/course_routes/materials.py.
export const maxMaterialBytes = 10 * 1024 * 1024;

export function createMaterialBlob(data: unknown, limit = maxMaterialBytes): Blob {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  if (blob.size > limit) {
    throw new Error("Файл заданий превышает 10 МБ. Скачивание остановлено без обрезки данных.");
  }
  return blob;
}
