import type { CourseChapter } from "./types";
import { isTrainable } from "./variation-types";

export const LINE_KINDS = ["trainable", "informational", "priority", "quickstart"] as const;

export type CourseStats = Record<(typeof LINE_KINDS)[number], number> & {
  averageDepth: number | null;
  instructionWords: number | null;
};

export function outlineStats(chapters: CourseChapter[]): CourseStats {
  const stats: CourseStats = { trainable: 0, informational: 0, priority: 0, quickstart: 0, averageDepth: null, instructionWords: null };
  for (const chapter of chapters) {
    for (const line of chapter.variations) {
      if (isTrainable(line)) {
        stats.trainable++;
        if (line.priority) stats.priority++;
        if (line.quickstart) stats.quickstart++;
      } else {
        stats.informational++;
      }
    }
  }
  return stats;
}
