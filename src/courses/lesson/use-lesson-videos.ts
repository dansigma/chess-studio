"use client";

import { useMemo } from "react";
import { saveVideoWatched } from "../store";
import type { CourseChapter, CourseVariation } from "../types";
import { useVideoWatched } from "../ui/use-video-watch";
import { chapterVideoId, lineVideoId } from "../video-progress";
import type { LessonVideo } from "./LessonVideoPanel";

/**
 * The videos of one lesson (the line's own first, then the chapter's) with the
 * saved watched percent. Watched percent is saved only for signed-in students.
 */
export function useLessonVideos(
  courseId: string,
  chapter: Pick<CourseChapter, "id" | "title" | "videoUrl"> | undefined,
  line: Pick<CourseVariation, "id" | "title" | "videoUrl"> | undefined,
  signedIn: boolean,
) {
  const watched = useVideoWatched(courseId);
  const videos = useMemo<LessonVideo[]>(() => !chapter || !line ? [] : [
    { id: lineVideoId(line.id), url: line.videoUrl, title: line.title, heading: "course.lesson.video.lineHeading" },
    { id: chapterVideoId(chapter.id), url: chapter.videoUrl, title: chapter.title, heading: "course.lesson.video.heading" },
  ], [chapter, line]);
  const onWatched = useMemo(
    () => signedIn ? (id: string, percent: number) => void saveVideoWatched({ id: courseId }, id, percent) : undefined,
    [courseId, signedIn],
  );
  return { videos, watched, onWatched };
}
