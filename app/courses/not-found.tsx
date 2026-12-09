"use client";

import Link from "next/link";
import { CourseChrome } from "@/src/courses/CourseChrome";
import { tCourse } from "@/src/i18n/course-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

export default function CoursesNotFound() {
  const locale = usePreferencesStore((state) => state.locale);
  return (
    <div className="min-h-full bg-studio-bg">
      <CourseChrome />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-3xl px-6 py-10 outline-none">
        <h1 className="text-2xl font-semibold text-studio-fg">{tCourse(locale, "course.notFound.title")}</h1>
        <p className="mt-2 text-body text-studio-muted">{tCourse(locale, "course.notFound.body")}</p>
        <Link href="/courses" className="mt-3 inline-block text-body text-studio-accent-text">
          {tCourse(locale, "course.notFound.back")}
        </Link>
      </main>
      {/* SIG-1743: the existing courses 404 wears the shared footer too
          (the branded global 404 is SIG-1727). */}
      <SiteFooter />
    </div>
  );
}
