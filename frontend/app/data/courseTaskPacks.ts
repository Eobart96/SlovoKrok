import type { CourseLevel } from "./courseLevelState.ts";

// The server artifact contains only the A1 pack.
export const courseTaskPacks: Partial<Record<CourseLevel, string>> = {
  A1: "slovokrok-a1-basic-v1.json",
};
