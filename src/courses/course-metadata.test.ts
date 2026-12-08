import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import type { Course } from "./types.ts";

// SIG-1710: branch policy for the course/lesson generateMetadata functions
// (extracted to course-metadata.ts so it is testable without the client
// component trees). Published branches emit canonical + full OG/Twitter
// with the course cover as og:image (or no `images` key, inheriting the
// default OG image); not-found branches are noindex with neither
// canonical nor og:url.

const state: { course: Course | null } = { course: null };

mock.module("@/src/courses/load-course.ts", {
  namedExports: {
    loadCourse: async () => ({ course: state.course, notice: null }),
  },
});

const { coursePageMetadata, lessonPageMetadata } = await import("./course-metadata.ts");

function makeCourse(overrides: Partial<Course> = {}): Course {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "curso-x",
    title: "Curso X",
    summary: "Resumo curto do curso.",
    theme: "openings",
    color: "white",
    chapters: [{ id: "cap-1", title: "Capítulo 1", variations: [{ id: "var-1", title: "Linha A", pgn: "1. e4 e5" }] }],
    status: "published",
    accessTier: "free",
    priceCents: null,
    level: "beginner",
    eloMin: null,
    eloMax: null,
    language: "pt-br",
    durationMinutes: null,
    ...overrides,
  };
}

describe("coursePageMetadata (SIG-1710)", () => {
  it("published course with cover: canonical + OG with cover, siteName/locale/type kept", async () => {
    state.course = makeCourse({ coverUrl: "https://cdn.example.com/covers/x.png" });
    const metadata = await coursePageMetadata("curso-x");

    assert.equal(metadata.title, "Curso X");
    assert.equal(metadata.alternates?.canonical, "https://xadrez.digital/courses/curso-x");
    const og = metadata.openGraph as
      | { title?: string; description?: string; url?: string; siteName?: string; locale?: string; type?: string; images?: string[] }
      | undefined;
    assert.ok(og);
    assert.equal(og.url, "https://xadrez.digital/courses/curso-x");
    assert.equal(og.title, "Curso X");
    assert.equal(og.siteName, "Xadrez Digital");
    assert.equal(og.locale, "pt_BR");
    assert.equal(og.type, "website");
    assert.deepEqual(og.images, ["https://cdn.example.com/covers/x.png"]);
    const twitter = metadata.twitter as { card?: string; images?: string[] } | undefined;
    assert.ok(twitter);
    assert.equal(twitter.card, "summary_large_image");
    assert.deepEqual(twitter.images, ["https://cdn.example.com/covers/x.png"]);
  });

  it("published course without cover: canonical present, images key omitted (default OG image)", async () => {
    state.course = makeCourse();
    const metadata = await coursePageMetadata("curso-x");

    assert.equal(metadata.alternates?.canonical, "https://xadrez.digital/courses/curso-x");
    const og = metadata.openGraph as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(og, "images"), false);
    const twitter = metadata.twitter as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(twitter, "images"), false);
  });

  it("not-found branch: noindex, no canonical, no og:url", async () => {
    state.course = null;
    const metadata = await coursePageMetadata("missing");

    assert.deepEqual(metadata.robots, { index: false, follow: false });
    assert.equal(metadata.alternates, undefined);
    assert.equal(metadata.openGraph, undefined);
    assert.equal(metadata.twitter, undefined);
  });
});

describe("lessonPageMetadata (SIG-1710)", () => {
  it("found line with cover: canonical + OG with the course cover next to siteName/locale/type", async () => {
    const cover = "/media/course-covers/11111111-1111-4111-8111-111111111111/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.png";
    state.course = makeCourse({ coverUrl: cover });
    const metadata = await lessonPageMetadata("curso-x", "var-1");

    assert.equal(metadata.title, "Linha A · Curso X");
    assert.equal(metadata.alternates?.canonical, "https://xadrez.digital/courses/curso-x/var-1");
    const og = metadata.openGraph as
      | { title?: string; description?: string; url?: string; siteName?: string; locale?: string; type?: string; images?: string[] }
      | undefined;
    assert.ok(og);
    assert.equal(og.url, "https://xadrez.digital/courses/curso-x/var-1");
    assert.equal(og.siteName, "Xadrez Digital");
    assert.equal(og.locale, "pt_BR");
    assert.equal(og.type, "website");
    assert.equal(og.description, "Resumo curto do curso.");
    assert.deepEqual(og.images, [cover]);
    const twitter = metadata.twitter as { card?: string; images?: string[] } | undefined;
    assert.ok(twitter);
    assert.equal(twitter.card, "summary_large_image");
  });

  it("found line without cover: canonical present, images key omitted (default OG image)", async () => {
    state.course = makeCourse();
    const metadata = await lessonPageMetadata("curso-x", "var-1");

    assert.equal(metadata.alternates?.canonical, "https://xadrez.digital/courses/curso-x/var-1");
    const og = metadata.openGraph as Record<string, unknown>;
    assert.equal(Object.prototype.hasOwnProperty.call(og, "images"), false);
  });

  it("missing course branch: noindex, no canonical, no og:url", async () => {
    state.course = null;
    const metadata = await lessonPageMetadata("missing", "var-1");

    assert.deepEqual(metadata.robots, { index: false, follow: false });
    assert.equal(metadata.alternates, undefined);
    assert.equal(metadata.openGraph, undefined);
  });

  it("missing line branch: noindex, no canonical, no og:url", async () => {
    state.course = makeCourse();
    const metadata = await lessonPageMetadata("curso-x", "no-such-line");

    assert.deepEqual(metadata.robots, { index: false, follow: false });
    assert.equal(metadata.alternates, undefined);
    assert.equal(metadata.openGraph, undefined);
  });
});
