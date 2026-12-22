// Presentation only: retain original stored titles/snapshots for import deduplication.
export function courseTaskDisplayText(value: string): string {
  return value
    .replace(/^\[Базовый пакет\s*·\s*\d+\/\d+\]\s*/, "")
    .replace(/^A2\s*·\s*\d+\.\d+\s*·\s*(?:\d+\.\s*)?/, "")
    .replace(/^\[Практика A2\s*·\s*\d+\.\d+\s*·\s*\d+\/\d+\]\s*/, "");
}
