import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

// The metadata route around buildSitemapEntries: hourly revalidation, static
// URLs when Supabase is missing or failing, and free-course lessons taken from
// the public outline.
const realFetch = globalThis.fetch;
const KEYS = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY"];
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
const STATIC = ["/", "/studio", "/courses", "/puzzles", "/privacidade", "/termos"].map((path) => `https://xadrez.digital${path}`);
const outline = [{ id: "ch1", title: "Cap 1", variations: [{ id: "lesson-a", title: "A" }, { id: "lesson-b", title: "B" }] }];

function configureSupabase(respond: (url: URL) => Response) {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://sb.test";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "key";
  globalThis.fetch = (async (input: RequestInfo | URL) => respond(new URL(String(input)))) as typeof fetch;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("app/sitemap.ts", () => {
  it("revalidates hourly", async () => {
    assert.equal((await import("./sitemap.ts")).revalidate, 3600);
  });

  it("serves the static URLs when Supabase is not configured", async () => {
    for (const key of KEYS) delete process.env[key];
    const { default: sitemap } = await import("./sitemap.ts");
    assert.deepEqual((await sitemap()).map((entry) => entry.url), STATIC);
  });

  it("serves the static URLs when the course query fails", async (t) => {
    t.mock.method(console, "error", () => {});
    configureSupabase(() => json({ message: "boom" }, 500));
    const { default: sitemap } = await import("./sitemap.ts");
    assert.deepEqual((await sitemap()).map((entry) => entry.url), STATIC);
  });

  it("lists published course pages and the outline lessons of free courses only", async () => {
    configureSupabase((url) => json(url.pathname.includes("/rest/v1/courses") ? [
      { slug: "free-c", status: "published", published_at: "2026-01-01T00:00:00.000Z", updated_at: "2026-02-01T00:00:00.000Z", access_tier: "free", outline },
      { slug: "prem-c", status: "published", published_at: "2026-01-01T00:00:00.000Z", updated_at: null, access_tier: "premium", outline },
    ] : []));
    const { default: sitemap } = await import("./sitemap.ts");
    const urls = (await sitemap()).map((entry) => entry.url);
    for (const path of ["/courses/free-c", "/courses/prem-c", "/courses/free-c/lesson-a", "/courses/free-c/lesson-b"]) {
      assert.ok(urls.includes(`https://xadrez.digital${path}`), path);
    }
    assert.ok(!urls.some((url) => url.includes("/prem-c/")));
  });
});
