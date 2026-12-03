"use client";

import { useRef, useSyncExternalStore } from "react";
import { courseVideo } from "@/src/courses/media";
import { trackedEmbedSrc } from "@/src/courses/video-messages";
import { useVideoWatch } from "./use-video-watch";

function noopSubscribe(): () => void {
  return () => {};
}

/**
 * Course video (YouTube, Vimeo or file) from a raw URL. Renders nothing when the URL is rejected.
 * SIG-1642: with `onWatched` the embed reports its watched percent (see `useVideoWatch`).
 */
export function VideoEmbed({
  url,
  title,
  onWatched,
  className = "mt-5",
}: {
  url: string | null | undefined;
  title: string;
  onWatched?: (percent: number) => void;
  className?: string;
}) {
  const video = courseVideo(url);
  const iframe = useRef<HTMLIFrameElement>(null);
  const file = useRef<HTMLVideoElement>(null);
  const kind = video?.kind ?? "file";
  // The YouTube player API needs the page origin, known only after mount.
  const origin = useSyncExternalStore(noopSubscribe, () => window.location.origin, () => null);
  const tracking = Boolean(video && onWatched);
  useVideoWatch(
    kind === "file" ? { kind: "file", frame: file } : { kind, frame: iframe },
    tracking && (kind === "file" || origin !== null),
    onWatched,
    video?.src ?? "",
  );
  if (!video) {
    return null;
  }
  return (
    <div className={`${className} overflow-hidden rounded-xl border border-studio-border bg-studio-chrome`}>
      {video.kind === "file" ? (
        <video ref={file} src={video.src} controls className="aspect-video w-full bg-black" />
      ) : tracking && origin === null ? (
        <div className="aspect-video w-full" />
      ) : (
        <iframe
          ref={iframe}
          src={tracking && origin ? trackedEmbedSrc(video, origin) : video.src}
          title={title}
          className="aspect-video w-full"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          sandbox="allow-scripts allow-same-origin allow-presentation"
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
    </div>
  );
}
