import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { outlineChapters, parseChapters } from "./catalog.ts";
import { normalizeChapters } from "./draft.ts";
import { mergeCourseMoves } from "./move-progress.ts";
import { parseVideoMessage, subscribeMessages, trackedEmbedSrc } from "./video-messages.ts";
import {
  WatchedBuckets,
  decodeVideoWatched,
  mergeVideoWatched,
  watchedPatch,
} from "./video-progress.ts";
import { courseVideo } from "./media.ts";

const pgn = "1. e4 e5";

describe("line video (SIG-1642)", () => {
  it("normalizes, flags and round-trips a line video", () => {
    const result = normalizeChapters([
      { id: "c", title: "A", variations: [
        { id: "v1", title: "L", pgn, videoUrl: " https://youtu.be/dQw4w9WgXcQ " },
        { id: "v2", title: "M", pgn, videoUrl: "" },
      ] },
    ]);
    assert.ok("chapters" in result);
    const [a, b] = result.chapters[0]!.variations;
    assert.equal(a?.videoUrl, "https://youtu.be/dQw4w9WgXcQ");
    assert.equal(a?.hasVideo, true);
    assert.ok(b && !("videoUrl" in b) && !("hasVideo" in b));
    assert.deepEqual(parseChapters(JSON.parse(JSON.stringify(result.chapters))), result.chapters);
  });

  it("rejects an invalid line video with the chapter and line ids", () => {
    const bad = normalizeChapters([
      { id: "c", title: "A", variations: [{ id: "v1", title: "L", pgn, videoUrl: "https://example.com/x" }] },
    ]);
    assert.ok("error" in bad);
    assert.equal(bad.error.key, "course.admin.error.lineVideoLink");
    assert.deepEqual(bad.error.vars, { chapterId: "c", lineId: "v1" });
  });

  it("the outline reads hasVideo and never a link", () => {
    const [chapter] = outlineChapters([
      { id: "c", title: "A", variations: [
        { id: "v1", title: "L", hasVideo: true, videoUrl: "https://youtu.be/dQw4w9WgXcQ" },
        { id: "v2", title: "M" },
      ] },
    ]);
    const [a, b] = chapter!.variations;
    assert.equal(a?.hasVideo, true);
    assert.equal(a?.videoUrl, undefined);
    assert.ok(b && !("hasVideo" in b));
  });
});

describe("watched percent (SIG-1642)", () => {
  const t1 = "2026-12-03T10:00:00.000Z";
  const t2 = "2026-12-03T11:00:00.000Z";

  it("keeps the highest percent per video when merging", () => {
    const merged = mergeVideoWatched(
      { a: { percent: 40, updatedAt: t2 }, b: { percent: 10, updatedAt: t1 } },
      { a: { percent: 60, updatedAt: t1 }, c: { percent: 5, updatedAt: t1 } },
    );
    assert.deepEqual(merged, {
      a: { percent: 60, updatedAt: t1 },
      b: { percent: 10, updatedAt: t1 },
      c: { percent: 5, updatedAt: t1 },
    });
    assert.deepEqual(mergeVideoWatched({ a: { percent: 50, updatedAt: t1 } }, { a: { percent: 50, updatedAt: t2 } }).a?.updatedAt, t2);
  });

  it("merges through the course move data without touching other fields", () => {
    const remote = { lines: { l: ["k"] }, moves: {}, videoWatched: { a: { percent: 80, updatedAt: t1 } } };
    const local = { lines: {}, moves: {}, videoWatched: { a: { percent: 20, updatedAt: t2 }, b: { percent: 30, updatedAt: t2 } } };
    const merged = mergeCourseMoves(remote, local);
    assert.deepEqual(merged.lines, { l: ["k"] });
    assert.equal(merged.videoWatched?.a?.percent, 80);
    assert.equal(merged.videoWatched?.b?.percent, 30);
    assert.ok(!("videoWatched" in mergeCourseMoves({ lines: {}, moves: {} }, { lines: {}, moves: {} })));
  });

  it("decodes only valid stored entries", () => {
    assert.deepEqual(decodeVideoWatched({ a: { percent: 140, updatedAt: t1 }, b: { percent: "x" }, c: null }), {
      a: { percent: 100, updatedAt: t1 },
    });
    assert.equal(decodeVideoWatched([]), undefined);
    assert.equal(decodeVideoWatched({ a: { percent: 1, updatedAt: "nope" } }), undefined);
  });

  it("only produces a patch when the percent grows", () => {
    const now = new Date(t1);
    assert.equal(watchedPatch({ a: { percent: 50, updatedAt: t1 } }, "a", 50, now), null);
    assert.deepEqual(watchedPatch(undefined, "a", 33.4, now), { a: { percent: 33, updatedAt: t1 } });
  });

  it("counts covered buckets, not skipped time", () => {
    const watched = new WatchedBuckets();
    for (let second = 0; second < 25; second++) watched.mark(second, 100);
    watched.mark(90, 100); // skipped ahead: one bucket only
    assert.equal(watched.percent, 26);
    watched.markEnd();
    watched.mark(Number.NaN, 100);
    watched.mark(5, 0);
    assert.equal(watched.percent, 27);
  });
});

describe("video postMessage protocol (SIG-1642)", () => {
  const yt = "https://www.youtube-nocookie.com";
  const vimeo = "https://player.vimeo.com";

  it("reads YouTube infoDelivery, state changes and ended", () => {
    const delivery = JSON.stringify({ event: "infoDelivery", info: { currentTime: 12.5, duration: 100, playerState: 1 } });
    assert.deepEqual(parseVideoMessage("youtube", yt, delivery), { type: "time", time: 12.5, duration: 100, playing: true });
    assert.deepEqual(parseVideoMessage("youtube", yt, JSON.stringify({ event: "onStateChange", info: 2 })), { type: "playing", playing: false });
    assert.deepEqual(parseVideoMessage("youtube", yt, JSON.stringify({ event: "onStateChange", info: 0 })), { type: "ended" });
    assert.deepEqual(parseVideoMessage("youtube", yt, JSON.stringify({ event: "infoDelivery", info: { playerState: 0 } })), { type: "ended" });
  });

  it("reads Vimeo timeupdate, play, pause and ended (string or object)", () => {
    const update = { event: "timeupdate", data: { seconds: 3, percent: 0.1, duration: 30 } };
    assert.deepEqual(parseVideoMessage("vimeo", vimeo, JSON.stringify(update)), { type: "time", time: 3, duration: 30, playing: true });
    assert.deepEqual(parseVideoMessage("vimeo", vimeo, update), { type: "time", time: 3, duration: 30, playing: true });
    assert.deepEqual(parseVideoMessage("vimeo", vimeo, { event: "pause" }), { type: "playing", playing: false });
    assert.deepEqual(parseVideoMessage("vimeo", vimeo, { event: "ended" }), { type: "ended" });
  });

  it("ignores other origins, garbage and unknown events", () => {
    const delivery = JSON.stringify({ event: "infoDelivery", info: { currentTime: 1, duration: 10, playerState: 1 } });
    assert.equal(parseVideoMessage("youtube", "https://evil.example", delivery), null);
    assert.equal(parseVideoMessage("youtube", vimeo, delivery), null);
    assert.equal(parseVideoMessage("youtube", yt, "not json"), null);
    assert.equal(parseVideoMessage("youtube", yt, JSON.stringify([1])), null);
    assert.equal(parseVideoMessage("vimeo", vimeo, { event: "loaded" }), null);
    assert.equal(parseVideoMessage("vimeo", vimeo, { event: "timeupdate", data: { seconds: 1, duration: 0 } }), null);
  });

  it("enables the YouTube player API and subscribes both providers", () => {
    const video = courseVideo("https://youtu.be/dQw4w9WgXcQ");
    assert.ok(video);
    const src = new URL(trackedEmbedSrc(video, "https://xadrez.digital"));
    assert.equal(src.searchParams.get("enablejsapi"), "1");
    assert.equal(src.searchParams.get("origin"), "https://xadrez.digital");
    const vimeoVideo = courseVideo("https://vimeo.com/123456");
    assert.ok(vimeoVideo);
    assert.equal(trackedEmbedSrc(vimeoVideo, "https://x"), vimeoVideo.src);
    assert.equal(subscribeMessages("youtube").length, 2);
    assert.ok(subscribeMessages("vimeo").some((message) => message.includes("timeupdate")));
  });
});
