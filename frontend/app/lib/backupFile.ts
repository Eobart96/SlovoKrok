// Keep aligned with backend/app/routers/backup.py.
export const maxBackupBytes = 64 * 1024 * 1024;

export function backupFileSizeError(bytes: number): string {
  return bytes > maxBackupBytes ? "Резервная копия превышает 64 МБ." : "";
}

export function createBackupBlob(data: unknown, limit = maxBackupBytes): Blob {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  if (blob.size > limit) {
    throw new Error("Резервная копия превышает 64 МБ. Скачивание остановлено: такой файл нельзя восстановить.");
  }
  return blob;
}
