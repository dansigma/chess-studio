"use client";

import Link from "next/link";
import { formatInteger } from "@/src/i18n/format";
import type { ReactNode } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { courseThemeLabel } from "../catalog";
import { courseImageUrl } from "../media";
import { CourseCoverImg } from "./CourseCoverImg";
import { CourseSummary } from "../CourseSummary";
import type { Course } from "../types";
import { CourseCoverFallback } from "./CourseCoverFallback";
import { VideoEmbed } from "./VideoEmbed";

/**
 * SIG-1358: course presentation. Main column (title, author, intro video,
 * description) plus the `aside` info card. On phones the card sits right
 * below the video, before the description; on wide screens it is a sticky
 * second column spanning both rows.
 * SIG-1685: the title carries a "por Nome" line when there is a name; the
 * author section needs a name plus a photo, title, rating or other courses.
 */
export function CourseOverview({
  course,
  locale,
  aside,
  showTitleHeading = true,
}: {
  course: Course;
  locale: SiteLocale;
  aside: ReactNode;
  /**
   * SIG-1702: false on the returning student's "Sobre o curso" tab, where
   * the compact bar above already carries the course title as the h1.
   */
  showTitleHeading?: boolean;
}) {
  const Title = showTitleHeading ? "h1" : "p";
  const cover = courseImageUrl(course.coverUrl);
  const photo = courseImageUrl(course.authorPhotoUrl);
  const showAuthor = Boolean(
    course.authorName &&
      (photo || course.authorTitle || course.authorRating != null || (course.authorCourses?.length ?? 0) > 0),
  );
  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_320px] lg:grid-rows-[auto_1fr] lg:gap-x-8">
      <div className="min-w-0 lg:col-start-1 lg:row-start-1">
        <div className="flex items-start gap-4">
          <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-studio-border bg-studio-hover">
            {cover ? (
              // SIG-1730: at the top of the course page, so eager; the
              // 64px slot only ever needs the smallest variant.
              <CourseCoverImg coverUrl={cover} sizes="64px" priority className="h-full w-full object-cover" />
            ) : (
              // SIG-1702: a course without a cover shows the fallback cover, not a blank box.
              <CourseCoverFallback theme={course.theme} color={course.color} locale={locale} compact />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-caption uppercase tracking-wide text-studio-faint">
              {courseThemeLabel(course.theme, locale)} ·{" "}
              {tCourse(locale, course.color === "black" ? "course.course.pieces.black" : "course.course.pieces.white")}
            </p>
            <Title className="mt-1 text-2xl font-semibold text-studio-fg">{course.title}</Title>
            {course.authorName ? (
              <p className="mt-1 text-caption text-studio-muted">
                {tCourse(locale, "course.catalog.by", { author: course.authorName })}
              </p>
            ) : null}
          </div>
        </div>
        <VideoEmbed url={course.videoUrl} title={course.title} />
      </div>
      <div className="mt-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0">{aside}</div>
      <div className="min-w-0 lg:col-start-1 lg:row-start-2">
        <CourseSummary
          html={course.summary}
          className="mt-5 min-w-0 space-y-3 text-body leading-relaxed text-studio-muted [&_a]:text-studio-accent [&_a]:underline [&_em]:italic [&_h2]:text-title [&_h2]:font-semibold [&_h2]:text-studio-fg [&_h3]:font-semibold [&_h3]:text-studio-fg [&_li+li]:mt-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold [&_strong]:text-studio-fg [&_u]:underline [&_ul]:list-disc [&_ul]:pl-5"
        />
        {showAuthor ? (
          <section className="mt-5 border-t border-studio-border pt-4 text-body text-studio-muted">
            <h2 className="font-semibold text-studio-fg">{tCourse(locale, "course.author.heading")}</h2>
            <div className="mt-2 flex items-center gap-3">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- author photos are supplied as HTTPS URLs
                <img src={photo} alt="" className="size-10 rounded-full object-cover" />
              ) : null}
              <div>
                <p className="font-medium text-studio-fg">{course.authorName}</p>
                {course.authorTitle || course.authorRating != null ? <p className="text-caption">
                  {[course.authorTitle, course.authorRating != null ? tCourse(locale, "course.author.rating", {
                    rating: formatInteger(locale, course.authorRating),
                  }) : null].filter(Boolean).join(" · ")}
                </p> : null}
              </div>
            </div>
            {course.authorCourses?.length ? (
              <div className="mt-3">
                <h3 className="text-caption font-medium text-studio-fg">{tCourse(locale, "course.author.courses")}</h3>
                <ul className="mt-1 space-y-1">
                  {course.authorCourses.map(({ slug, title }) => (
                    <li key={slug}><Link className="text-studio-accent-text hover:underline" href={`/courses/${slug}`}>{title}</Link></li>
                  ))}
                </ul>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
