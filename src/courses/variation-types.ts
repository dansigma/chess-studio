import type { Course, CourseVariation } from "./types";

export type StudyFilter = "all" | "priority" | "quickstart";
export const STUDY_FILTER_PARAM = "linhas";

export function studyFilter(value: unknown): StudyFilter {
  return value === "priority" || value === "quickstart" ? value : "all";
}

export function isTrainable(variation: Pick<CourseVariation, "kind">): boolean {
  return variation.kind !== "informational";
}

export function matchesStudyFilter(variation: Pick<CourseVariation, "kind" | "priority" | "quickstart">, filter: StudyFilter): boolean {
  return filter === "all" || (isTrainable(variation) && variation[filter] === true);
}

export function studyScope(course: Course, filter: StudyFilter): Course {
  if (filter === "all") return course;
  return {
    ...course,
    chapters: course.chapters.map((chapter) => ({
      ...chapter,
      variations: chapter.variations.filter((variation) => matchesStudyFilter(variation, filter)),
    })),
  };
}

export function withStudyFilter(href: string, filter: StudyFilter): string {
  if (filter === "all") return href;
  const separator = href.includes("?") ? "&" : "?";
  return `${href}${separator}${STUDY_FILTER_PARAM}=${filter}`;
}

/** SIG-1642: the line video link plus its public flag (gated content only). */
export function lineVideoFields(videoUrl: unknown): { videoUrl?: string; hasVideo?: true } {
  return typeof videoUrl === "string" && videoUrl.trim() ? { videoUrl: videoUrl.trim(), hasVideo: true } : {};
}

export function variationMetadata(value: { kind?: unknown; priority?: unknown; quickstart?: unknown }) {
  const metadata: Pick<CourseVariation, "kind" | "priority" | "quickstart"> = {};
  if (value.kind === "trainable" || value.kind === "informational") metadata.kind = value.kind;
  if (metadata.kind === "informational") return metadata;
  if (typeof value.priority === "boolean") metadata.priority = value.priority;
  if (typeof value.quickstart === "boolean") metadata.quickstart = value.quickstart;
  return metadata;
}
