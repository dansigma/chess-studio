"use client";

import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { testScore } from "../test-score";
import { isTestChapter, type CourseChapter, type VariationProgress } from "../types";

/** SIG-1647: "Test" badge and the chapter score ("18/24 solved first time"). Nothing for a normal chapter. */
export function TestScoreLabel({ chapter, progress, locale }: {
  chapter: CourseChapter;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  locale: SiteLocale;
}) {
  if (!isTestChapter(chapter)) {
    return null;
  }
  const score = testScore(chapter, progress);
  return (
    <span data-test-score className="inline-flex flex-wrap items-center gap-x-2 text-caption text-studio-muted">
      <span className="rounded-full border border-studio-border px-2 py-0.5 font-medium text-studio-fg">
        {tCourse(locale, "course.chapter.test")}
      </span>
      {score.answered > 0 ? (
        <span className="tabular-nums" data-test-score-value>
          {tCourse(locale, "course.chapter.testScore", {
            solved: formatInteger(locale, score.solved),
            total: formatInteger(locale, score.total),
          })}
        </span>
      ) : null}
    </span>
  );
}
