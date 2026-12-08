"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { COURSE_PROGRESS_KEY, isCourseProgressOwnedBy, readCourseIndex, readJsonCache } from "@/src/lib/local-cache";
import { COURSE_PROGRESS_EVENT, readLocalCourseMoves } from "@/src/courses/move-store";
import { dueMovesByCourse } from "@/src/courses/due-total";
import { reviewHref } from "@/src/courses/review-queue";
import { MenuSurface } from "@/src/studio/ui/Menu";
import type { VariationProgress } from "@/src/courses/types";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";

type DueCourse = {
  courseId: string;
  count: number;
  /** Null when this browser has no remembered slug for the course (SIG-1690). */
  slug: string | null;
  title: string;
};

const BADGE_CLASS =
  "inline-flex shrink-0 items-center gap-1 rounded-md bg-studio-accent-soft px-1.5 py-1 text-caption sm:px-2 font-medium text-studio-fg transition-colors duration-150 hover:bg-studio-hover-strong";

/**
 * SIG-1701: below `sm` the badge collapses to icon + count (the full label
 * stays in `aria-label`/`title`), so the site header/menu is never squeezed
 * or cut off at 375px. The multi-course menu stays anchored to the right
 * edge and capped to the viewport width.
 *
 * SIG-1640/SIG-1690: moves due for review across all courses, from the
 * progress saved in this browser (the account copy lands there when a
 * course page hydrates, and the progress event refreshes the count).
 * Nothing is read on the server and nothing renders until the count is
 * above zero, so signed-out visitors with no progress, SSR and ISR pages
 * are unaffected.
 *
 * With reviews due in a single course whose slug this browser remembers
 * (from opening the course — see `rememberCourses`), the badge links
 * straight to that course's review; with several courses it opens a list
 * of them instead. A course with no remembered slug falls back to the
 * catalog (`/courses`) rather than a broken link.
 */
export function DueReviewBadge({ locale, userId }: { locale: SiteLocale; userId: string | null }) {
  const [due, setDue] = useState<DueCourse[]>([]);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function refresh() {
      if (!isCourseProgressOwnedBy(userId)) {
        setDue([]);
        return;
      }
      const progress = readJsonCache<Record<string, VariationProgress>>(COURSE_PROGRESS_KEY, {});
      const index = readCourseIndex();
      const unknownTitle = tCourse(locale, "course.chrome.dueReviews.unknownCourse");
      const courses = dueMovesByCourse(progress, readLocalCourseMoves(), new Date()).map(({ courseId, count }) => {
        const entry = index[courseId];
        return { courseId, count, slug: entry?.slug ?? null, title: entry?.title.trim() ? entry.title : unknownTitle };
      });
      courses.sort((a, b) => b.count - a.count || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
      setDue(courses);
      // The list only exists with 2+ courses; don't let it reopen by itself later.
      if (courses.length <= 1) setOpen(false);
    }
    refresh();
    window.addEventListener(COURSE_PROGRESS_EVENT, refresh);
    window.addEventListener("storage", refresh);
    // Moves come due with time: look again when the student returns to the tab.
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(COURSE_PROGRESS_EVENT, refresh);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [locale, userId]);

  const popoverOpen = open && due.length > 1;

  useEffect(() => {
    if (!popoverOpen) {
      return;
    }
    const onPointerDown = (event: Event) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [popoverOpen]);

  const count = due.reduce((total, course) => total + course.count, 0);
  if (count <= 0) {
    return null;
  }
  const label = tCourse(locale, count === 1 ? "course.chrome.dueReviews.one" : "course.chrome.dueReviews.other", {
    count: formatInteger(locale, count),
  });
  const reviewLink = (course: DueCourse) => (course.slug ? reviewHref(course.slug) : "/courses");

  // SIG-1701: icon + count below `sm`, full label from `sm` up; the full
  // text is always the accessible name and the tooltip title.
  const badgeContent = (
    <>
      <RotateCcw size={12} aria-hidden="true" className="shrink-0" />
      <span data-due-reviews-count="" aria-hidden="true" className="tabular-nums sm:hidden">{formatInteger(locale, count)}</span>
      <span aria-hidden="true" className="max-sm:hidden">{label}</span>
    </>
  );

  if (due.length === 1) {
    return (
      <Link
        href={reviewLink(due[0])}
        data-due-reviews={count}
        aria-label={label}
        title={label}
        className={BADGE_CLASS}
      >
        {badgeContent}
      </Link>
    );
  }

  function closeAndRefocus() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-due-reviews={count}
        aria-haspopup="menu"
        aria-expanded={popoverOpen}
        aria-label={label}
        title={label}
        className={BADGE_CLASS}
        onClick={(event) => {
          // Focus first so the menu surface knows the trigger to return to
          // on Escape (also covers browsers that don't focus on click).
          event.currentTarget.focus();
          setOpen((value) => !value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && popoverOpen) {
            event.preventDefault();
            event.stopPropagation();
            closeAndRefocus();
          }
        }}
      >
        {badgeContent}
      </button>
      {popoverOpen ? (
        <MenuSurface
          label={label}
          onClose={closeAndRefocus}
          className="absolute right-0 top-[calc(100%+5px)] z-30 w-64 max-w-[calc(100vw-1.5rem)]"
        >
          {due.map((course) => (
            <Link
              key={course.courseId}
              role="menuitem"
              href={reviewLink(course)}
              onClick={() => setOpen(false)}
              className="flex min-h-7 w-full items-center rounded-md px-2 py-1 text-left text-body text-studio-fg hover:bg-studio-hover-strong"
            >
              {tCourse(locale, "course.chrome.dueReviews.entry", {
                title: course.title,
                count: formatInteger(locale, course.count),
              })}
            </Link>
          ))}
        </MenuSurface>
      ) : null}
    </div>
  );
}
