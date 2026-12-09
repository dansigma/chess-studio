import { Star } from "lucide-react";
import { formatDecimal1, formatInteger } from "@/src/i18n/format";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { LINE_KINDS, type CourseStats } from "../course-stats";
import type { Course, CatalogCourse } from "../types";
import type { CourseRating } from "../ratings";

export function CourseElo({ course, locale }: { course: Course | CatalogCourse; locale: SiteLocale }) {
  const { eloMin, eloMax, eloBestMin, eloBestMax } = course;
  if (eloMin === null || eloMax === null) return null;
  const best = eloBestMin != null && eloBestMax != null;
  const span = eloMax - eloMin;
  const offset = best && span > 0 ? (eloBestMin - eloMin) / span * 100 : 0;
  const width = best && span > 0 ? (eloBestMax - eloBestMin) / span * 100 : 100;
  const range = (min: number, max: number) => ({ min: formatInteger(locale, min), max: formatInteger(locale, max) });
  return (
    <div className="mt-2 space-y-1 text-caption text-studio-muted">
      {best ? <p className="font-medium text-studio-fg">{tCourse(locale, "course.info.eloBest", range(eloBestMin, eloBestMax))}</p> : null}
      <div aria-hidden className="relative h-1.5 rounded-full bg-studio-hover-strong">
        {best ? <div className="absolute h-full min-w-1 rounded-full bg-studio-accent" style={{ left: `${offset}%`, width: `${width}%`, translate: offset === 100 ? "-100%" : undefined }} /> : null}
      </div>
      <p>{tCourse(locale, "course.info.eloSuitable", range(eloMin, eloMax))}</p>
    </div>
  );
}

export function courseFactRows(
  stats: CourseStats,
  locale: SiteLocale,
  options?: { hideZero?: boolean },
) {
  const rows = [
    ...LINE_KINDS.map(
      (kind) =>
        [tCourse(locale, `course.variation.${kind}`), formatInteger(locale, stats[kind]), stats[kind]] as const,
    ),
    ...(stats.averageDepth === null
      ? []
      : [[tCourse(locale, "course.stats.depth"), formatDecimal1(locale, stats.averageDepth), stats.averageDepth] as const]),
    ...(stats.instructionWords === null
      ? []
      : [[tCourse(locale, "course.stats.words"), formatInteger(locale, stats.instructionWords), stats.instructionWords] as const]),
  ];
  return rows
    // Compare at the displayed precision (one decimal), so a depth of 0.04
    // shown as "0,0" is hidden too.
    .filter(([, , value]) => !options?.hideZero || Math.round(value * 10) !== 0)
    .map(([label, value]) => [label, value] as const);
}

export function RatingSummary({ rating, locale }: { rating: CourseRating; locale: SiteLocale }) {
  return (
    <p className="text-caption text-studio-muted">
      <Star
        size={12}
        aria-hidden="true"
        className="mr-1 inline-block shrink-0 align-[-1px] text-studio-warning-fg"
        fill={rating.average === null ? "none" : "currentColor"}
      />
      {rating.average === null ? tCourse(locale, "course.rating.empty") : tCourse(locale, "course.rating.label", {
        average: formatDecimal1(locale, rating.average),
        count: formatInteger(locale, rating.count),
      })}
    </p>
  );
}

export function courseLinesLabel(locale: SiteLocale, count: number) {
  return count === 1
    ? tCourse(locale, "course.catalog.lines.one")
    : tCourse(locale, "course.catalog.lines.other", { count: formatInteger(locale, count) });
}
