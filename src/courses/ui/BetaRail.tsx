"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { Badge } from "@/src/studio/ui/Controls";
import { fetchBetaCourses } from "../beta";
import type { Course } from "../types";

/**
 * SIG-1653: "Courses in beta" row on the catalog for testers invited to a
 * course that is not published yet. Renders nothing for everyone else.
 */
export function BetaRail({ locale, ready, signedIn }: { locale: SiteLocale; ready: boolean; signedIn: boolean }) {
  const [courses, setCourses] = useState<Course[]>([]);
  useEffect(() => {
    if (!ready || !signedIn) return;
    let cancelled = false;
    void (async () => {
      const supabase = createBrowserSupabase();
      if (!supabase) return;
      const { data } = await supabase.auth.getUser();
      if (!data.user) return;
      const found = await fetchBetaCourses(supabase, data.user.id);
      if (!cancelled) setCourses(found);
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, signedIn]);
  if (courses.length === 0) return null;
  return (
    <section aria-labelledby="beta-rail-heading" className="mt-6">
      <h2 id="beta-rail-heading" className="text-lg font-semibold text-studio-fg">
        {tCourse(locale, "course.beta.rail")}
      </h2>
      <p className="mt-1 text-caption text-studio-muted">{tCourse(locale, "course.beta.railHint")}</p>
      <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {courses.map((course) => (
          <li key={course.id} className="rounded-xl border border-studio-border bg-studio-chrome hover:border-studio-border-strong">
            <Link href={`/courses/${course.slug}`} className="flex items-center gap-2 p-3 text-body font-medium text-studio-fg">
              <span className="min-w-0 flex-1 truncate">{course.title}</span>
              <Badge>{tCourse(locale, "course.beta.badge")}</Badge>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
