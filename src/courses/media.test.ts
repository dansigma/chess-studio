import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COURSE_COVER_KEY_RE,
  COURSE_COVER_PATH_RE,
  MAX_COURSE_COVER_BYTES,
  courseCoverUrl,
  courseImageUrl,
  courseVideo,
  sniffCourseCover,
} from "./media.ts";

const COURSE_ID = "11111111-1111-4111-8111-111111111111";
const SHA = "a".repeat(64);
const UPLOADED = `/media/course-covers/${COURSE_ID}/${SHA}.png`;

describe("course media", () => {
  it("keeps an https image and drops anything else", () => {
    assert.equal(courseImageUrl("https://cdn.example.com/caro.png"), "https://cdn.example.com/caro.png");
    assert.equal(courseImageUrl("  "), null);
    assert.equal(courseImageUrl("http://cdn.example.com/caro.png"), null);
    assert.equal(courseImageUrl("javascript:alert(1)"), null);
  });

  it("restricts publish-time covers to an allowlisted host", () => {
    assert.equal(courseCoverUrl("https://images.unsplash.com/photo-123"), "https://images.unsplash.com/photo-123");
    assert.equal(courseCoverUrl("https://evil.example/caro.png"), null);
    assert.equal(courseImageUrl("https://evil.example/caro.png"), "https://evil.example/caro.png");
    assert.equal(courseCoverUrl("http://images.unsplash.com/photo-123"), null);
    assert.equal(courseCoverUrl("javascript:alert(1)"), null);
  });

  it("accepts an uploaded-cover relative path at publish time and for rendering", () => {
    assert.equal(courseCoverUrl(UPLOADED), UPLOADED);
    assert.equal(courseImageUrl(UPLOADED), UPLOADED);
    assert.equal(courseCoverUrl(`/media/course-covers/${COURSE_ID}/${SHA}.jpg`), `/media/course-covers/${COURSE_ID}/${SHA}.jpg`);
    assert.equal(courseCoverUrl(`/media/course-covers/${COURSE_ID}/${SHA}.webp`), `/media/course-covers/${COURSE_ID}/${SHA}.webp`);
    // Lookalikes are not covers: wrong host segment, short hash, svg, traversal.
    assert.equal(courseCoverUrl(`/media/course-covers/${COURSE_ID}/${SHA}.svg`), null);
    assert.equal(courseCoverUrl(`/media/course-covers/${COURSE_ID}/${"a".repeat(63)}.png`), null);
    assert.equal(courseCoverUrl(`/media/other/${COURSE_ID}/${SHA}.png`), null);
    assert.equal(courseCoverUrl(`/media/course-covers/../${SHA}.png`), null);
    assert.equal(courseImageUrl(`/media/course-covers/${COURSE_ID}/${SHA}.svg`), null);
    assert.equal(courseImageUrl("//evil.example/x.png"), null);
  });

  it("pins the uploaded-cover key/path patterns", () => {
    assert.ok(COURSE_COVER_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}.webp`));
    assert.ok(!COURSE_COVER_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}.gif`));
    assert.ok(!COURSE_COVER_KEY_RE.test(`course-covers/not-a-uuid/${SHA}.png`));
    assert.ok(!COURSE_COVER_KEY_RE.test(`engine/${COURSE_ID}/${SHA}.png`));
    assert.ok(COURSE_COVER_PATH_RE.test(UPLOADED));
    assert.ok(!COURSE_COVER_PATH_RE.test(`course-covers/${COURSE_ID}/${SHA}.png`));
  });

  it("sniffs JPEG, PNG and WebP from magic bytes", () => {
    assert.deepEqual(sniffCourseCover(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00])), {
      contentType: "image/jpeg",
      extension: "jpg",
    });
    assert.deepEqual(
      sniffCourseCover(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])),
      { contentType: "image/png", extension: "png" },
    );
    assert.deepEqual(
      sniffCourseCover(
        new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]),
      ),
      { contentType: "image/webp", extension: "webp" },
    );
  });

  it("rejects SVG, GIF and HTML bytes whatever the file is called", () => {
    const enc = new TextEncoder();
    assert.equal(sniffCourseCover(enc.encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
    assert.equal(sniffCourseCover(enc.encode("GIF89a....")), null);
    assert.equal(sniffCourseCover(enc.encode("<!doctype html><script>alert(1)</script>")), null);
    assert.equal(sniffCourseCover(new Uint8Array([])), null);
    assert.equal(sniffCourseCover(new Uint8Array([0xff, 0xd8])), null);
  });

  it("caps uploads at 5 MB", () => {
    assert.equal(MAX_COURSE_COVER_BYTES, 5 * 1024 * 1024);
  });

  it("turns a YouTube or Vimeo link into an embed and accepts a video file", () => {
    assert.equal(
      courseVideo("https://www.youtube.com/watch?v=dQw4w9WgXcQ")?.src,
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    );
    assert.equal(
      courseVideo("https://youtu.be/dQw4w9WgXcQ")?.src,
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
    );
    assert.equal(courseVideo("https://vimeo.com/123456789")?.src, "https://player.vimeo.com/video/123456789");
    assert.equal(courseVideo("https://cdn.example.com/intro.mp4")?.kind, "file");
    assert.equal(courseVideo("https://example.com/not-a-video"), null);
  });
});
