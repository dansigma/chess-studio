"use client";

import type { ReactNode } from "react";
import { withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { ArrowLeft, BookOpen, Dumbbell, GraduationCap, Keyboard, ListRestart } from "lucide-react";
import { IconButton } from "@/src/studio/ui/Button";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { lineProgressLabel } from "../lesson.ts";
import type { CourseColor, VariationProgress } from "../types";
import type { LessonMode } from "./session.ts";
import type { ChapterSegment } from "./model";
import { LessonActionsMenu, type LessonMenuAction } from "./LessonActionsMenu";

/**
 * SIG-1699: one line (44px; 40px on phones) — ← back, course · chapter (from
 * `md`), the line title (truncated), the Aprender/Treinar badge, the new-move
 * count (from `lg`), "Variante X de Y" (from `sm`) and a single "⋯" menu with
 * every secondary action. The chapter's segment track sits flush under the
 * bar: 3px tall, each segment a ≥24px touch target through padding that
 * overlaps the bar's empty bottom edge and the layout's top padding.
 */
export function LessonHeader({
  locale,
  courseSlug,
  courseHref,
  courseTitle,
  chapterTitle,
  lineTitle,
  mode,
  quiz,
  newMoveCount,
  onPlayWholeLine,
  onShortcuts,
  deferQuizHref,
  segments,
  progress,
  actions = [],
  filter = "all",
  fixed = true,
  displayControls,
  sidebarButton,
  reading = false,
  onToggleReadMode,
}: {
  locale: SiteLocale;
  courseSlug: string;
  courseHref?: string;
  courseTitle: string;
  chapterTitle: string;
  lineTitle: string;
  mode: LessonMode;
  quiz?: { current: number; total: number; color: CourseColor };
  newMoveCount?: number;
  onPlayWholeLine?: () => void;
  /** Adds "Keyboard shortcuts" as the last "⋯" item. */
  onShortcuts?: () => void;
  deferQuizHref?: string;
  segments: ChapterSegment[];
  progress: Record<string, VariationProgress | undefined>;
  /** "⋯" items listed before "Play the whole line" and "Keyboard shortcuts". */
  actions?: readonly LessonMenuAction[];
  filter?: StudyFilter;
  /** SIG-1799: keep the bar pinned (`sticky`) instead of scrolling with the page. */
  fixed?: boolean;
  /** SIG-1799: the display-settings trigger, rendered before the "⋯" menu. */
  displayControls?: ReactNode;
  /** SIG-1787: the chapter-drawer trigger, rendered before the display settings. */
  sidebarButton?: ReactNode;
  /** SIG-1788: Read Mode is on — the badge and the book toggle reflect it. */
  reading?: boolean;
  /** SIG-1788: enter/leave Read Mode; the book toggle renders before the "⋯" menu. */
  onToggleReadMode?: () => void;
}) {
  const total = segments.length;
  const current = segments.find((segment) => segment.current);
  const back = withStudyFilter(courseHref ?? `/courses/${courseSlug}`, filter);
  const base = courseHref ?? `/courses/${courseSlug}`;
  const menu: LessonMenuAction[] = [...actions];
  if (onPlayWholeLine) {
    menu.push({
      id: "whole-line",
      label: tCourse(locale, "course.lesson.wholeLine"),
      icon: <ListRestart size={14} aria-hidden="true" />,
      onSelect: onPlayWholeLine,
    });
  }
  if (onShortcuts) {
    menu.push({
      id: "shortcuts",
      label: tCourse(locale, "course.lesson.shortcuts.open"),
      icon: <Keyboard size={14} aria-hidden="true" />,
      onSelect: onShortcuts,
    });
  }
  return (
    <header
      data-lesson-header=""
      data-fixed-header={fixed || undefined}
      className={`${fixed ? "sticky top-0" : "relative"} z-20 shrink-0 bg-studio-chrome ${total ? "" : "border-b border-studio-border"}`}
    >
      <div className="flex h-10 min-w-0 items-center gap-2 px-2 sm:h-11 sm:px-3">
        <Link
          href={back}
          aria-label={tCourse(locale, "course.lesson.headerBack", { course: courseTitle })}
          title={tCourse(locale, "course.lesson.headerBack", { course: courseTitle })}
          className="flex size-7 shrink-0 items-center justify-center rounded-md text-studio-muted hover:bg-studio-hover-strong hover:text-studio-fg"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <p className="hidden min-w-0 shrink-[3] truncate text-caption text-studio-muted md:block">
            <Link href={back} className="inline-flex min-h-6 items-center hover:text-studio-fg">
              {courseTitle}
            </Link>
            <span aria-hidden> · </span>
            <Link href={back} className="inline-flex min-h-6 items-center hover:text-studio-fg">
              {chapterTitle}
            </Link>
          </p>
          <span aria-hidden className="hidden shrink-0 text-caption text-studio-faint md:inline">/</span>
          <h1 className="min-w-12 shrink truncate text-body font-semibold text-studio-fg">
            {lineTitle}
          </h1>
          <span
            data-lesson-mode
            className="inline-flex min-w-0 shrink-[0.05] items-center gap-1 truncate whitespace-nowrap rounded-full bg-studio-hover px-2 py-0.5 text-caption font-medium text-studio-accent-text"
          >
            {reading ? (
              <BookOpen size={12} aria-hidden="true" className="shrink-0" />
            ) : quiz || mode === "train" ? (
              <Dumbbell size={12} aria-hidden="true" className="shrink-0" />
            ) : (
              <GraduationCap size={12} aria-hidden="true" className="shrink-0" />
            )}
            {reading ? tCourse(locale, "course.lesson.readMode") : quiz ? tCourse(locale, quiz.color === "white" ? "course.lesson.quiz.white" : "course.lesson.quiz.black", {
              current: formatInteger(locale, quiz.current),
              total: formatInteger(locale, quiz.total),
            }) : tCourse(
              locale,
              mode === "train"
                ? "course.lesson.mode.train"
                : "course.lesson.mode.learn",
            )}
          </span>
          {deferQuizHref ? (
            <Link href={deferQuizHref} className="shrink-0 text-caption text-studio-muted underline hover:text-studio-fg">
              {tCourse(locale, "course.lesson.quiz.defer")}
            </Link>
          ) : null}
        </div>
        {newMoveCount !== undefined ? (
          <span className="hidden shrink-0 text-caption text-studio-muted lg:inline">
            {tCourse(locale, newMoveCount === 1 ? "course.lesson.newMove" : "course.lesson.newMoves", {
              count: formatInteger(locale, newMoveCount),
            })}
          </span>
        ) : null}
        {current ? (
          <span className="hidden shrink-0 text-caption tabular-nums text-studio-muted sm:inline">
            {tCourse(locale, "course.lesson.variantOf", {
              current: formatInteger(locale, current.index),
              total: formatInteger(locale, total),
            })}
          </span>
        ) : null}
        {sidebarButton}
        {displayControls}
        {onToggleReadMode ? (
          <span data-lesson-read-toggle="" className="contents">
            <IconButton
              label={tCourse(locale, reading ? "course.lesson.exitReadMode" : "course.lesson.readMode")}
              active={reading}
              onClick={onToggleReadMode}
            >
              <BookOpen size={16} aria-hidden="true" />
            </IconButton>
          </span>
        ) : null}
        <LessonActionsMenu label={tCourse(locale, "course.lesson.menu")} actions={menu} />
      </div>
      {total ? (
        <nav
          aria-label={tCourse(locale, "course.lesson.segmentsAria")}
          className="relative -mb-[15px] -mt-1.5 sm:-mb-[13px] sm:-mt-2"
        >
          <ol className="flex gap-px">
            {segments.map((segment) => {
              const status = lineProgressLabel(
                progress[segment.id],
                null,
                locale,
              );
              const label = tCourse(locale, "course.lesson.segmentLabel", {
                current: formatInteger(locale, segment.index),
                total: formatInteger(locale, total),
                status,
              });
              return (
                <li key={segment.id} className="min-w-0 flex-1">
                  <Link
                    href={withStudyFilter(`${base}/${segment.id}`, filter)}
                    aria-label={label}
                    title={label}
                    aria-current={segment.current ? "step" : undefined}
                    data-segment
                    data-learned={segment.learned || undefined}
                    data-current={segment.current || undefined}
                    className="group block pb-[15px] pt-1.5 sm:pb-[13px] sm:pt-2"
                  >
                    <span
                      className={`block h-[3px] w-full group-hover:opacity-80 ${segmentBarClass(segment)}`}
                    />
                  </Link>
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
    </header>
  );
}

function segmentBarClass(segment: { current?: boolean; learned?: boolean }): string {
  if (segment.current) return "bg-studio-fg";
  if (segment.learned) return "bg-studio-accent";
  return "bg-studio-border-strong";
}
