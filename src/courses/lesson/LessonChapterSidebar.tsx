"use client";

// SIG-1787: the lesson's chapter sidebar. Every chapter of the course is an
// expandable section (the chapter holding the open line starts — and stays,
// across line changes — expanded); each variation is a titled link carrying
// its learning status, a separate due-for-review state and a separate
// current-line state, all spelled out in its accessible name. Only titles
// and progress leave this component: no PGN, comments or solutions, so a
// Test chapter's exercises and a pending quiz question stay secret here
// exactly as they do in the commentary panel. Switching lines preserves
// the study filter (`withStudyFilter`), or the caller can point the links
// under a preview base path. Below `xl` the same content is served from
// the `LessonChapterDrawer` instead of the desktop column.
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { LESSON_SIDEBAR_MIN_WIDTH } from "./lesson-display";
import Link from "next/link";
import { ChevronDown, PanelLeftOpen, X } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { IconButton } from "@/src/studio/ui/Button";
import { useDialogFocus } from "@/src/studio/ui/use-dialog-focus";
import { lineStatus, type LineStatus } from "../line-status";
import { courseImageUrl } from "../media";
import { dueMoves } from "../progress";
import { chapterSummary } from "../progress-summary";
import { isTestChapter, type Course, type VariationProgress } from "../types";
import {
  isTrainable,
  matchesStudyFilter,
  withStudyFilter,
  type StudyFilter,
} from "../variation-types";
import { CourseCoverFallback } from "../ui/CourseCoverFallback";
import { CourseCoverImg } from "../ui/CourseCoverImg";

/** The drawer's trigger carries this id so closing returns focus to it. */
export const LESSON_SIDEBAR_TRIGGER_ID = "lesson-sidebar-trigger";
/** Default id of the drawer panel, referenced by the trigger's `aria-controls`. */
export const LESSON_SIDEBAR_DRAWER_ID = "lesson-chapter-drawer";

const STATUS_DOT: Record<LineStatus, string> = {
  notLearned: "bg-studio-border-strong",
  learning: "bg-studio-accent",
  mature: "bg-studio-success",
  difficult: "bg-studio-warning-fg",
  paused: "bg-studio-faint",
};

type SidebarCourse = Pick<
  Course,
  | "title"
  | "coverUrl"
  | "theme"
  | "color"
  | "authorName"
  | "authorTitle"
  | "authorRating"
  | "authorPhotoUrl"
  | "chapters"
>;

/** Header button that opens the chapter drawer (rendered below `xl`). */
export function LessonSidebarTrigger({
  locale,
  open,
  onClick,
}: {
  locale: SiteLocale;
  open: boolean;
  onClick: () => void;
}) {
  return (
    <IconButton
      id={LESSON_SIDEBAR_TRIGGER_ID}
      label={tCourse(locale, "course.lesson.sidebar.open")}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-controls={open ? LESSON_SIDEBAR_DRAWER_ID : undefined}
      onClick={onClick}
    >
      <PanelLeftOpen size={16} aria-hidden="true" />
    </IconButton>
  );
}

/**
 * Left drawer holding the chapter list on narrow windows. A real modal
 * dialog: labelled by its heading, focus moves inside on open and is
 * trapped there, Escape (topmost dialog only, like `Dialog`) or the scrim
 * closes it, and closing returns focus to the header trigger.
 */
export function LessonChapterDrawer({
  locale,
  onClose,
  children,
}: {
  locale: SiteLocale;
  onClose: () => void;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const returnFocus = useCallback(
    () => {
      const trigger = document.getElementById(LESSON_SIDEBAR_TRIGGER_ID);
      if (window.innerWidth < LESSON_SIDEBAR_MIN_WIDTH) return trigger;
      const main = trigger?.closest("main");
      return main?.querySelector<HTMLElement>('[data-study-grid] [data-lesson-chapter-sidebar] [aria-current="step"]') ?? main ?? null;
    },
    [],
  );
  useDialogFocus(panelRef, true, returnFocus);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (dialogs.length > 0 && dialogs[dialogs.length - 1] !== panelRef.current) {
        return;
      }
      if (document.querySelector("[data-escape-defer]")) {
        return;
      }
      event.stopPropagation();
      event.stopImmediatePropagation();
      onCloseRef.current();
    }
    function closeOnDesktop() {
      if (window.innerWidth >= LESSON_SIDEBAR_MIN_WIDTH) onCloseRef.current();
    }
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", closeOnDesktop);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", closeOnDesktop);
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[1100] flex bg-studio-scrim"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        id={LESSON_SIDEBAR_DRAWER_ID}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-lesson-chapter-drawer=""
        className="flex h-full w-[min(320px,88vw)] min-w-0 flex-col border-r border-studio-border-strong bg-studio-elevated shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3">
          <h2 id={titleId} className="text-body font-semibold text-studio-fg">
            {tCourse(locale, "course.lesson.sidebar.aria")}
          </h2>
          <IconButton
            label={tCourse(locale, "course.lesson.sidebar.close")}
            shortcut="Esc"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 p-2 pt-0">{children}</div>
      </div>
    </div>
  );
}

export function LessonChapterSidebar({
  locale,
  course,
  courseHref,
  currentVariationId,
  filter = "all",
  progress,
  now = new Date(),
  reviewHref,
  onNavigate,
}: {
  locale: SiteLocale;
  course: SidebarCourse;
  /** Base the variation links hang from (the course page, or a preview). */
  courseHref: string;
  currentVariationId: string;
  filter?: StudyFilter;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  now?: Date;
  /** Whole-course review route; omitted in preview, where none exists. */
  reviewHref?: string;
  /** Called when a course link is followed (the drawer closes itself). */
  onNavigate?: () => void;
}) {
  const uid = useId().replace(/:/g, "");
  const chapters = course.chapters.filter(
    (chapter) => chapter.variations.length > 0,
  );
  const currentChapterId =
    chapters.find((chapter) =>
      chapter.variations.some((line) => line.id === currentVariationId),
    )?.id;
  const [expandedIds, setExpandedIds] = useState<string[]>(() =>
    currentChapterId ? [currentChapterId] : [],
  );
  // Following a sidebar link to another chapter expands that chapter too.
  // Render-phase adjustment (the LessonView lessonKey pattern): a manual
  // collapse of the current chapter sticks until the open line moves.
  const [lastVariationId, setLastVariationId] = useState(currentVariationId);
  if (currentVariationId !== lastVariationId) {
    setLastVariationId(currentVariationId);
    if (currentChapterId && !expandedIds.includes(currentChapterId)) {
      setExpandedIds([...expandedIds, currentChapterId]);
    }
  }

  const cover = courseImageUrl(course.coverUrl);
  const photo = courseImageUrl(course.authorPhotoUrl);
  const courseDue = dueMoves(
    chapters.flatMap((chapter) =>
      chapter.variations.filter(isTrainable).map((line) => line.id),
    ),
    progress,
    now,
  ).size;
  const count = (value: number) => formatInteger(locale, value);
  const toggleChapter = (chapterId: string) =>
    setExpandedIds((previous) =>
      previous.includes(chapterId)
        ? previous.filter((id) => id !== chapterId)
        : [...previous, chapterId],
    );

  return (
    <div
      data-lesson-chapter-sidebar=""
      className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-chrome"
    >
      <nav
        aria-label={tCourse(locale, "course.lesson.sidebar.tabsAria")}
        className="shrink-0 px-3 pt-3"
      >
        <div className="flex rounded-lg border border-studio-border bg-studio-panel p-0.5">
          {/* Learn is the section already showing (the chapter list below),
              so it marks the current page instead of linking away from the
              lesson mid-pass; Review is the link to the review session. */}
          <span
            aria-current="page"
            data-sidebar-tab="learn"
            className="flex h-8 min-w-0 flex-1 items-center justify-center rounded-md bg-studio-selected px-3 text-body font-medium text-studio-fg"
          >
            {tCourse(locale, "course.lesson.mode.learn")}
          </span>
          {reviewHref ? (
            <Link
              href={reviewHref}
              data-sidebar-tab="review"
              aria-label={
                courseDue > 0
                  ? tCourse(locale, "course.progress.header.review", {
                      count: count(courseDue),
                    })
                  : undefined
              }
              onClick={onNavigate}
              className="flex h-8 min-w-0 flex-1 items-center justify-center rounded-md px-3 text-body font-medium text-studio-muted hover:bg-studio-hover hover:text-studio-fg"
            >
              {tCourse(locale, "course.review.title")}
              {courseDue > 0 ? (
                <span
                  aria-hidden="true"
                  className="ml-1.5 rounded-full bg-studio-warning-bg px-1.5 text-caption tabular-nums text-studio-warning-fg"
                >
                  {count(courseDue)}
                </span>
              ) : null}
            </Link>
          ) : null}
        </div>
      </nav>

      <div className="flex shrink-0 items-center gap-3 px-3 pb-3 pt-3">
        <div className="h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-studio-border bg-studio-hover">
          {cover ? (
            <CourseCoverImg
              coverUrl={cover}
              sizes="48px"
              className="h-full w-full object-cover"
            />
          ) : (
            <CourseCoverFallback
              theme={course.theme}
              color={course.color}
              locale={locale}
              compact
            />
          )}
        </div>
        <div className="min-w-0">
          <p className="line-clamp-2 text-body font-semibold leading-snug text-studio-fg">
            {course.title}
          </p>
          {course.authorName ? (
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-caption text-studio-muted">
              {photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- author photos are supplied as HTTPS URLs
                <img
                  src={photo}
                  width={16}
                  height={16}
                  alt=""
                  className="size-4 shrink-0 rounded-full object-cover"
                />
              ) : null}
              <span className="truncate">
                {tCourse(locale, "course.catalog.by", {
                  author: course.authorName,
                })}
              </span>
            </p>
          ) : null}
          {course.authorTitle || course.authorRating != null ? (
            <p className="truncate text-caption text-studio-faint">
              {[
                course.authorTitle,
                course.authorRating != null
                  ? tCourse(locale, "course.author.rating", {
                      rating: count(course.authorRating),
                    })
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
        </div>
      </div>

      <nav
        aria-label={tCourse(locale, "course.lesson.sidebar.aria")}
        className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
      >
        <div className="space-y-1">
          {chapters.map((chapter, chapterIndex) => {
            const summary = chapterSummary(chapter, progress, now);
            const percent =
              summary.total > 0
                ? Math.round((summary.learned / summary.total) * 100)
                : 0;
            const percentText = tCourse(
              locale,
              "course.lesson.sidebar.chapterProgress",
              {
                percent: count(percent),
                learned: count(summary.learned),
                total: count(summary.total),
              },
            );
            const dueText =
              summary.due === 1
                ? tCourse(locale, "course.lesson.sidebar.dueOne")
                : summary.due > 1
                  ? tCourse(locale, "course.lesson.sidebar.dueOther", {
                      count: count(summary.due),
                    })
                  : null;
            const expanded = expandedIds.includes(chapter.id);
            const regionId = `${uid}-chapter-${chapterIndex}`;
            const visible = chapter.variations.filter((line) =>
              matchesStudyFilter(line, filter),
            );
            return (
              <div key={chapter.id} className="min-w-0">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-controls={expanded ? regionId : undefined}
                    data-sidebar-chapter-toggle={chapter.id}
                    onClick={() => toggleChapter(chapter.id)}
                    className="flex min-h-10 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left hover:bg-studio-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-accent"
                  >
                    <ChevronDown
                      size={14}
                      aria-hidden="true"
                      className={`shrink-0 text-studio-muted transition-transform ${expanded ? "rotate-180" : ""}`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="min-w-0 truncate text-body font-medium text-studio-fg">
                          {chapter.title}
                        </span>
                        {isTestChapter(chapter) ? (
                          <span className="shrink-0 rounded-full bg-studio-warning-bg px-1.5 py-0.5 text-caption font-medium text-studio-warning-fg">
                            {tCourse(locale, "course.chapter.test")}
                          </span>
                        ) : null}
                      </span>
                      <span className="block text-caption tabular-nums text-studio-muted">
                        {percentText}
                        {dueText ? (
                          <span className="sr-only"> · {dueText}</span>
                        ) : null}
                      </span>
                    </span>
                  </button>
                  {summary.due > 0 ? (
                    <span
                      aria-hidden="true"
                      className="shrink-0 rounded-full bg-studio-warning-bg px-1.5 py-0.5 text-caption tabular-nums text-studio-warning-fg"
                    >
                      {count(summary.due)}
                    </span>
                  ) : null}
                </div>
                <div
                  role="progressbar"
                  aria-label={`${chapter.title}: ${percentText}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  className="mx-3 mb-1.5 h-1 overflow-hidden rounded-full bg-studio-hover"
                >
                  <div
                    className="h-full rounded-full bg-studio-accent"
                    style={{ width: `${percent}%` }}
                  />
                </div>
                {expanded ? (
                  <ul
                    id={regionId}
                    aria-label={chapter.title}
                    className="space-y-0.5 pb-2 pl-3 pr-1"
                  >
                    {visible.length === 0 ? (
                      <li className="px-2 py-1 text-caption text-studio-muted">
                        {tCourse(locale, "course.variation.empty")}
                      </li>
                    ) : (
                      visible.map((variation) => {
                        const trainable = isTrainable(variation);
                        const status = trainable
                          ? lineStatus(progress[variation.id], now)
                          : null;
                        const statusText = status
                          ? tCourse(locale, `course.status.${status}`)
                          : tCourse(locale, "course.variation.informational");
                        const dueCount = trainable
                          ? dueMoves([variation.id], progress, now).size
                          : 0;
                        const current = variation.id === currentVariationId;
                        const labelParts = [variation.title, statusText];
                        if (dueCount === 1) {
                          labelParts.push(
                            tCourse(locale, "course.lesson.sidebar.dueOne"),
                          );
                        } else if (dueCount > 1) {
                          labelParts.push(
                            tCourse(locale, "course.lesson.sidebar.dueOther", {
                              count: count(dueCount),
                            }),
                          );
                        }
                        if (current) {
                          labelParts.push(
                            tCourse(locale, "course.lesson.sidebar.current"),
                          );
                        }
                        return (
                          <li key={variation.id} className="min-w-0">
                            <Link
                              href={withStudyFilter(
                                `${courseHref}/${variation.id}`,
                                filter,
                              )}
                              aria-label={labelParts.join(" · ")}
                              aria-current={current ? "step" : undefined}
                              data-sidebar-line={variation.id}
                              data-current={current || undefined}
                              data-due={dueCount > 0 || undefined}
                              onClick={onNavigate}
                              className={`flex min-h-10 items-center gap-2 rounded-lg border-l-2 px-2 py-1.5 hover:bg-studio-hover ${
                                current
                                  ? "border-studio-accent bg-studio-hover-strong"
                                  : "border-transparent"
                              }`}
                            >
                              <span
                                aria-hidden="true"
                                className={`size-2 shrink-0 rounded-full ${
                                  status
                                    ? STATUS_DOT[status]
                                    : "bg-studio-faint"
                                }`}
                              />
                              <span className="min-w-0 flex-1">
                                <span
                                  className={`block truncate text-body text-studio-fg ${
                                    current ? "font-semibold" : ""
                                  }`}
                                >
                                  {variation.title}
                                </span>
                                <span className="block truncate text-caption text-studio-muted">
                                  {statusText}
                                </span>
                              </span>
                              {dueCount > 0 ? (
                                <span
                                  aria-hidden="true"
                                  className="shrink-0 rounded-full bg-studio-warning-bg px-1.5 py-0.5 text-caption tabular-nums text-studio-warning-fg"
                                >
                                  {count(dueCount)}
                                </span>
                              ) : null}
                            </Link>
                          </li>
                        );
                      })
                    )}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
