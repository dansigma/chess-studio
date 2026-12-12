"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { Compass, Pause, Play, Trash2 } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import { Panel } from "@/src/studio/ui/Panel";
import { courseProgressSummary, studyWorkload } from "../progress-summary";
import { reviewHref } from "../review-queue";
import { courseVariationIds, PROGRESS_BROWSER_ONLY } from "../store";
import type { CourseMoveData } from "../move-progress";
import type { Course, VariationProgress } from "../types";
import { CourseLeaderboard } from "../community/CourseLeaderboard";
import { CourseLearningStatus } from "./CourseLearningStatus";

const FORECAST_WINDOWS = ["in4h", "in1d", "in3d", "in7d"] as const;

type CourseAction = "pause" | "resume" | "delete";

/**
 * SIG-1789: the returning student's permanent study rail on the course
 * page. The caller stacks it under the content on small screens and pins
 * it as a sticky side column on desktop (`xl:` in `CourseView`). It owns
 * the numbers that used to sit in the compact bar's collapsed details:
 * learning status (5 states, count and %), the study planner (due now
 * links to the course review session; the future buckets are
 * informational), the opt-in course leaderboard, and the whole-course
 * actions. Renders nothing until the student has progress, so the
 * first-time presentation page is unchanged.
 *
 * Future course-settings and explorer sections (separate issues) land as
 * sibling sections in this rail; there are intentionally no placeholder
 * controls for them here.
 */
export function CourseStudyRail({
  course,
  courseHref,
  progress,
  ready = true,
  locale,
  now = new Date(),
  userId,
  moveData,
  onPauseLines,
  onResetLines,
  notice,
  onNotice: report,
  onExploreCourse,
  exploreAvailable = false,
}: {
  /** The whole, unfiltered course — actions and counts never follow the study filter. */
  course: Course;
  courseHref?: string;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  ready?: boolean;
  locale: SiteLocale;
  now?: Date;
  userId: string | null;
  moveData: CourseMoveData | undefined;
  onPauseLines?: (ids: string[], paused: boolean) => Promise<string | null>;
  onResetLines?: (ids: string[]) => Promise<string | null>;
  notice: string | null;
  onNotice: (message: string | null) => void;
  /** SIG-1794: opens the merged course tree in the Studio. Shown only when
   * the caller built a payload from accessible content (never for outline
   * or locked courses, and never under a preview base path). */
  onExploreCourse?: () => void;
  exploreAvailable?: boolean;
}) {
  const [confirming, setConfirming] = useState<CourseAction | null>(null);
  const [pending, setPending] = useState(false);
  const confirmationId = useId();
  const ActionIcon = confirming && { pause: Pause, resume: Play, delete: Trash2 }[confirming];

  if (!ready) {
    return null;
  }
  const summary = courseProgressSummary(course, progress, now);
  if (!summary.total || !summary.hasProgress) {
    return null;
  }

  // SIG-1789: every trainable line of the course, regardless of the
  // selected study filter. The store filters again and keeps the
  // shared-move semantics (see `resetCourseLines` / `setCourseLinesPaused`).
  const trainableIds = courseVariationIds(course);
  const allPaused = summary.total > 0 && summary.statuses.paused === summary.total;
  const workload = studyWorkload(summary.due + FORECAST_WINDOWS.reduce((sum, window) => sum + summary[window], 0));
  const isCustomBase = courseHref !== undefined && courseHref !== `/courses/${course.slug}`;
  const dueHref = !isCustomBase && summary.due > 0 ? reviewHref(course.slug) : null;
  // SIG-1648/SIG-1789: the leaderboard is opt-in and never shown to
  // guests; the database re-checks course access on every read.
  const showLeaderboard = Boolean(userId) && !course.builtin && course.status === "published";
  const showActions = trainableIds.length > 0 && Boolean(onPauseLines || onResetLines);

  async function run(action: CourseAction) {
    setPending(true);
    report(null);
    try {
      const warning = action === "delete"
        ? await onResetLines?.(trainableIds)
        : await onPauseLines?.(trainableIds, action === "pause");
      if (warning) {
        report(warning === PROGRESS_BROWSER_ONLY
          ? tCourse(locale, "course.lesson.browserOnlyFallback")
          : tCourse(locale, "course.actions.error"));
      }
    } catch {
      report(tCourse(locale, "course.actions.error"));
    } finally {
      setConfirming(null);
      setPending(false);
    }
  }

  const confirmCopy: Record<CourseAction, { text: string; confirm: string; label: string }> = {
    pause: {
      text: tCourse(locale, "course.actions.pauseConfirm"),
      confirm: tCourse(locale, "course.actions.confirmPause"),
      label: tCourse(locale, "course.actions.pauseAll"),
    },
    resume: {
      text: tCourse(locale, "course.actions.resumeConfirm"),
      confirm: tCourse(locale, "course.actions.confirmResume"),
      label: tCourse(locale, "course.actions.resumeAll"),
    },
    delete: {
      text: tCourse(locale, "course.actions.deleteConfirm"),
      confirm: tCourse(locale, "course.actions.confirmDelete"),
      label: tCourse(locale, "course.actions.deleteProgress"),
    },
  };

  return (
    <aside
      aria-label={tCourse(locale, "course.studyRail.heading")}
      data-course-study-rail
      className="mt-6 space-y-4 xl:sticky xl:top-40 xl:mt-0 xl:max-h-[calc(100vh-11.5rem)] xl:overflow-y-auto xl:pb-1 xl:pr-1"
    >
      <Panel as="section" aria-label={tCourse(locale, "course.status.heading")} className="border border-studio-border p-4" data-study-rail-status>
        <CourseLearningStatus summary={summary} locale={locale} />
      </Panel>

      <Panel as="section" aria-label={tCourse(locale, "course.planner.heading")} className="border border-studio-border p-4" data-study-rail-planner>
        <div className="min-w-0">
          <h2 className="font-medium text-studio-fg">{tCourse(locale, "course.planner.heading")}</h2>
          <p className="mt-1 text-caption text-studio-muted">{tCourse(locale, `course.planner.${workload}`)}</p>
          <ul className="mt-2 space-y-1 text-body">
            <li>
              {dueHref ? (
                <Link
                  href={dueHref}
                  data-study-rail-due-review
                  className="flex min-h-6 items-baseline justify-between gap-3 text-studio-accent-text hover:underline"
                >
                  <span>{tCourse(locale, "course.planner.dueNow")}</span>
                  <span className="font-medium tabular-nums text-studio-fg">{formatInteger(locale, summary.due)}</span>
                </Link>
              ) : (
                <span className="flex min-h-6 items-baseline justify-between gap-3">
                  <span className="text-studio-muted">{tCourse(locale, "course.planner.dueNow")}</span>
                  <span className="font-medium tabular-nums text-studio-fg">{formatInteger(locale, summary.due)}</span>
                </span>
              )}
            </li>
            {FORECAST_WINDOWS.map((window) => (
              <li key={window} className="flex min-h-6 items-baseline justify-between gap-3">
                <span className="text-studio-muted">{tCourse(locale, `course.planner.${window}`)}</span>
                <span className="font-medium tabular-nums text-studio-fg">{formatInteger(locale, summary[window])}</span>
              </li>
            ))}
          </ul>
        </div>
      </Panel>

      {onExploreCourse && exploreAvailable && !isCustomBase ? (
        <Panel as="section" aria-label={tCourse(locale, "course.explore.course")} className="border border-studio-border p-4" data-study-rail-explore>
          <h2 className="font-medium text-studio-fg">{tCourse(locale, "course.explore.course")}</h2>
          <p className="mt-1 text-caption text-studio-muted">{tCourse(locale, "course.explore.hint")}</p>
          <Button variant="secondary" size="sm" block className="mt-3" onClick={onExploreCourse}>
            <Compass size={14} aria-hidden="true" />
            {tCourse(locale, "course.explore.course")}
          </Button>
        </Panel>
      ) : null}

      {showLeaderboard && userId ? (
        <Panel className="border border-studio-border p-4" data-study-rail-leaderboard>
          <CourseLeaderboard
            courseId={course.id}
            fixedScope="course"
            userId={userId}
            moveData={moveData}
            locale={locale}
          />
        </Panel>
      ) : null}

      {showActions ? (
        <Panel as="section" aria-label={tCourse(locale, "course.actions.heading")} className="border border-studio-border p-4" data-study-rail-actions>
          <h2 className="font-medium text-studio-fg">{tCourse(locale, "course.actions.heading")}</h2>
          {allPaused ? <p className="mt-1 text-caption text-studio-muted">{tCourse(locale, "course.actions.pausedNote")}</p> : null}
          {confirming ? (
            <div
              role="alertdialog"
              aria-label={confirmCopy[confirming].label}
              aria-describedby={confirmationId}
              className="mt-3"
              onKeyDown={(event) => {
                if (event.key === "Escape" && !pending) setConfirming(null);
              }}
            >
              <p id={confirmationId} className="text-caption text-studio-muted">{confirmCopy[confirming].text}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button
                  variant={confirming === "delete" ? "danger" : "primary"}
                  size="sm"
                  disabled={pending}
                  data-course-action-confirm={confirming}
                  onClick={() => void run(confirming)}
                >
                  {ActionIcon && <ActionIcon size={14} aria-hidden="true" />}
                  {confirmCopy[confirming].confirm}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={pending}
                  autoFocus
                  onClick={() => setConfirming(null)}
                >
                  {tCourse(locale, "course.line.cancel")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-3 space-y-2">
              {onPauseLines ? (
                allPaused ? (
                  <Button variant="secondary" size="sm" block disabled={pending} onClick={() => { report(null); setConfirming("resume"); }}>
                    <Play size={14} aria-hidden="true" />
                    {tCourse(locale, "course.actions.resumeAll")}
                  </Button>
                ) : (
                  <Button variant="secondary" size="sm" block disabled={pending} onClick={() => { report(null); setConfirming("pause"); }}>
                    <Pause size={14} aria-hidden="true" />
                    {tCourse(locale, "course.actions.pauseAll")}
                  </Button>
                )
              ) : null}
              {onResetLines ? (
                <Button variant="danger" size="sm" block disabled={pending} onClick={() => { report(null); setConfirming("delete"); }}>
                  <Trash2 size={14} aria-hidden="true" />
                  {tCourse(locale, "course.actions.deleteProgress")}
                </Button>
              ) : null}
            </div>
          )}
          {notice ? (
            <p role="alert" className="mt-2 text-caption text-studio-warning-fg">{notice}</p>
          ) : null}
        </Panel>
      ) : null}
    </aside>
  );
}
