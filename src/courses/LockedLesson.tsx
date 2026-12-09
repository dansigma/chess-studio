"use client";

import Link from "next/link";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { tCourseAccess } from "@/src/i18n/course-access-strings";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import { buttonClasses } from "@/src/studio/ui/Button";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import type { Course } from "./types";

// SIG-1119: shown when the database refused course_content for this course
// (locked means the query succeeded with no row). The site is free, so this
// is a neutral message plus a link back to the course, never a paywall.
export function LockedLesson({ course, courseHref, variationTitle }: { course: Course; courseHref?: string; variationTitle?: string }) {
  const locale = usePreferencesStore((state) => state.locale);
  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-3xl px-6 py-10 outline-none">
      {/* SIG-1714: the locked lesson still carries its title (and only its
          title) in the server HTML — never prose or moves. */}
      {variationTitle ? (
        <h1 className="mb-3 text-title font-semibold text-studio-fg">{variationTitle}</h1>
      ) : null}
      <p className="text-body text-studio-muted">{tCourseAccess(locale, "course.access.unavailable")}</p>
      <Link
        href={courseHref ?? `/courses/${course.slug}`}
        className={buttonClasses({ variant: "primary", className: "mt-4" })}
      >
        {tCourse(locale, "course.lesson.backToCourse")}
      </Link>
      <div className="mt-8 space-y-6">
        {course.chapters
          .filter((chapter) => chapter.variations.length > 0)
          .map((chapter, chapterIndex) => (
            <section key={chapter.id} className="overflow-hidden rounded-xl border border-studio-border">
              <header className="bg-studio-chrome px-4 py-3">
                <div className="text-caption uppercase tracking-wide text-studio-muted">
                  {tCourse(locale, "course.course.chapterHeading", { n: formatInteger(locale, chapterIndex + 1) })}
                </div>
                <h2 className="text-body font-semibold text-studio-fg">{chapter.title}</h2>
              </header>
              <ul>
                {chapter.variations.map((variation) => (
                  <li key={variation.id} className="border-t border-studio-border px-4 py-2 text-body text-studio-muted">
                    {variation.title}
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
    </main>
  );
}
