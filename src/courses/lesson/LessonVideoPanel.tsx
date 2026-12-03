"use client";

import { ChevronDown, VideoOff, Video } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { courseVideo } from "../media";
import { VideoEmbed } from "../ui/VideoEmbed";
import { formatInteger } from "@/src/i18n/format";
import { useStoredFlag } from "./stored-flag";

export const VIDEO_COLLAPSED_KEY = "chess-studio-lesson-video-collapsed";
/** SIG-1642: students who only want to drill can switch every lesson video off. */
export const VIDEOS_OFF_KEY = "chess-studio-lesson-videos-off";

/** SIG-1387: phones start with the video collapsed. */
function videoCollapsedByDefault(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  try {
    return window.matchMedia("(max-width: 639px)").matches;
  } catch {
    return false;
  }
}

export type LessonVideo = {
  /** Progress key (`chapterVideoId` / `lineVideoId`). */
  id: string;
  url: string | undefined;
  title: string;
  heading: "course.lesson.video.heading" | "course.lesson.video.lineHeading";
};

/**
 * The chapter and line videos of a lesson: collapsible (remembered), switchable
 * off for good, and reporting each one's watched percent through `onWatched`.
 */
export function LessonVideoPanel({
  locale,
  videos,
  watched,
  onWatched,
}: {
  locale: SiteLocale;
  videos: LessonVideo[];
  /** Saved percent per video id, shown next to the heading. */
  watched?: Readonly<Record<string, { percent: number } | undefined>>;
  onWatched?: (id: string, percent: number) => void;
}) {
  const [collapsed, setCollapsed] = useStoredFlag(VIDEO_COLLAPSED_KEY, videoCollapsedByDefault);
  const [off, setOff] = useStoredFlag(VIDEOS_OFF_KEY, false);
  const playable = videos.filter((video) => courseVideo(video.url) !== null);
  if (playable.length === 0) {
    return null;
  }
  if (off) {
    return (
      <div className="flex items-center justify-between gap-2 border-b border-studio-border px-4 py-2 text-caption text-studio-muted">
        <span className="inline-flex items-center gap-1.5">
          <VideoOff size={14} aria-hidden />
          {tCourse(locale, "course.lesson.video.off")}
        </span>
        <button type="button" onClick={() => setOff(false)} className="font-medium hover:text-studio-fg">
          {tCourse(locale, "course.lesson.video.show")}
        </button>
      </div>
    );
  }
  return (
    <div className="border-b border-studio-border px-4 py-2">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          className="flex flex-1 items-center justify-between text-caption font-medium text-studio-muted hover:text-studio-fg"
        >
          {tCourse(locale, playable[0]!.heading)}
          <ChevronDown size={14} aria-hidden className={collapsed ? "-rotate-90" : ""} />
        </button>
        <button
          type="button"
          onClick={() => setOff(true)}
          className="inline-flex shrink-0 items-center gap-1 text-caption text-studio-muted hover:text-studio-fg"
        >
          <Video size={14} aria-hidden />
          {tCourse(locale, "course.lesson.video.hide")}
        </button>
      </div>
      {collapsed ? null : playable.map((video, index) => {
        const percent = watched?.[video.id]?.percent;
        return (
          <div key={video.id}>
            {index > 0 ? (
              <p className="mt-3 text-caption font-medium text-studio-muted">{tCourse(locale, video.heading)}</p>
            ) : null}
            <VideoEmbed
              url={video.url}
              title={video.title}
              className={index > 0 ? "mt-1" : "mt-2"}
              onWatched={onWatched ? (value) => onWatched(video.id, value) : undefined}
            />
            {percent ? (
              <p className="mt-1 text-caption tabular-nums text-studio-muted">
                {tCourse(locale, "course.chapter.videoWatched", { percent: formatInteger(locale, percent) })}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
