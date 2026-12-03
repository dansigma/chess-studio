"use client";

import { useEffect, useRef, useSyncExternalStore, type RefObject } from "react";
import { COURSE_PROGRESS_EVENT } from "../move-store";
import { loadCourseMoves } from "../store";
import { embedOrigin, parseVideoMessage, subscribeMessages } from "../video-messages";
import { WatchedBuckets, type VideoWatched } from "../video-progress";

/** Percent steps reported to the caller (progress is saved a few times per video, not per tick). */
const REPORT_STEP = 5;

type Source = { kind: "youtube" | "vimeo"; frame: RefObject<HTMLIFrameElement | null> }
  | { kind: "file"; frame: RefObject<HTMLVideoElement | null> };

/**
 * Tracks how much of an embedded video plays and reports the watched percent.
 * YouTube and Vimeo are read through their postMessage protocols; a file video
 * uses the native media events. `onPercent` also fires on unmount (flush).
 */
export function useVideoWatch(source: Source, enabled: boolean, onPercent: ((percent: number) => void) | undefined, videoKey: string) {
  const callback = useRef(onPercent);
  useEffect(() => {
    callback.current = onPercent;
  });
  const { kind, frame } = source;
  useEffect(() => {
    const element = frame.current;
    if (!enabled || !element || !callback.current) {
      return;
    }
    const buckets = new WatchedBuckets();
    let reported = 0;
    let latest = 0;
    function update(force = false) {
      latest = buckets.percent;
      if (latest > reported && (force || latest - reported >= REPORT_STEP || latest === 100)) {
        reported = latest;
        callback.current?.(latest);
      }
    }
    if (kind === "file") {
      const video = element as HTMLVideoElement;
      const onTime = () => {
        buckets.mark(video.currentTime, video.duration);
        update();
      };
      const onEnded = () => {
        buckets.markEnd();
        update(true);
      };
      const onPause = () => update(true);
      video.addEventListener("timeupdate", onTime);
      video.addEventListener("ended", onEnded);
      video.addEventListener("pause", onPause);
      return () => {
        video.removeEventListener("timeupdate", onTime);
        video.removeEventListener("ended", onEnded);
        video.removeEventListener("pause", onPause);
        update(true);
      };
    }
    const iframe = element as HTMLIFrameElement;
    function subscribe() {
      const target = iframe.contentWindow;
      if (!target) return;
      for (const message of subscribeMessages(kind as "youtube" | "vimeo")) {
        try {
          target.postMessage(message, embedOrigin(kind as "youtube" | "vimeo"));
        } catch {
          // The embed is not reachable yet; the next load/ready event retries.
        }
      }
    }
    function onMessage(event: MessageEvent) {
      if (event.source !== iframe.contentWindow) return;
      const signal = parseVideoMessage(kind as "youtube" | "vimeo", event.origin, event.data);
      if (!signal) {
        if (kind === "vimeo" && typeof event.data === "string" && event.data.includes('"ready"')) subscribe();
        return;
      }
      if (signal.type === "time" && signal.playing) {
        buckets.mark(signal.time, signal.duration);
        update();
      } else if (signal.type === "ended") {
        buckets.markEnd();
        update(true);
      } else if (signal.type === "playing" && !signal.playing) {
        update(true);
      }
    }
    window.addEventListener("message", onMessage);
    iframe.addEventListener("load", subscribe);
    subscribe();
    // YouTube only starts reporting once it has been told someone is listening; retry until it does.
    const retry = window.setInterval(subscribe, 2000);
    const stop = window.setTimeout(() => window.clearInterval(retry), 10000);
    return () => {
      window.removeEventListener("message", onMessage);
      iframe.removeEventListener("load", subscribe);
      window.clearInterval(retry);
      window.clearTimeout(stop);
      update(true);
    };
  }, [kind, frame, enabled, videoKey]);
}

function subscribeProgress(notify: () => void): () => void {
  window.addEventListener(COURSE_PROGRESS_EVENT, notify);
  return () => window.removeEventListener(COURSE_PROGRESS_EVENT, notify);
}

/** The signed-in student's watched % per video of this course (undefined until anything is saved). */
export function useVideoWatched(courseId: string): VideoWatched | undefined {
  return useSyncExternalStore(
    subscribeProgress,
    () => loadCourseMoves()[courseId]?.videoWatched,
    () => undefined,
  );
}
