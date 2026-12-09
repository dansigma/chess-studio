"use client";

import { withStudyFilter, type StudyFilter } from "../variation-types";
import type { ReactNode } from "react";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import { buttonClasses } from "@/src/studio/ui/Button";
import { Panel } from "@/src/studio/ui/Panel";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { courseThemeLabel } from "../catalog";
import { outlineStats } from "../course-stats";
import { courseFactRows, CourseElo } from "./CourseFacts";
import { studyCta } from "../study-cta";
import type { Course, CourseLevel, VariationProgress } from "../types";

const LEVELS: readonly CourseLevel[] = ["beginner", "intermediate", "advanced"];

/** "≈ 3 h 20 min" / "≈ 45 min" / "≈ 2 h". Private to the info card. */
function durationLabel(locale: SiteLocale, minutes: number): string {
  const total = Math.max(1, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const hText = formatInteger(locale, h);
  const mText = formatInteger(locale, m);
  if (h === 0) {
    return tCourse(locale, "course.info.durationMinutes", { m: mText });
  }
  if (m === 0) {
    return tCourse(locale, "course.info.durationHours", { h: hText });
  }
  return tCourse(locale, "course.info.durationHoursMinutes", { h: hText, m: mText });
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2 text-body">
      <dt className="text-studio-muted">{label}</dt>
      <dd className="text-right text-studio-fg">{children}</dd>
    </div>
  );
}

/**
 * SIG-1358: sticky side card. `ready` is false until progress has loaded; until
 * then the button is the stable "Começar curso" linking to the first line.
 */
export function CourseInfoCard({
  course,
  courseHref,
  progress,
  ready,
  locale,
  filter = "all",
  showCta = true,
}: {
  course: Course;
  courseHref?: string;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  ready: boolean;
  locale: SiteLocale;
  filter?: StudyFilter;
  /**
   * SIG-1702: the returning student's compact bar already carries the one
   * primary continue action, so the "Sobre o curso" tab hides this card's.
   */
  showCta?: boolean;
}) {
  const chapters = course.chapters.filter((chapter) => chapter.variations.length > 0);
  const stats = course.stats ?? outlineStats(course.chapters);
  const cta = studyCta(course, progress, ready, filter);
  const hasProgress = cta.kind === "line" && cta.hasProgress;
  const base = courseHref ?? `/courses/${course.slug}`;
  const href = cta.kind === "line" ? withStudyFilter(`${base}/${cta.lineId}`, filter) : null;
  const levelLabel = tCourse(locale, `course.info.level.${course.level}`);
  const levelIndex = LEVELS.indexOf(course.level);
  const totalLines = stats.trainable + stats.informational;
  const lineCount =
    totalLines === 1
      ? tCourse(locale, "course.catalog.lines.one")
      : tCourse(locale, "course.catalog.lines.other", { count: formatInteger(locale, totalLines) });
  const chapterCount =
    chapters.length === 1
      ? tCourse(locale, "course.catalog.chapters.one")
      : tCourse(locale, "course.catalog.chapters.other", { count: formatInteger(locale, chapters.length) });

  return (
    <Panel as="aside" className="border border-studio-border p-4 lg:sticky lg:top-6">
      <div role="img" aria-label={tCourse(locale, "course.info.levelAria", { level: levelLabel })}>
        <ol className="grid grid-cols-3 gap-1" aria-hidden>
          {LEVELS.map((level, index) => (
            <li key={level} data-current={level === course.level ? "true" : undefined}>
              <div className={`h-1.5 rounded-full ${index <= levelIndex ? "bg-studio-accent" : "bg-studio-hover-strong"}`} />
              <div
                className={`mt-1 text-center text-caption ${
                  level === course.level ? "font-semibold text-studio-fg" : "text-studio-faint"
                }`}
              >
                {tCourse(locale, `course.info.level.${level}`)}
              </div>
            </li>
          ))}
        </ol>
      </div>
      <CourseElo course={course} locale={locale} />
      <dl className="mt-3 divide-y divide-studio-border border-y border-studio-border">
        <Row label={tCourse(locale, "course.info.content")}>
          {lineCount} · {chapterCount}
        </Row>
        {/* SIG-1702: zero-value rows (e.g. "Informativas: 0") are hidden, as on the catalog card. */}
        {courseFactRows(stats, locale, { hideZero: true }).map(([label, value]) => <Row key={label} label={label}>{value}</Row>)}
        {course.durationMinutes !== null ? (
          <Row label={tCourse(locale, "course.info.duration")}>{durationLabel(locale, course.durationMinutes)}</Row>
        ) : null}
        <Row label={tCourse(locale, "course.info.language")}>
          {tCourse(locale, `course.info.language.${course.language}`)}
        </Row>
        <Row label={tCourse(locale, "course.info.color")}>
          {tCourse(locale, course.color === "black" ? "course.info.color.black" : "course.info.color.white")}
        </Row>
        <Row label={tCourse(locale, "course.info.theme")}>{courseThemeLabel(course.theme, locale)}</Row>
      </dl>
      {showCta && href ? <Link
        href={href}
        className={buttonClasses({ variant: "primary", block: true, className: "mt-4" })}
      >
        <GraduationCap size={14} aria-hidden="true" />
        {tCourse(locale, hasProgress ? "course.info.continue" : "course.info.start")}
      </Link> : showCta && cta.kind === "empty" ? (
        <p className="mt-4 text-caption text-studio-muted">{tCourse(locale, "course.variation.noneToStudy")}</p>
      ) : null}
    </Panel>
  );
}
