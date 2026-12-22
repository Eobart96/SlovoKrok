import { resolveCoursePosition, type CourseLevel, type CoursePosition, type CoursePositions } from "./courseLevelState.ts";

type PositionCatalog = Record<CourseLevel, Array<{ order: number; lessons: Array<{ slug: string }> }>>;
type SavedPosition = Partial<CoursePosition> & { activeLevel?: CourseLevel; levelPositions?: CoursePositions };

/** Edition policy only. Saved answers and progress are handled by the shared session. */
export function resolveSessionPosition(saved: SavedPosition, catalog: PositionCatalog, serverMode: boolean) {
  const activeLevel: CourseLevel = !serverMode && saved.activeLevel === "A2" ? "A2" : "A1";
  const position = resolveCoursePosition(catalog[activeLevel], saved);
  const levelPositions: CoursePositions = serverMode
    ? { ...saved.levelPositions, A1: resolveCoursePosition(catalog.A1, saved.levelPositions?.A1) }
    : {
      A1: resolveCoursePosition(catalog.A1, saved.levelPositions?.A1),
      A2: resolveCoursePosition(catalog.A2, saved.levelPositions?.A2),
      [activeLevel]: position,
    };
  return { activeLevel, levelPositions, ...position };
}
