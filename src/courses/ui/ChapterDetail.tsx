"use client";

import { useState } from "react";
import { isTrainable, matchesStudyFilter, withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ChevronRight, GraduationCap, ListTree, MoreHorizontal, RotateCcw, Video } from "lucide-react";
import { IconButton, buttonClasses } from "@/src/studio/ui/Button";
import { MenuItem, MenuSurface } from "@/src/studio/ui/Menu";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { CHAPTER_PARAM, chapterParam } from "../chapter-param";
import { dueMoves } from "../progress";
import { reviewHref } from "../review-queue";
import type { Course, CourseChapter, VariationProgress } from "../types";
import { TestScoreLabel } from "./TestScoreLabel";
import { LineCard } from "./LineCard";
import { VideoEmbed } from "./VideoEmbed";

/**
 * The chapter path: the video lesson first, then the practical lines.
 * SIG-1702: rendered only when the chapter has a video — without one there
 * is no video step to show.
 */
function ChapterTrack({ locale }: { locale: SiteLocale }) {
  return (
    <ol
      aria-label={tCourse(locale, "course.chapter.trackAria")}
      className="mt-6 flex flex-wrap items-center gap-x-2 gap-y-2 text-caption"
    >
      <li className="inline-flex items-center gap-1.5 rounded-full border border-studio-border bg-studio-panel px-3 py-1 text-studio-fg">
        <Video size={14} aria-hidden />
        {tCourse(locale, "course.chapter.videoStep")}
      </li>
      <li className="inline-flex items-center gap-1.5 rounded-full bg-studio-selected px-3 py-1 font-medium text-studio-fg">
        <ChevronRight size={14} aria-hidden />
        <ListTree size={14} aria-hidden />
        {tCourse(locale, "course.chapter.linesStep")}
      </li>
    </ol>
  );
}

/**
 * SIG-1362: the open chapter. Video (when set) and description at the top,
 * the video → lines path (only with a video, SIG-1702), then one card per
 * line. Previous/next chapter links sit at the top and the bottom.
 * `?capitulo=N` is read by the caller, so reload and Back land on the same chapter.
 */
export function ChapterDetail({
  course,
  courseHref,
  chapter,
  number,
  progress,
  newMoveCounts,
  notations,
  chapterCount,
  onPauseLines,
  onResetLines,
  onPauseLine,
  onResetLine,
  locale,
  now = new Date(),
  filter = "all",
}: {
  course: Course;
  courseHref?: string;
  chapter: CourseChapter;
  /** 1-based chapter position in the grid. */
  number: number;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  locale: SiteLocale;
  newMoveCounts?: Record<string, number | undefined>;
  /** Line id → notation; filled once the gated content is loaded. */
  notations?: Record<string, string | undefined>;
  /** How many chapters the course shows; enables previous/next navigation. */
  chapterCount?: number;
  onPauseLines?: (ids: string[], paused: boolean) => Promise<string | null>;
  onResetLines?: (ids: string[]) => Promise<string | null>;
  onPauseLine?: (id: string, paused: boolean) => Promise<string | null>;
  onResetLine?: (id: string) => Promise<string | null>;
  now?: Date;
  filter?: StudyFilter;
}) {
  const description = chapter.description?.trim() ?? "";
  const hasVideo = chapter.hasVideo === true || Boolean(chapter.videoUrl);
  const base = courseHref ?? `/courses/${course.slug}`;
  // Line numbers follow the position in the full chapter, not the filtered list.
  const variations = chapter.variations
    .map((line, index) => ({ line, number: index + 1 }))
    .filter(({ line }) => matchesStudyFilter(line, filter));
  const [confirming, setConfirming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => {
    setMenuOpen(false);
    setConfirming(false);
  };
  const isCustomBase = base !== `/courses/${course.slug}`;
  const trainable = chapter.variations.filter(isTrainable);
  const trainableIds = trainable.map((line) => line.id);
  const dueCount = isCustomBase ? 0 : dueMoves(trainableIds, progress, now).size;
  const firstNew = trainable.find((line) => !progress[line.id]?.paused && (newMoveCounts?.[line.id] ?? 0) > 0);
  const newTotal = trainable.reduce((sum, line) => sum + (progress[line.id]?.paused ? 0 : newMoveCounts?.[line.id] ?? 0), 0);
  const chapterPaused = trainable.length > 0 && trainable.every((line) => progress[line.id]?.paused);
  const chapterHref = (index: number) => withStudyFilter(`${base}?${CHAPTER_PARAM}=${chapterParam(index)}`, filter);
  // SIG-1702: chapter actions are secondary — the compact bar owns the one
  // primary continue action. h-8, h-10 below sm for touch targets.
  const learnClass = buttonClasses({ variant: "secondary", className: "max-sm:h-10" });
  // SIG-1702: previous/next chapter links, reused at the top and the bottom.
  // Only the bottom copy carries rel=prev/next (one per document).
  // The top copy is a plain div: one navigation landmark per page.
  const chapterNav = (className: string, withRel: boolean) => {
    if ((chapterCount ?? 0) <= 1) return null;
    const Nav = withRel ? "nav" : "div";
    return (
    <Nav aria-label={withRel ? tCourse(locale, "course.chapter.nav") : undefined} className={className}>
      {number > 1 ? (
        <Link href={chapterHref(number - 2)} data-chapter-prev rel={withRel ? "prev" : undefined} className="inline-flex min-w-0 items-center gap-1.5 text-caption font-medium text-studio-accent-text hover:underline">
          <ArrowLeft size={14} aria-hidden />
          {tCourse(locale, "course.chapter.prev")}
        </Link>
      ) : <span />}
      {number < (chapterCount ?? 0) ? (
        <Link href={chapterHref(number)} data-chapter-next rel={withRel ? "next" : undefined} className="inline-flex min-w-0 items-center gap-1.5 text-caption font-medium text-studio-accent-text hover:underline">
          {tCourse(locale, "course.chapter.next")}
          <ArrowRight size={14} aria-hidden />
        </Link>
      ) : <span />}
    </Nav>
    );
  };
  return (
    <section className="mt-8" aria-labelledby="course-chapter-heading">
      <Link
        href={withStudyFilter(base, filter)}
        className="inline-flex items-center gap-1.5 text-caption font-medium text-studio-accent-text hover:underline"
      >
        <ArrowLeft size={14} aria-hidden />
        {tCourse(locale, "course.chapter.allChapters")}
      </Link>
      {chapterNav("mt-4 flex items-center justify-between gap-3", false)}
      <p className="mt-5 text-caption uppercase tracking-wide text-studio-muted">
        {tCourse(locale, "course.course.chapterHeading", { n: formatInteger(locale, number) })}
      </p>
      <h2 id="course-chapter-heading" className="mt-1 text-title font-semibold text-studio-fg">
        {chapter.title}
      </h2>
      {chapter.kind === "test" ? <div className="mt-2"><TestScoreLabel chapter={chapter} progress={progress} locale={locale} /></div> : null}
      <VideoEmbed url={chapter.videoUrl} title={chapter.title} />
      {description ? <p className="mt-4 whitespace-pre-line text-body text-studio-muted">{description}</p> : null}
      {trainable.length > 0 ? (
        <div className="mt-5 flex flex-wrap items-center gap-2">
          {firstNew ? (
            <Link
              href={withStudyFilter(`${base}/${firstNew.id}`, filter)}
              data-chapter-learn
              className={learnClass}
            >
              <GraduationCap size={14} aria-hidden="true" />
              {tCourse(locale, "course.chapter.learnCount", { count: formatInteger(locale, newTotal) })}
            </Link>
          ) : null}
          {dueCount > 0 ? (
            <Link
              href={withStudyFilter(reviewHref(course.slug, number - 1), filter)}
              data-chapter-review-all
              className={buttonClasses({ variant: "review", className: "max-sm:h-10" })}
            >
              <RotateCcw size={14} aria-hidden="true" />
              {tCourse(locale, "course.chapter.reviewCount", { count: formatInteger(locale, dueCount) })}
            </Link>
          ) : null}
          {onPauseLines || onResetLines ? (
            <div
              className="relative"
              onKeyDown={(event) => {
                if (event.key === "Escape") closeMenu();
              }}
            >
              <IconButton
                size="lg"
                label={tCourse(locale, "course.chapter.menu")}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="rounded-lg border border-studio-border text-studio-muted hover:bg-studio-hover"
                onClick={() => {
                  if (menuOpen) setConfirming(false);
                  setMenuOpen((value) => !value);
                }}
              >
                <MoreHorizontal size={16} aria-hidden="true" />
              </IconButton>
              {menuOpen ? (
                <>
                  <button
                    type="button"
                    tabIndex={-1}
                    className="fixed inset-0 z-10 cursor-default"
                    aria-label={tCourse(locale, "course.chapter.menu")}
                    onClick={closeMenu}
                  />
                  <MenuSurface
                    label={tCourse(locale, "course.chapter.menu")}
                    onClose={closeMenu}
                    className="absolute left-0 top-[calc(100%+5px)] z-20 w-64 max-w-[calc(100vw-3rem)]"
                  >
                    {onPauseLines ? (
                      <MenuItem
                        label={tCourse(locale, chapterPaused ? "course.chapter.resume" : "course.chapter.pause")}
                        onClick={() => void onPauseLines(trainableIds, !chapterPaused)}
                      />
                    ) : null}
                    {onResetLines && !confirming ? (
                      <MenuItem
                        label={tCourse(locale, "course.chapter.reset")}
                        onClick={() => setConfirming(true)}
                      />
                    ) : null}
                    {onResetLines && confirming ? (
                      <div role="alertdialog" aria-label={tCourse(locale, "course.chapter.reset")} className="p-1">
                        <p className="text-caption text-studio-muted">{tCourse(locale, "course.chapter.resetConfirm")}</p>
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            data-chapter-reset-confirm
                            className="rounded border border-studio-border px-2 py-1 text-caption text-studio-warning-fg hover:bg-studio-hover"
                            onClick={() => { closeMenu(); void onResetLines(trainableIds); }}
                          >
                            {tCourse(locale, "course.line.confirmReset")}
                          </button>
                          {/* Focus moves here when the menu items unmount, so Escape still closes the menu. */}
                          <button type="button" autoFocus className="rounded px-2 py-1 text-caption text-studio-muted hover:bg-studio-hover" onClick={() => setConfirming(false)}>
                            {tCourse(locale, "course.line.cancel")}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </MenuSurface>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      {chapterPaused ? <p role="status" className="mt-2 text-caption text-studio-muted">{tCourse(locale, "course.chapter.pausedNote")}</p> : null}
      {hasVideo ? <ChapterTrack locale={locale} /> : null}
      {variations.length === 0 ? (
        <p className="mt-3 text-body text-studio-muted">{tCourse(locale, "course.variation.empty")}</p>
      ) : <ul aria-label={tCourse(locale, "course.chapter.linesStep")} className="mt-3 space-y-2">
        {variations.map(({ line: variation, number: lineNumber }) => (
          <LineCard
            key={variation.id}
            courseSlug={course.slug}
            courseHref={base}
            variation={variation}
            filter={filter}
            number={lineNumber}
            progress={progress}
            newMoveCount={newMoveCounts?.[variation.id]}
            notation={notations?.[variation.id]}
            onPause={onPauseLine}
            onReset={onResetLine}
            locale={locale}
            now={now}
          />
        ))}
      </ul>}
      {chapterNav("mt-8 flex items-center justify-between gap-3 border-t border-studio-border pt-4", true)}
    </section>
  );
}
