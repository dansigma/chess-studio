import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildSitemapEntries,
  SITE_URL,
  STATIC_SITEMAP_PATHS,
} from "./sitemap.ts";

// SIG-1707: the sitemap lists only public canonical-host URLs — static
// pages plus published course pages, never lessons, redirects, noindex,
// or private routes.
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

  it("never emits lesson, redirect, noindex, or private URLs", () => {
    const entries = buildSitemapEntries([
      { slug: "some-course", status: "published", published_at: "2026-01-01T00:00:00.000Z" },
      // A slug smuggling a path separator must not mint a lesson URL.
      { slug: "some-course/var-1", status: "published", published_at: "2026-01-01T00:00:00.000Z" },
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
});
