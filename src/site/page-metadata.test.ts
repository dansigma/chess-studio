import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPageMetadata, cleanCanonicalPath, MAX_META_DESCRIPTION_LENGTH } from "./page-metadata.ts";
import { SITE_URL } from "./sitemap.ts";

// SIG-1710: every public page gets an absolute canonical plus a complete
// Open Graph/Twitter block (vinext replaces the layout's blocks wholesale,
// so the helper must always emit siteName/locale/type/url itself). With no
// image of its own a page must OMIT `images` entirely so vinext falls back
// to the file-based app/opengraph-image.png (hasOwnProperty check).

function hasOwn(value: object | undefined, key: string): boolean {
  return Boolean(value) && Object.prototype.hasOwnProperty.call(value, key);
}

describe("buildPageMetadata (SIG-1710)", () => {
  it("always sets canonical, og:url, siteName, locale, type and twitter:card", () => {
    const metadata = buildPageMetadata({
      title: "Cursos",
      description: "Escolha um tema e estude lance a lance.",
      path: "/courses",
    });

    assert.equal(metadata.title, "Cursos");
    assert.equal(metadata.description, "Escolha um tema e estude lance a lance.");
    assert.equal(metadata.alternates?.canonical, "https://xadrez.digital/courses");

    const og = metadata.openGraph as
      | { title?: string; description?: string; url?: string; siteName?: string; locale?: string; type?: string; images?: string[] }
      | undefined;
    assert.ok(og);
    assert.equal(og.title, "Cursos");
    assert.equal(og.description, "Escolha um tema e estude lance a lance.");
    assert.equal(og.url, "https://xadrez.digital/courses");
    assert.equal(og.siteName, "Xadrez Digital");
    assert.equal(og.locale, "pt_BR");
    assert.equal(og.type, "website");

    const twitter = metadata.twitter as { card?: string; images?: string[] } | undefined;
    assert.ok(twitter);
    assert.equal(twitter.card, "summary_large_image");
  });

  it("omits the images key entirely when the page has no image", () => {
    for (const images of [undefined, []] as const) {
      const metadata = buildPageMetadata({ title: "Studio", description: "d", path: "/studio", images });
      const og = metadata.openGraph as Record<string, unknown>;
      const twitter = metadata.twitter as Record<string, unknown>;
      assert.equal(hasOwn(og, "images"), false, "openGraph.images must be absent, not undefined/[]");
      assert.equal(hasOwn(twitter, "images"), false, "twitter.images must be absent");
    }
  });

  it("keeps siteName/locale/type next to a page image (cover)", () => {
    const cover = "https://cdn.example.com/covers/abc.png";
    const metadata = buildPageMetadata({
      title: "Curso X",
      description: "Resumo do curso.",
      path: "/courses/curso-x",
      images: [cover],
    });

    const og = metadata.openGraph as
      | { title?: string; description?: string; url?: string; siteName?: string; locale?: string; type?: string; images?: string[] }
      | undefined;
    assert.ok(og);
    assert.deepEqual(og.images, [cover]);
    assert.equal(og.siteName, "Xadrez Digital");
    assert.equal(og.locale, "pt_BR");
    assert.equal(og.type, "website");
    assert.equal(og.url, "https://xadrez.digital/courses/curso-x");

    const twitter = metadata.twitter as { card?: string; images?: string[] } | undefined;
    assert.ok(twitter);
    assert.deepEqual(twitter.images, [cover]);
    assert.equal(twitter.card, "summary_large_image");
  });

  it("strips query string and fragment from the canonical path", () => {
    assert.equal(cleanCanonicalPath("/courses?tema=aberturas"), "/courses");
    assert.equal(cleanCanonicalPath("/puzzles#ranking"), "/puzzles");
    assert.equal(cleanCanonicalPath("/studio"), "/studio");

    const metadata = buildPageMetadata({ title: "T", description: "d", path: "/courses?tema=x" });
    assert.equal(metadata.alternates?.canonical, `${SITE_URL}/courses`);
  });

  it("never declares hreflang alternates (one URL serves both languages)", () => {
    const metadata = buildPageMetadata({ title: "T", description: "d", path: "/studio" });
    assert.equal(hasOwn(metadata.alternates as object, "languages"), false);
  });

  it("truncates over-long descriptions to the meta limit", () => {
    const long = `palavra ${"x".repeat(400)}`;
    const metadata = buildPageMetadata({ title: "T", description: long, path: "/studio" });
    const description = metadata.description ?? "";
    assert.ok(description.length <= MAX_META_DESCRIPTION_LENGTH, `length ${description.length}`);
    assert.ok(description.endsWith("…"));
    const og = metadata.openGraph as { description?: string };
    assert.equal(og.description, description);
  });
});
