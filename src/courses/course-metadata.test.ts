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

  // SIG-1730: an uploaded cover becomes the 1200×630 og variant (with
  // dimensions/type), not the square original.
  it("published course with uploaded cover: og:image is the 1200x630 variant", async () => {
    const sha = "b".repeat(64);
    state.course = makeCourse({
      coverUrl: `/media/course-covers/11111111-1111-4111-8111-111111111111/${sha}.jpg`,
    });
    const metadata = await coursePageMetadata("curso-x");
    const og = metadata.openGraph as { images?: unknown } | undefined;
    assert.deepEqual(og?.images, [
      {
        url: `/media/course-covers/11111111-1111-4111-8111-111111111111/${sha}-og.jpg`,
        width: 1200,
        height: 630,
        type: "image/jpeg",
      },
    ]);
    const twitter = metadata.twitter as { images?: unknown } | undefined;
    assert.deepEqual(twitter?.images, og?.images);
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

  // SIG-1719: a summary that only repeats the title must not become the
  // meta description; the generated fallback applies instead (also when
  // the repetition is HTML with different case/whitespace).
  it("summary equal to the title: generated description instead of the title", async () => {
    state.course = makeCourse({ summary: "<p> curso   X </p>" });
    const metadata = await coursePageMetadata("curso-x");

    assert.equal(metadata.description, "Estude este curso lance a lance com a explicação ao lado do tabuleiro.");
    const og = metadata.openGraph as { description?: string } | undefined;
    assert.equal(og?.description, metadata.description);
    assert.notEqual(metadata.description, "Curso X");
  });

  it("distinct summary: meta description keeps the summary", async () => {
    state.course = makeCourse();
    const metadata = await coursePageMetadata("curso-x");

    assert.equal(metadata.description, "Resumo curto do curso.");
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
    // SIG-1730: an uploaded cover's og:image is the derived 1200×630 variant.
    const ogImage = {
      url: "/media/course-covers/11111111-1111-4111-8111-111111111111/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa-og.jpg",
      width: 1200,
      height: 630,
      type: "image/jpeg",
    };

    // SIG-1714: the title carries the chapter so lessons stay distinct.
    assert.equal(metadata.title, "Linha A · Capítulo 1 · Curso X");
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
    assert.deepEqual(og.images, [ogImage]);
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

  // SIG-1714: identical line titles in one chapter get an occurrence
  // index; the same line title in another chapter stays distinct via the
  // chapter title alone. No two lessons of the course share a <title>.
  it("dedupe: colliding chapter+line titles get an occurrence index, others do not", async () => {
    state.course = makeCourse({
      chapters: [
        {
          id: "cap-1",
          title: "Capítulo 1",
          variations: [
            { id: "var-1", title: "1.e4 c5 2.c3", pgn: "1. e4 c5" },
            { id: "var-2", title: "1.e4 c5 2.c3", pgn: "1. e4 c5 2. Nf3" },
            { id: "var-3", title: "Outra linha", pgn: "1. d4 d5" },
          ],
        },
        {
          id: "cap-2",
          title: "Capítulo 2",
          variations: [{ id: "var-4", title: "1.e4 c5 2.c3", pgn: "1. e4 c5" }],
        },
      ],
    });
    const titles = new Map<string, unknown>();
    for (const id of ["var-1", "var-2", "var-3", "var-4"]) {
      titles.set(id, (await lessonPageMetadata("curso-x", id)).title);
    }
    assert.equal(titles.get("var-1"), "1.e4 c5 2.c3 · Capítulo 1 · Curso X · 1");
    assert.equal(titles.get("var-2"), "1.e4 c5 2.c3 · Capítulo 1 · Curso X · 2");
    assert.equal(titles.get("var-3"), "Outra linha · Capítulo 1 · Curso X");
    assert.equal(titles.get("var-4"), "1.e4 c5 2.c3 · Capítulo 2 · Curso X");
    assert.equal(new Set(titles.values()).size, titles.size, "no two lessons share a title");
  });

  // SIG-1719: lessons share the course summary, so a summary equal to the
  // course title would repeat it on every lesson's meta description.
  it("summary equal to the course title: generated description instead of the title", async () => {
    state.course = makeCourse({ summary: "Curso X" });
    const metadata = await lessonPageMetadata("curso-x", "var-1");

    assert.equal(metadata.description, "Estude este curso lance a lance com a explicação ao lado do tabuleiro.");
    const og = metadata.openGraph as { description?: string } | undefined;
    assert.equal(og?.description, metadata.description);
  });

  it("missing line branch: noindex, no canonical, no og:url", async () => {
    state.course = makeCourse();
    const metadata = await lessonPageMetadata("curso-x", "no-such-line");

    assert.deepEqual(metadata.robots, { index: false, follow: false });
    assert.equal(metadata.alternates, undefined);
    assert.equal(metadata.openGraph, undefined);
  });
});
