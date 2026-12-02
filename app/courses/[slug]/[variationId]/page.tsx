import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LessonView } from "@/src/courses/LessonView";
import { loadCourse } from "@/src/courses/load-course";
import { SITE_NAME } from "@/src/site/sections";
import { findVariation } from "@/src/courses/store";
import type { Course } from "@/src/courses/types";

// Archived courses require a session-scoped read on this route.
export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; variationId: string }>;
}): Promise<Metadata> {
  const { slug, variationId } = await params;
  let course: Course | null = null;
  try {
    ({ course } = await loadCourse(slug));
  } catch {
    course = null;
  }
  const found = course ? findVariation(course, variationId) : null;
  if (!course || !found) {
    return { title: `Line not found · ${SITE_NAME}` };
  }
  return {
    title: `${found.variation.title} · ${course.title} · ${SITE_NAME}`,
  };
}

export default async function LessonPage({
  params,
}: {
  params: Promise<{ slug: string; variationId: string }>;
}) {
  const { slug, variationId } = await params;
  const { course, notice } = await loadCourse(slug);
  const found = course ? findVariation(course, variationId) : null;
  if (!course || !found) {
    notFound();
  }
  return (
    <>
      {notice ? (
        <p className="border-b border-studio-border bg-studio-chrome px-6 py-2 text-center text-caption text-studio-warning-fg">
          {notice}
        </p>
      ) : null}
      <LessonView course={course} variationId={variationId} />
    </>
  );
}
