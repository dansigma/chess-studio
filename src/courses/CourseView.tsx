"use client";

import { StudyFilterSelect } from "./ui/StudyFilterSelect";
import { STUDY_FILTER_PARAM, isTrainable, studyFilter, studyScope, withStudyFilter, type StudyFilter } from "./variation-types";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GitBranch } from "lucide-react";
import { importPgn } from "@/src/chess/pgn";
import { writeCourseStudyImport } from "@/src/chess/share-board";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { newMoveCount, projectMoveProgress, type CourseMoveData } from "./move-progress";
import { lessonFrames } from "./lesson.ts";
import { CourseChrome } from "./CourseChrome";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { SiteFooter } from "@/src/site/SiteFooter";
import { AdminPreviewBanner } from "./ui/AdminPreviewBanner";
import { CourseEditLink } from "./ui/CourseEditLink";
import { CourseRatings } from "./ui/CourseRatings";
import { CourseOverview } from "./ui/CourseOverview";
import { CourseProgressHeader } from "./ui/CourseProgressHeader";
import { CourseStudyRail } from "./ui/CourseStudyRail";
import { CourseInfoCard } from "./ui/CourseInfoCard";
import { CourseSyllabus } from "./ui/CourseSyllabus";
import { AddToRepertoireDialog } from "./ui/AddToRepertoireDialog";
import { courseExploreImport, repertoireImport } from "./studio-bridge";
import { Button } from "@/src/studio/ui/Button";
import { ChapterDetail } from "./ui/ChapterDetail";
import { ChapterGrid } from "./ui/ChapterGrid";
import { CHAPTER_PARAM, chapterIndex } from "./chapter-param";
import { COURSE_TAB_ABOUT, COURSE_TAB_PARAM, courseTab, withCourseTab, type CourseTab } from "./course-tab-param";
import { Segmented } from "@/src/studio/ui/Controls";
import { hasCourseProgress } from "./progress-summary";
import { courseVariationIds, resetCourseLines, setCourseLinePaused, setCourseLinesPaused } from "./store";
import { lineNotation } from "./line-list";
import { checkCourseAccess, recordEnrollment } from "./enrollment";
import { loginHref } from "@/src/lib/auth/redirect-path";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import type { Course, CourseVariation, VariationProgress } from "./types";
import { useCourseContent } from "./use-course-content";
import { useProjectedCourseProgress } from "./use-course-progress";
import { useCourseData } from "./use-courses";
import { usePreferencesStore } from "@/src/store/preferences-store";

export function CourseView({
  course,
  previewBasePath,
  previewQueueHref,
}: {
  course: Course;
  previewBasePath?: string;
  previewQueueHref?: string;
}) {
  const locale = usePreferencesStore((state) => state.locale);
  const { progress, moveProgress, admin, isAdmin, ready, signedIn, userId, source, refreshProgress } = useCourseData();
  const isPreview = Boolean(previewBasePath || previewQueueHref);
  const courseHref = previewBasePath ?? `/courses/${course.slug}`;
  const effectiveReady = !isPreview && ready;
  const outlinedProgress = useMemo(
    () => projectMoveProgress(progress, moveProgress?.[course.id], course.id),
    [course.id, moveProgress, progress],
  );
  const hasProgress = effectiveReady && hasCourseProgress(course, outlinedProgress);
  const content = useCourseContent(course, 0, hasProgress);
  const studyCourse = useMemo(
    () => course.contentLoaded === false && content.status === "ready"
      ? { ...course, chapters: content.chapters, contentLoaded: true }
      : course,
    [course, content],
  );
  const effectiveProgress = useProjectedCourseProgress(studyCourse, progress, moveProgress, effectiveReady);

  // SIG-1712: the URL params (?linhas/?capitulo/?aba) live in state, read on
  // mount — following CatalogView (SIG-1356) instead of useSearchParams,
  // which suspended this tree into a client-side-render bailout and left the
  // ISR prerender with only the site chrome (no h1, no syllabus links).
  // Initial state is empty so the server render and the first client render
  // agree (filter "all", chapter grid closed); the effect then syncs from
  // the address. popstate covers Back/Forward; the document click listener
  // covers same-page <Link> navigations (?capitulo=…), which Next soft-
  // navigates via history.pushState without firing popstate — the anchor's
  // href is the target either way. The router.push writers inside the body
  // (study filter, tabs) update this state at the write site instead.
  const [urlParams, setUrlParams] = useState<URLSearchParams>(() => new URLSearchParams());
  useEffect(() => {
    const readUrl = () => setUrlParams(new URLSearchParams(window.location.search));
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) {
        return;
      }
      const href = new URL(anchor.href, window.location.href);
      if (
        href.origin === window.location.origin &&
        href.pathname === window.location.pathname &&
        href.search !== window.location.search
      ) {
        setUrlParams(new URLSearchParams(href.search));
      }
    };
    readUrl();
    window.addEventListener("popstate", readUrl);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("popstate", readUrl);
      document.removeEventListener("click", onClick);
    };
  }, []);
  const onFilterChange = (next: StudyFilter) => {
    setUrlParams((prev) => {
      const params = new URLSearchParams(prev);
      if (next === "all") params.delete(STUDY_FILTER_PARAM);
      else params.set(STUDY_FILTER_PARAM, next);
      return params;
    });
  };
  const onTabParamChange = (tab: CourseTab) => {
    setUrlParams((prev) => {
      const params = new URLSearchParams(prev);
      if (tab === "sobre") params.set(COURSE_TAB_PARAM, COURSE_TAB_ABOUT);
      else params.delete(COURSE_TAB_PARAM);
      return params;
    });
  };

  // SIG-1052: first open per signed-in user and course. Fires once per
  // session via the module guard inside recordEnrollment; anonymous visitors
  // and built-in seed courses record nothing. SIG-1177: gated on course
  // access — a signed-in user without access (locked premium landing) must
  // not create an enrollment row. The access decision comes from the existing
  // public.can_access_course gate (same source of truth as the lesson
  // content read); failures close the gate without throwing.
  useEffect(() => {
    if (isPreview || isAdmin || !signedIn || !userId || course.builtin || course.status !== "published") {
      return;
    }
    const supabase = createBrowserSupabase();
    if (!supabase) {
      return;
    }
    void (async () => {
      if (!(await checkCourseAccess(supabase, course.id))) {
        return;
      }
      await recordEnrollment(supabase, userId, course.id);
    })();
  }, [isPreview, isAdmin, signedIn, userId, course.builtin, course.id, course.status]);

  const body = {
    course, studyCourse, courseHref, progress: effectiveProgress, ready: effectiveReady,
    locale, isPreview, source, signedIn, isAdmin, userId, moveData: moveProgress?.[course.id],
    filter: studyFilter(urlParams.get(STUDY_FILTER_PARAM)),
    chapterParam: urlParams.get(CHAPTER_PARAM),
    tabParam: urlParams.get(COURSE_TAB_PARAM),
    onFilterChange, onTabParamChange,
    onPause: async (id: string, paused: boolean) => {
      const result = setCourseLinePaused(studyCourse, id, paused);
      refreshProgress();
      const warning = await result;
      refreshProgress();
      return warning;
    },
    onPauseLines: async (ids: string[], paused: boolean) => {
      const result = setCourseLinesPaused(studyCourse, ids, paused);
      refreshProgress();
      const warning = await result;
      refreshProgress();
      return warning;
    },
    onResetLines: async (ids: string[]) => {
      const result = resetCourseLines(studyCourse, ids);
      refreshProgress();
      const warning = await result;
      refreshProgress();
      return warning;
    },
  };

  return (
    <div className="min-h-full bg-studio-bg">
      <CourseChrome admin={admin} isAdmin={isAdmin} />
      {previewQueueHref ? <AdminPreviewBanner href={previewQueueHref} locale={locale} /> : null}
      <CourseBody {...body} />
      {/* SIG-1743: course pages carry the shared site footer. */}
      <SiteFooter />
    </div>
  );
}

type CourseBodyProps = {
  course: Course;
  /** The course with gated content filled in (== course until it loads). */
  studyCourse: Course;
  courseHref: string;
  progress: Record<string, VariationProgress>;
  ready: boolean;
  onPause?: (id: string, paused: boolean) => Promise<string | null>;
  onPauseLines?: (ids: string[], paused: boolean) => Promise<string | null>;
  onResetLines?: (ids: string[]) => Promise<string | null>;
  locale: SiteLocale;
  isPreview: boolean;
  source: ReturnType<typeof useCourseData>["source"];
  signedIn: boolean;
  userId: string | null;
  isAdmin: boolean;
  moveData?: CourseMoveData;
  filter?: StudyFilter;
  chapterParam?: string | null;
  tabParam?: string | null;
  /** SIG-1712: keep the URL-param state in step with the router.push writers. */
  onFilterChange?: (filter: StudyFilter) => void;
  onTabParamChange?: (tab: CourseTab) => void;
};

function CourseBody({
  course, studyCourse, courseHref, progress, ready, locale, isPreview, source, signedIn, isAdmin, userId, moveData,
  filter = "all", chapterParam, tabParam, onPause, onPauseLines, onResetLines, onFilterChange, onTabParamChange,
}: CourseBodyProps) {
  const router = useRouter();
  // SIG-1794: the merged course tree for "Explore this course", built from
  // the gated content and projected progress when both are readable. Null
  // for previews, outlines and locked courses — the rail hides the entry.
  const exploreImport = useMemo(
    () => (isPreview ? null : courseExploreImport(studyCourse, progress)),
    [isPreview, studyCourse, progress],
  );
  // SIG-1646: what the student is about to add to the repertoire (course or chapter).
  const [adding, setAdding] = useState<{ scope: string; variations: CourseVariation[] } | null>(null);
  // Reset can remove the rail before a remote save finishes.
  const [railNotice, setRailNotice] = useState<string | null>(null);
  // SIG-1702: the returning student's tab. The URL (`?aba=sobre`) is the
  // source of truth on load; local state mirrors it so switching feels
  // instant, and re-syncs during render when Back/Forward changes the URL.
  const [activeTab, setActiveTab] = useState<CourseTab>(() => courseTab(tabParam));
  const [syncedTabParam, setSyncedTabParam] = useState(tabParam);
  if (syncedTabParam !== tabParam) {
    setSyncedTabParam(tabParam);
    setActiveTab(courseTab(tabParam));
  }
  const addable = (variations: readonly CourseVariation[]) => {
    // Gated content arrives in `studyCourse`; the outline has empty PGNs.
    const full = new Map(studyCourse.chapters.flatMap((chapter) => chapter.variations).map((line) => [line.id, line]));
    return variations.map((line) => full.get(line.id) ?? line).filter((line) => line.pgn.trim().length > 0);
  };
  const scopedCourse = useMemo(() => studyScope(course, filter), [course, filter]);
  const lineFrames = useMemo(() => {
    const frames: Record<string, ReturnType<typeof lessonFrames>> = {};
    for (const chapter of studyCourse.chapters) {
      for (const variation of chapter.variations) {
        // An outline variation (pgn: "") has no moves loaded yet: the count is unknown.
        if (variation.pgn.trim()) {
          frames[variation.id] = lessonFrames(importPgn(variation.pgn).tree, studyCourse.color);
        }
      }
    }
    return frames;
  }, [studyCourse]);
  const frameCounts = useMemo(() => Object.fromEntries(
    Object.entries(lineFrames).map(([id, frames]) => [id, frames.length]),
  ), [lineFrames]);
  const notations = useMemo(() => Object.fromEntries(
    Object.entries(lineFrames).map(([id, frames]) => [id, lineNotation(frames, locale)]),
  ), [lineFrames, locale]);
  const newMoveCounts = useMemo(() => Object.fromEntries(
    Object.entries(lineFrames).map(([id, frames]) => [id, newMoveCount(frames, progress[id]?.studentMoves)]),
  ), [lineFrames, progress]);

  const variationIds = courseVariationIds(course);
  // SIG-1362: students with progress study from the chapter grid; everyone
  // else keeps the syllabus. Progress is client-only, so the switch happens
  // once `ready` — never during the prerender. Preview stays on full syllabus.
  const studentGrid = ready && hasCourseProgress(course, progress);
  // SIG-1702: a returning student (progress, or a `?capitulo=N` deep link)
  // gets the compact bar and Capítulos | Sobre o curso tabs instead of the
  // full presentation; first-time visitors keep the presentation page.
  const shownChapterCount = course.chapters.filter((chapter) => chapter.variations.length > 0).length;
  const openChapterIndex = chapterIndex(chapterParam ?? null, shownChapterCount);
  const returning = !isPreview && ready && (studentGrid || openChapterIndex !== null);
  const onTabChange = (value: CourseTab) => {
    setActiveTab(value);
    onTabParamChange?.(value);
    const params = new URLSearchParams();
    if (chapterParam) params.set(CHAPTER_PARAM, chapterParam);
    if (filter !== "all") params.set(STUDY_FILTER_PARAM, filter);
    const query = params.toString();
    router.push(withCourseTab(query ? `${courseHref}?${query}` : courseHref, value), { scroll: false });
  };
  // SIG-1702: the study filter only earns its place when a line is tagged
  // priority or quick-start; it shares one row with the repertoire button.
  const showStudyFilter = shownChapterCount > 0 && course.chapters.some((chapter) =>
    chapter.variations.some((line) => isTrainable(line) && (line.priority === true || line.quickstart === true)));
  const courseRepertoireLines = addable(course.chapters.flatMap((chapter) => chapter.variations));
  const showRepertoire = !isPreview && courseRepertoireLines.length > 0;
  const studyControls = showStudyFilter || showRepertoire ? (
    <div className="mt-6 flex flex-wrap items-center gap-3">
      {showStudyFilter ? (
        <StudyFilterSelect
          locale={locale}
          href={chapterParam ? `${courseHref}?${CHAPTER_PARAM}=${encodeURIComponent(chapterParam)}` : courseHref}
          filter={filter}
          onChange={onFilterChange}
        />
      ) : null}
      {showRepertoire ? (
        <Button
          variant="secondary"
          size="sm"
          className="ml-auto"
          onClick={() => setAdding({ scope: course.title, variations: courseRepertoireLines })}
        >
          <GitBranch size={14} aria-hidden="true" />
          {tCourse(locale, "course.studio.addCourseToRepertoire")}
        </Button>
      ) : null}
    </div>
  ) : null;
  // SIG-1721: the sign-in link returns to this course page, keeping the
  // URL params (study filter, open chapter, tab) the guest was looking at.
  const noticeParams = new URLSearchParams();
  if (filter !== "all") noticeParams.set(STUDY_FILTER_PARAM, filter);
  if (chapterParam) noticeParams.set(CHAPTER_PARAM, chapterParam);
  if (tabParam) noticeParams.set(COURSE_TAB_PARAM, tabParam);
  const noticeQuery = noticeParams.toString();
  const signInHref = loginHref(`${courseHref}${noticeQuery ? `?${noticeQuery}` : ""}`);
  const savedNotice = variationIds.length > 0 && !isPreview ? (<div className="mt-5">
    {source === "account" ? (
      <p className="mt-2 text-caption text-studio-muted">{tCourse(locale, "course.course.savedAccount")}</p>
    ) : signedIn ? (
      <p className="mt-2 text-caption text-studio-warning-fg">{tCourse(locale, "course.catalog.browserOnly")}</p>
    ) : (
      <p className="mt-2 text-caption text-studio-muted">
        <Link href={signInHref} className="inline-block min-h-6 min-w-6 text-studio-accent-text underline underline-offset-2">
          {tCourse(locale, "course.common.signIn")}
        </Link>{" "}
        {tCourse(locale, "course.catalog.signinSuffix")}
      </p>
    )}
  </div>) : null;
  const ratings = !isPreview && course.status === "published" && !course.builtin ? (
    <CourseRatings
      key={course.id}
      id={course.id}
      userId={userId}
      ready={ready}
      hasProgress={studentGrid}
      initialRating={course.rating}
      initialReviews={course.reviews}
      locale={locale}
    />
  ) : null;
  // SIG-1789: the study rail is for students who have started the course —
  // the same gate as the chapter grid. Deep-link chapter views without
  // progress and the first-time presentation stay rail-free.
  const showRail = returning && studentGrid;
  const presentation = (showCta: boolean, showTitleHeading = true) => (
    <>
      <CourseOverview
        course={course}
        locale={locale}
        showTitleHeading={showTitleHeading}
        aside={
          <CourseInfoCard
            course={course}
            courseHref={courseHref}
            progress={progress}
            ready={ready}
            filter={filter}
            locale={locale}
            showCta={showCta}
          />
        }
      />
      {savedNotice}
    </>
  );

  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className={showRail ? "mx-auto max-w-7xl px-6 py-8 outline-none" : "mx-auto max-w-5xl px-6 py-8 outline-none"}>
      {isAdmin && !isPreview && !course.builtin ? <CourseEditLink id={course.id} locale={locale} /> : null}
      {!showRail && railNotice ? (
        <p role="alert" className="mb-3 text-body text-studio-warning-fg">{railNotice}</p>
      ) : null}
      {returning ? (
        <>
          <CourseProgressHeader
            course={course}
            courseHref={courseHref}
            progress={progress}
            ready={ready}
            filter={filter}
            locale={locale}
            chapterNumber={openChapterIndex !== null ? openChapterIndex + 1 : null}
          />
          <div className="mb-6">
            <Segmented
              compact
              ariaLabel={tCourse(locale, "course.course.tabsAria")}
              value={activeTab}
              options={[
                { value: "capitulos", label: tCourse(locale, "course.chapters.heading") },
                { value: "sobre", label: tCourse(locale, "course.course.aboutTab") },
              ]}
              onChange={onTabChange}
            />
          </div>
          {/* SIG-1789: permanent study rail beside the tab content on
              desktop; stacked under it on smaller screens. */}
          <div className={showRail ? "xl:grid xl:grid-cols-[minmax(0,1fr)_320px] xl:items-start xl:gap-6" : undefined}>
            <div className="min-w-0">
              {activeTab === "sobre" ? (
                <>
                  {presentation(false, false)}
                  {ratings}
                </>
              ) : (
                <>
                  {studyControls}
                  <CourseChapters newMoveCounts={newMoveCounts} notations={notations} onPause={isPreview ? undefined : onPause} onPauseLines={isPreview ? undefined : onPauseLines} onResetLines={isPreview ? undefined : onResetLines} course={studyCourse} courseHref={courseHref} progress={progress} locale={locale} filter={filter} chapterParam={chapterParam} />
                </>
              )}
            </div>
            {showRail ? (
              <CourseStudyRail
                course={studyCourse}
                courseHref={courseHref}
                progress={progress}
                ready={ready}
                locale={locale}
                userId={userId}
                moveData={moveData}
                notice={railNotice}
                onNotice={setRailNotice}
                exploreAvailable={Boolean(exploreImport)}
                onExploreCourse={exploreImport ? () => {
                  if (writeCourseStudyImport(exploreImport)) router.push("/studio");
                } : undefined}
                onPauseLines={isPreview ? undefined : onPauseLines}
                onResetLines={isPreview ? undefined : onResetLines}
              />
            ) : null}
          </div>
        </>
      ) : (
        <>
          {presentation(true)}
          {studyControls}
          {filter === "all" || scopedCourse.chapters.some((chapter) => chapter.variations.length > 0) ? (
            <CourseSyllabus
              course={scopedCourse}
              filter={filter}
              courseHref={courseHref}
              locale={locale}
              progress={progress}
              frameCounts={frameCounts}
              newMoveCounts={newMoveCounts}
              onAddChapterToRepertoire={(chapter) => {
                const variations = addable(chapter.variations);
                if (variations.length > 0) setAdding({ scope: chapter.title, variations });
              }}
              onOpenInStudio={(variation) => {
                const written = writeCourseStudyImport({
                  title: `${course.title} — ${variation.title}`,
                  pgn: variation.pgn,
                });
                router.push(written ? "/studio" : withStudyFilter(`${courseHref}/${variation.id}`, filter));
              }}
            />
          ) : (
            <p className="mt-4 text-body text-studio-muted">{tCourse(locale, "course.variation.empty")}</p>
          )}
          {ratings}
        </>
      )}
      {adding ? (
        <AddToRepertoireDialog
          locale={locale}
          scope={adding.scope}
          lineCount={adding.variations.length}
          color={studyCourse.color}
          onClose={() => setAdding(null)}
          onConfirm={() => {
            const payload = repertoireImport(adding.scope === course.title ? course.title : `${course.title} — ${adding.scope}`, studyCourse.color, adding.variations);
            setAdding(null);
            if (payload && writeCourseStudyImport(payload)) router.push("/studio");
          }}
        />
      ) : null}
    </main>
  );
}

/**
 * SIG-1362: the enrolled student's chapter area. Reads `?capitulo=N` from the
 * address and shows the chapter detail or, without a valid chapter, the grid.
 * The gated course content fills in chapter video links and descriptions for
 * outline-only courses.
 */
function CourseChapters({
  newMoveCounts,
  notations,
  onPause,
  onPauseLines,
  onResetLines,
  course,
  courseHref,
  progress,
  locale,
  filter,
  chapterParam,
}: {
  course: Course;
  courseHref: string;
  newMoveCounts: Record<string, number | undefined>;
  notations: Record<string, string | undefined>;
  onPause?: (id: string, paused: boolean) => Promise<string | null>;
  onPauseLines?: (ids: string[], paused: boolean) => Promise<string | null>;
  onResetLines?: (ids: string[]) => Promise<string | null>;
  progress: Record<string, VariationProgress>;
  locale: SiteLocale;
  filter: StudyFilter;
  chapterParam?: string | null;
}) {
  const chapters = useMemo(
    () => course.chapters.filter((chapter) => chapter.variations.length > 0),
    [course],
  );
  const index = chapterIndex(chapterParam ?? null, chapters.length);
  if (index === null) {
    return <ChapterGrid course={course} courseHref={courseHref} chapters={chapters} filter={filter} progress={progress} locale={locale} />;
  }
  return (
    <ChapterDetail
      newMoveCounts={newMoveCounts}
      notations={notations}
      chapterCount={chapters.length}
      onPauseLine={onPause}
      onPauseLines={onPauseLines}
      onResetLines={onResetLines}
      onResetLine={onResetLines ? (id) => onResetLines([id]) : undefined}
      course={course}
      courseHref={courseHref}
      chapter={chapters[index]}
      number={index + 1}
      filter={filter}
      progress={progress}
      locale={locale}
    />
  );
}
