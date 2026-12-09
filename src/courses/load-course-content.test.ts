import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";

// SIG-1714: the server loader reads course_content through the public
// (anon) client only for FREE courses — RLS is the gate, the tier check
// is the second guard. Premium/paid must not even query, so their lesson
// content can never reach the public HTML.
let queries: string[] = [];
let nextResult: { data: { chapters?: unknown } | null; error: { code?: string } | null } = { data: null, error: null };

mock.module("@/src/lib/supabase/server.ts", {
  namedExports: {
    createPublicServerSupabase: () => ({
      from: (table: string) => {
        queries.push(table);
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => nextResult }),
          }),
        };
      },
    }),
  },
});

const { loadFreeCourseContent } = await import("./load-course-content.ts");

const CHAPTERS = [
  { id: "ch1", title: "Open Sicilian", variations: [{ id: "v1", title: "Line One", pgn: "1. e4 c5" }] },
];

describe("loadFreeCourseContent (SIG-1714)", () => {
  it("premium/paid tiers: returns null without querying course_content", async () => {
    for (const accessTier of ["premium", "paid"] as const) {
      queries = [];
      nextResult = { data: { chapters: CHAPTERS }, error: null };
      const chapters = await loadFreeCourseContent({ id: "11111111-1111-4111-8111-111111111111", accessTier });
      assert.equal(chapters, null, accessTier);
      assert.deepEqual(queries, [], `${accessTier} must not query`);
    }
  });

  it("free tier with a visible row: returns the parsed chapters", async () => {
    queries = [];
    nextResult = { data: { chapters: CHAPTERS }, error: null };
    const chapters = await loadFreeCourseContent({ id: "11111111-1111-4111-8111-111111111111", accessTier: "free" });
    assert.deepEqual(queries, ["course_content"]);
    assert.ok(chapters);
    assert.equal(chapters[0].variations[0].pgn, "1. e4 c5");
  });

  it("free tier with no visible row (RLS refused) or error: returns null", async () => {
    nextResult = { data: null, error: null };
    assert.equal(await loadFreeCourseContent({ id: "x", accessTier: "free" }), null);
    nextResult = { data: null, error: { code: "PGRST205" } };
    assert.equal(await loadFreeCourseContent({ id: "x", accessTier: "free" }), null);
  });
});
