// SIG-1642: the postMessage protocols of the YouTube and Vimeo embeds, spoken
// directly (no third-party script is loaded). Pure so they can be tested.

import type { CourseVideo } from "./media";

export type VideoSignal =
  | { type: "time"; time: number; duration: number; playing: boolean }
  | { type: "playing"; playing: boolean }
  | { type: "ended" };

export const YOUTUBE_ORIGIN = "https://www.youtube-nocookie.com";
export const VIMEO_ORIGIN = "https://player.vimeo.com";

export function embedOrigin(kind: "youtube" | "vimeo"): string {
  return kind === "youtube" ? YOUTUBE_ORIGIN : VIMEO_ORIGIN;
}

/** Embed URL of a provider video with its player API enabled. */
export function trackedEmbedSrc(video: CourseVideo, pageOrigin: string): string {
  if (video.kind === "youtube") {
    const query = new URLSearchParams({ enablejsapi: "1", origin: pageOrigin });
    return `${video.src}?${query}`;
  }
  return video.src;
}

function parse(data: unknown): Record<string, unknown> | null {
  if (typeof data === "string") {
    try {
      const value: unknown = JSON.parse(data);
      return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
    } catch {
      return null;
    }
  }
  return data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : null;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** YouTube: `infoDelivery`/`initialDelivery` carry currentTime, duration and playerState (1 = playing, 0 = ended). */
function parseYoutube(message: Record<string, unknown>): VideoSignal | null {
  const { event, info } = message;
  if (event === "onStateChange") {
    return info === 0 ? { type: "ended" } : typeof info === "number" ? { type: "playing", playing: info === 1 } : null;
  }
  if ((event !== "infoDelivery" && event !== "initialDelivery") || !info || typeof info !== "object") {
    return null;
  }
  const { currentTime, duration, playerState } = info as Record<string, unknown>;
  if (playerState === 0) {
    return { type: "ended" };
  }
  const time = num(currentTime);
  const total = num(duration);
  if (time === null || total === null || total <= 0) {
    return typeof playerState === "number" ? { type: "playing", playing: playerState === 1 } : null;
  }
  return { type: "time", time, duration: total, playing: playerState === 1 };
}

/** Vimeo (player.js protocol): `timeupdate`/`playProgress` carry seconds and duration; `play`/`pause`/`ended` are bare. */
function parseVimeo(message: Record<string, unknown>): VideoSignal | null {
  const { event, data } = message;
  if (event === "ended" || event === "finish") return { type: "ended" };
  if (event === "play") return { type: "playing", playing: true };
  if (event === "pause") return { type: "playing", playing: false };
  if ((event === "timeupdate" || event === "playProgress") && data && typeof data === "object") {
    const { seconds, duration } = data as Record<string, unknown>;
    const time = num(seconds);
    const total = num(duration);
    if (time !== null && total !== null && total > 0) {
      return { type: "time", time, duration: total, playing: true };
    }
  }
  return null;
}

/** Decodes one `message` event from the embed; null for anything else (wrong origin included). */
export function parseVideoMessage(kind: "youtube" | "vimeo", origin: string, data: unknown): VideoSignal | null {
  if (origin !== embedOrigin(kind)) {
    return null;
  }
  const message = parse(data);
  if (!message) {
    return null;
  }
  return kind === "youtube" ? parseYoutube(message) : parseVimeo(message);
}

/** Messages to post to the embed so it starts reporting. */
export function subscribeMessages(kind: "youtube" | "vimeo"): string[] {
  if (kind === "youtube") {
    return [
      JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
      JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"], id: 1, channel: "widget" }),
    ];
  }
  return ["play", "pause", "ended", "timeupdate"].map((value) => JSON.stringify({ method: "addEventListener", value }));
}
