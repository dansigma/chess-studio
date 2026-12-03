"use client";

import { isTrainable, withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { lineStatus } from "../line-status";
import type { CourseVariation, VariationProgress } from "../types";

export function LineCard({
  courseSlug,
  courseHref,
  variation,
  number,
  progress,
  newMoveCount,
  locale,
  now,
  filter = "all",
}: {
  courseSlug: string;
  courseHref?: string;
  variation: CourseVariation;
  /** 1-based position inside the chapter. */
  number: number;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  locale: SiteLocale;
  newMoveCount?: number;
  now: Date;
  filter?: StudyFilter;
}) {
  const trainable = isTrainable(variation);
  const status = lineStatus(progress[variation.id], now);
  const base = courseHref ?? `/courses/${courseSlug}`;
  return (
    <li>
      <Link
        href={withStudyFilter(`${base}/${variation.id}`, filter)}
        className="flex items-center gap-3 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2.5 hover:border-studio-border-strong hover:bg-studio-hover"
      >
        <span
          aria-hidden
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-studio-hover text-caption font-medium tabular-nums text-studio-muted"
        >
          {formatInteger(locale, number)}
        </span>
        <span className="sr-only">{tCourse(locale, "course.line.order", { n: formatInteger(locale, number) })}</span>
        <span className="min-w-0 flex-1 truncate text-body text-studio-fg">{variation.title}</span>
        <span
          className={`inline-flex shrink-0 items-center rounded-full border border-studio-border bg-studio-hover-subtle px-2 py-0.5 text-caption font-medium ${status === "difficult" ? "text-studio-warning-fg" : status === "mature" ? "text-studio-success" : "text-studio-muted"}`}
        >
          {trainable && newMoveCount && (status === "notLearned" || status === "learning")
            ? tCourse(locale, "course.line.learnCount", { count: formatInteger(locale, newMoveCount) })
            : tCourse(locale, trainable ? `course.status.${status}` : "course.variation.informational")}
        </span>
      </Link>
    </li>
  );
}
