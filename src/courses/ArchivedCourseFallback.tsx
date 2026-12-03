"use client";

import { useEffect, useState } from "react";
import CoursesNotFound from "@/app/courses/not-found";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { COURSE_SELECT_FIELDS, toCourse } from "./catalog";
import { CourseView } from "./CourseView";
import { LessonRouteView } from "./LessonRouteView";
import { findVariation } from "./store";
import type { Course } from "./types";

type State = { status: "loading" } | { status: "missing" } | { status: "ready"; course: Course };

/**
 * SIG-1654: the ISR course routes only see published courses (public client).
 * An archived course stays readable by the students who were enrolled, via
 * RLS on the user's session — which only exists in the browser. When the
 * public load finds nothing, this reads the course with the session client
 * and renders the same view if RLS allows it, else the normal not-found UI.
 */
export function ArchivedCourseFallback({ slug, variationId }: { slug: string; variationId?: string }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const supabase = createBrowserSupabase();
      if (!supabase) {
        if (!cancelled) setState({ status: "missing" });
        return;
      }
      const { data, error } = await supabase.from("courses").select(COURSE_SELECT_FIELDS).eq("slug", slug).maybeSingle();
      if (cancelled) return;
      const course = !error && data ? toCourse(data) : null;
      if (course && (course.status === "published" || course.status === "archived")) {
        setState({ status: "ready", course });
      } else {
        setState({ status: "missing" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [slug]);

  if (state.status === "loading") {
    return <div className="min-h-full bg-studio-bg" aria-busy="true" />;
  }
  if (state.status === "missing") {
    return <CoursesNotFound />;
  }
  if (variationId) {
    if (!findVariation(state.course, variationId)) {
      return <CoursesNotFound />;
    }
    return <LessonRouteView course={state.course} variationId={variationId} />;
  }
  return <CourseView course={state.course} />;
}
