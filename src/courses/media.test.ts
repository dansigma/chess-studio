import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  COURSE_COVER_KEY_RE,
  COURSE_COVER_MEDIA_KEY_RE,
  COURSE_COVER_OG_HEIGHT,
  COURSE_COVER_OG_KEY_RE,
  COURSE_COVER_OG_WIDTH,
  COURSE_COVER_PATH_RE,
  COURSE_COVER_VARIANT_KEY_RE,
  MAX_COURSE_COVER_BYTES,
  courseCoverOgImage,
  courseCoverSrcSet,
  courseCoverUrl,
  courseCoverVariantPath,
  courseImageUrl,
  courseVideo,
  isAvifBytes,
  planCoverVariants,
  sniffCourseCover,
  uploadedCourseCoverParts,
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

  // SIG-1730: variants derive from the uploaded cover's content hash.
  it("derives variant paths, srcsets and the og image from an uploaded cover", () => {
    assert.deepEqual(uploadedCourseCoverParts(UPLOADED), {
      courseId: COURSE_ID,
      sha256: SHA,
      extension: "png",
      path: UPLOADED,
    });
    assert.equal(
      courseCoverVariantPath(UPLOADED, "w480.webp"),
      `/media/course-covers/${COURSE_ID}/${SHA}-w480.webp`,
    );
    assert.equal(
      courseCoverSrcSet(UPLOADED, "webp"),
      `/media/course-covers/${COURSE_ID}/${SHA}-w480.webp 480w, ` +
        `/media/course-covers/${COURSE_ID}/${SHA}-w960.webp 960w`,
    );
    assert.equal(
      courseCoverSrcSet(UPLOADED, "avif"),
      `/media/course-covers/${COURSE_ID}/${SHA}-w480.avif 480w, ` +
        `/media/course-covers/${COURSE_ID}/${SHA}-w960.avif 960w`,
    );
    assert.deepEqual(courseCoverOgImage(UPLOADED), {
      url: `/media/course-covers/${COURSE_ID}/${SHA}-og.jpg`,
      width: COURSE_COVER_OG_WIDTH,
      height: COURSE_COVER_OG_HEIGHT,
      type: "image/jpeg",
    });
    assert.equal(COURSE_COVER_OG_WIDTH, 1200);
    assert.equal(COURSE_COVER_OG_HEIGHT, 630);
  });

  it("gives external covers no variants (original URL fallback)", () => {
    const external = "https://images.unsplash.com/photo-1";
    assert.equal(uploadedCourseCoverParts(external), null);
    assert.equal(courseCoverVariantPath(external, "w480.webp"), null);
    assert.equal(courseCoverSrcSet(external, "webp"), null);
    assert.equal(courseCoverSrcSet(external, "avif"), null);
    assert.equal(courseCoverOgImage(external), null);
    assert.equal(courseCoverSrcSet(null, "webp"), null);
    assert.equal(courseCoverOgImage(undefined), null);
  });

  it("pins the variant/og/media key patterns without loosening the original", () => {
    assert.ok(COURSE_COVER_VARIANT_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-w480.webp`));
    assert.ok(COURSE_COVER_VARIANT_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-w960.avif`));
    assert.ok(!COURSE_COVER_VARIANT_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-w320.webp`));
    assert.ok(!COURSE_COVER_VARIANT_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-w480.jpg`));
    assert.ok(COURSE_COVER_OG_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-og.jpg`));
    assert.ok(!COURSE_COVER_OG_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-og.png`));
    assert.ok(COURSE_COVER_MEDIA_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}.jpg`));
    assert.ok(COURSE_COVER_MEDIA_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-w960.avif`));
    assert.ok(COURSE_COVER_MEDIA_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-og.jpg`));
    // The stored-cover patterns stay original-only: cover_url never points at a variant.
    assert.ok(!COURSE_COVER_KEY_RE.test(`course-covers/${COURSE_ID}/${SHA}-w480.webp`));
    assert.ok(!COURSE_COVER_PATH_RE.test(`/media/course-covers/${COURSE_ID}/${SHA}-og.jpg`));
  });

  it("plans variant widths below the source and the centered 1200x630 og crop", () => {
    assert.deepEqual(planCoverVariants(1024, 1024), {
      widths: [480, 960],
      ogSource: { sx: 0, sy: 243, sw: 1024, sh: 537 },
    });
    assert.deepEqual(planCoverVariants(1600, 900).widths, [480, 960]);
    assert.deepEqual(planCoverVariants(1600, 900).ogSource, { sx: 0, sy: 30, sw: 1600, sh: 840 });
    // Never upscale: a small source gets no responsive variants.
    assert.deepEqual(planCoverVariants(400, 400).widths, []);
    assert.deepEqual(planCoverVariants(700, 700).widths, [480]);
    // A wide source crops height-limited for the og ratio.
    const wide = planCoverVariants(2000, 800).ogSource;
    assert.equal(wide.sh, 800);
    assert.equal(wide.sw, 1523);
    assert.equal(wide.sx, 238);
    assert.equal(wide.sy, 0);
    // A tall source crops width-limited, centered vertically.
    const tall = planCoverVariants(800, 2000).ogSource;
    assert.deepEqual(tall, { sx: 0, sy: 790, sw: 800, sh: 420 });
  });

  it("sniffs AVIF brands and rejects lookalikes", () => {
    const enc = new TextEncoder();
    const avif = new Uint8Array(16);
    avif.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70], 0);
    avif.set(enc.encode("avif"), 8);
    assert.equal(isAvifBytes(avif), true);
    avif.set(enc.encode("avis"), 8);
    assert.equal(isAvifBytes(avif), true);
    avif.set(enc.encode("mp41"), 8);
    assert.equal(isAvifBytes(avif), false);
    assert.equal(isAvifBytes(enc.encode("nope")), false);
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
