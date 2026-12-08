"use client";

import type { SiteLocale } from "@/src/i18n/locale";
import type { CourseMoveData } from "../move-progress";
import type { Course, CourseChapter, CourseVariation } from "../types";
import { CourseLeaderboard } from "./CourseLeaderboard";
import { LineComments } from "./LineComments";
import { MostMissedMoves } from "./MostMissedMoves";

/**
 * SIG-1648: everything social on the lesson page, one mount point. Signed-in
 * students of a published course only; the database re-checks access on every
 * read and write (`can_access_course`).
 */
export function LineCommunity({ course, chapter, variation, locale, userId, isAdmin, moveData, onCommentsCount }: {
  course: Course;
  chapter: CourseChapter;
  variation: CourseVariation;
  locale: SiteLocale;
  userId: string | null;
  isAdmin: boolean;
  moveData: CourseMoveData | undefined;
  /** SIG-1700: loaded comment count, for the lesson panel's discussion tab. */
  onCommentsCount?: (count: number) => void;
}) {
  if (!userId || course.builtin || course.status !== "published") return null;
  return (
    <div data-line-community className="space-y-6 border-t border-studio-border p-4">
      <MostMissedMoves course={course} variation={variation} locale={locale} />
      <LineComments key={variation.id} courseId={course.id} variationId={variation.id} locale={locale} isAdmin={isAdmin} onCountChange={onCommentsCount} />
      <CourseLeaderboard
        courseId={course.id}
        chapterId={chapter.id}
        lineIds={chapter.variations.map(({ id }) => id)}
        userId={userId}
        moveData={moveData}
        locale={locale}
      />
    </div>
  );
}
