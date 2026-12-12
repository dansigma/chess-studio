import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPageMetadata } from "./page-metadata.ts";
import {
  buildSitemapEntries,
  SITE_URL,
  STATIC_SITEMAP_PATHS,
} from "./sitemap.ts";

// SIG-1707: the sitemap lists only public canonical-host URLs — static
// pages plus published course pages. SIG-1714 adds lesson URLs for
// published FREE courses only; never premium/paid lessons, redirects,
// noindex, or private routes.
describe("sitemap entries (SIG-1707)", () => {
  it("includes the static public routes on the apex host", () => {
    const entries = buildSitemapEntries([]);
    assert.deepEqual(
      entries.map((entry) => entry.url),
      STATIC_SITEMAP_PATHS.map((path) => `${SITE_URL}${path}`),
    );
    assert.deepEqual(
      entries.map((entry) => entry.url),
      [
        "https://xadrez.digital/",
        "https://xadrez.digital/studio",
        "https://xadrez.digital/courses",
        "https://xadrez.digital/puzzles",
        "https://xadrez.digital/privacidade",
        "https://xadrez.digital/termos",
      ],
    );
  });

  it("includes every published course (any tier) and excludes non-published rows", () => {
    const entries = buildSitemapEntries([
      { slug: "free-opening", status: "published", published_at: "2026-01-01T00:00:00.000Z" },
      { slug: "prem-tactics", status: "published", published_at: "2026-01-02T00:00:00.000Z" },
      { slug: "draft-one", status: "draft", published_at: null },
      { slug: "in-review-one", status: "in_review", published_at: null },
      { slug: "rejected-one", status: "rejected", published_at: null },
      { slug: "archived-one", status: "archived", published_at: "2025-01-01T00:00:00.000Z" },
      // Legacy fallback: no status, published_at decides.
      { slug: "legacy-published", published_at: "2026-01-03T00:00:00.000Z" },
      { slug: "legacy-draft", published_at: null },
    ]);
    const urls = entries.map((entry) => entry.url);
    assert.ok(urls.includes("https://xadrez.digital/courses/free-opening"));
    assert.ok(urls.includes("https://xadrez.digital/courses/prem-tactics"));
    assert.ok(urls.includes("https://xadrez.digital/courses/legacy-published"));
    for (const absent of ["draft-one", "in-review-one", "rejected-one", "archived-one", "legacy-draft"]) {
      assert.ok(!urls.some((url) => url.includes(absent)), `${absent} must not appear`);
    }
  });

  it("never emits redirect, noindex, or private URLs — and no lessons without ids", () => {
    const entries = buildSitemapEntries([
      { slug: "some-course", status: "published", published_at: "2026-01-01T00:00:00.000Z" },
      // A slug smuggling a path separator must not mint a lesson URL.
      { slug: "some-course/var-1", status: "published", access_tier: "free", variationIds: ["var-1"], published_at: "2026-01-01T00:00:00.000Z" },
    ]);
    for (const entry of entries) {
      const { pathname } = new URL(entry.url);
      assert.ok(!/^\/courses\/[^/]+\/.+/.test(pathname), `lesson-like URL leaked: ${pathname}`);
      assert.ok(!pathname.startsWith("/api/"), pathname);
      assert.ok(!pathname.startsWith("/admin"), pathname);
      assert.ok(!pathname.startsWith("/login"), pathname);
      assert.ok(!pathname.startsWith("/puzzles/play"), pathname);
      // SIG-1713: `/` is the indexable landing page now, listed exactly once.
      assert.notEqual(pathname, "/cursos");
    }
    const urls = entries.map((entry) => entry.url);
    assert.equal(urls.filter((url) => url.includes("some-course/var-1") || url.includes("some-course%2Fvar-1")).length, 0);
  });

  // SIG-1714: lesson URLs for published free courses only.
  it("includes lesson URLs for published free courses (legacy tier absent reads free)", () => {
    const entries = buildSitemapEntries([
      {
        slug: "free-opening",
        status: "published",
        access_tier: "free",
        published_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-02-01T00:00:00.000Z",
        variationIds: ["var-1", "var-2"],
      },
      { slug: "legacy-free", status: "published", published_at: "2026-01-03T00:00:00.000Z", variationIds: ["v1"] },
    ]);
    const urls = entries.map((entry) => entry.url);
    assert.ok(urls.includes("https://xadrez.digital/courses/free-opening/var-1"));
    assert.ok(urls.includes("https://xadrez.digital/courses/free-opening/var-2"));
    assert.ok(urls.includes("https://xadrez.digital/courses/legacy-free/v1"));
    const lesson = entries.find((entry) => entry.url === "https://xadrez.digital/courses/free-opening/var-1");
    assert.equal(lesson?.lastModified, "2026-02-01T00:00:00.000Z");
  });

  it("excludes lessons of premium/paid and unpublished courses", () => {
    const entries = buildSitemapEntries([
      { slug: "prem", status: "published", access_tier: "premium", published_at: "2026-01-01T00:00:00.000Z", variationIds: ["p1"] },
      { slug: "paid", status: "published", access_tier: "paid", published_at: "2026-01-01T00:00:00.000Z", variationIds: ["p2"] },
      { slug: "draft-free", status: "draft", access_tier: "free", published_at: null, variationIds: ["p3"] },
    ]);
    const urls = entries.map((entry) => entry.url);
    // Course pages stay listed for every tier.
    assert.ok(urls.includes("https://xadrez.digital/courses/prem"));
    assert.ok(urls.includes("https://xadrez.digital/courses/paid"));
    for (const absent of ["/prem/p1", "/paid/p2", "draft-free"]) {
      assert.ok(!urls.some((url) => url.includes(absent)), `${absent} must not appear`);
    }
  });

  it("de-duplicates lesson ids and skips ids that are not path segments", () => {
    const entries = buildSitemapEntries([
      {
        slug: "free-opening",
        status: "published",
        access_tier: "free",
        published_at: "2026-01-01T00:00:00.000Z",
        variationIds: ["var-1", "var-1", "", "..", "a/b", " var-2 "],
      },
    ]);
    const urls = entries.map((entry) => entry.url);
    assert.equal(urls.filter((url) => url.endsWith("/courses/free-opening/var-1")).length, 1);
    assert.ok(urls.includes("https://xadrez.digital/courses/free-opening/var-2"));
    assert.ok(!urls.some((url) => url.includes("a%2Fb") || url.includes("a/b")));
  });

  it("uses only the apex host and de-duplicates slugs", () => {
    const entries = buildSitemapEntries([
      { slug: "dup", status: "published", published_at: "2026-01-01T00:00:00.000Z" },
      { slug: "dup", status: "published", published_at: "2026-01-01T00:00:00.000Z" },
      { slug: "  ", status: "published", published_at: "2026-01-01T00:00:00.000Z" },
    ]);
    for (const entry of entries) {
      assert.ok(entry.url.startsWith(`${SITE_URL}/`), entry.url);
      assert.equal(new URL(entry.url).host, "xadrez.digital");
    }
    assert.equal(entries.filter((entry) => entry.url.endsWith("/courses/dup")).length, 1);
  });

  it("sets lastModified from updated_at, falling back to published_at", () => {
    const entries = buildSitemapEntries([
      {
        slug: "both",
        status: "published",
        published_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-02-01T00:00:00.000Z",
      },
      { slug: "published-only", status: "published", published_at: "2026-01-05T00:00:00.000Z" },
      { slug: "invalid-date", status: "published", published_at: "not-a-date" },
    ]);
    const bySlug = new Map(entries.map((entry) => [entry.url, entry]));
    assert.equal(
      bySlug.get("https://xadrez.digital/courses/both")?.lastModified,
      "2026-02-01T00:00:00.000Z",
    );
    assert.equal(
      bySlug.get("https://xadrez.digital/courses/published-only")?.lastModified,
      "2026-01-05T00:00:00.000Z",
    );
    assert.equal(bySlug.get("https://xadrez.digital/courses/invalid-date")?.lastModified, undefined);
  });

  // Agents writing this module emitted "https://xadrez.digital" for "/",
  // which does not match the page's own canonical URL.
  it("lists each static page under exactly its canonical URL", () => {
    const urls = buildSitemapEntries([]).map((entry) => entry.url);
    for (const path of STATIC_SITEMAP_PATHS) {
      const canonical = buildPageMetadata({ title: "t", description: "d", path }).alternates?.canonical;
      assert.ok(urls.includes(String(canonical)), `${path}: sitemap has no ${String(canonical)}`);
    }
  });

  it("accepts Date inputs and falls back past an invalid Date", () => {
    const bySlug = new Map(buildSitemapEntries([
      { slug: "dates", status: "published", published_at: new Date("2026-01-01T00:00:00.000Z"), updated_at: new Date("2026-03-01T00:00:00.000Z") },
      { slug: "bad-date", status: "published", published_at: new Date("2026-01-01T00:00:00.000Z"), updated_at: new Date("nope") },
    ]).map((entry) => [entry.url, entry]));
    assert.equal(bySlug.get("https://xadrez.digital/courses/dates")?.lastModified, "2026-03-01T00:00:00.000Z");
    assert.equal(bySlug.get("https://xadrez.digital/courses/bad-date")?.lastModified, "2026-01-01T00:00:00.000Z");
  });

  it("percent-encodes non-ASCII slugs and lesson ids", () => {
    const urls = buildSitemapEntries([
      { slug: "aberturas-básicas", status: "published", access_tier: "free", published_at: "2026-01-01T00:00:00.000Z", variationIds: ["lição 1"] },
    ]).map((entry) => entry.url);
    assert.ok(urls.includes("https://xadrez.digital/courses/aberturas-b%C3%A1sicas"));
    assert.ok(urls.includes("https://xadrez.digital/courses/aberturas-b%C3%A1sicas/li%C3%A7%C3%A3o%201"));
  });
});
