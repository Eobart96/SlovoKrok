import catalog from "./additionalVocabularyCatalog.json";
import { type VocabularySectionId } from "./vocabularySections";

export type AdditionalVocabularyEntry = {
  /** A single Slovak word or a complete Slovak sentence. */
  word: string;
  translation: string;
  example?: string | null;
  sectionId: VocabularySectionId;
  storageSourceId: string;
};

export type AdditionalVocabularyGroup = {
  id: string;
  title: string;
  unlockAfterLessonSlug: string;
  items: AdditionalVocabularyEntry[];
};

type CatalogEntry = {
  id: string;
  kind: "word" | "sentence";
  unlockAfterLessonSlug: string;
  word: string;
  translation: string;
  sectionId: VocabularySectionId;
  storageSourceId: string;
};
type AdditionalVocabularyCatalog = {
  entries: CatalogEntry[];
};

const importedCatalog = catalog as unknown as AdditionalVocabularyCatalog;

function catalogGroups(entries: CatalogEntry[]): AdditionalVocabularyGroup[] {
  const groups = new Map<string, AdditionalVocabularyGroup>();
  for (const entry of entries) {
    const key = `${entry.kind}:${entry.unlockAfterLessonSlug}`;
    const group = groups.get(key) ?? {
      id: `expanded-${entry.kind === "word" ? "words" : "sentences"}-${entry.unlockAfterLessonSlug}`,
      title: entry.kind === "word" ? "Дополнительные слова" : "Дополнительные фразы",
      unlockAfterLessonSlug: entry.unlockAfterLessonSlug,
      items: [],
    };
    group.items.push({ word: entry.word, translation: entry.translation, example: null, sectionId: entry.sectionId, storageSourceId: entry.storageSourceId });
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * The reviewed external catalog stays separate from lesson content. Words
 * and complete sentences both unlock as evenly as possible throughout all 83
 * lessons. Storage source ids remain independent from unlock redistribution.
 */
export const additionalVocabularyGroups: AdditionalVocabularyGroup[] = [
  ...catalogGroups(importedCatalog.entries),
];

export function additionalVocabularySourceSlug(groupId: string): string {
  return `additional-vocabulary:${groupId}`;
}
