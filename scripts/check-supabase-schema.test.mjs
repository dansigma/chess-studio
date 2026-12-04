import assert from "node:assert/strict";
import test from "node:test";
import { PROBES, getSchemaCheckEnv, probeSchema } from "./check-supabase-schema.mjs";

function okResponse() {
  return { ok: true, status: 200, text: async () => "[]" };
}

test("probes cover the required schema objects", () => {
  assert.deepEqual(
    PROBES.map((probe) => probe.object),
    [
      "ask_master_conversations",
      "ask_master_usage",
      "linked_accounts",
      "my_games",
      "my_game_positions",
      "my_games.indexed_at",
      "puzzles",
      "courses ratings and stats fields",
      "course_rating_summaries",
      "courses_with_position",
      "course_enrollment_counts",
      "course_reviews",
      "course_enrollments",
      "user_settings.layouts",
      "boards.repertoire_color",
      "course_members",
      "course_activity",
      "course_beta_feedback",
      "course_comments",
      "course_comment_reports",
      "course_leaderboard_members",
      "public_profiles",
      "online_players",
      "search_online_players",
    ],
  );
});

test("all-2xx probes return no failures", async () => {
  const seen = [];
  const inits = new Map();
  const failures = await probeSchema({
    url: "https://example.supabase.co",
    key: "dummy-key",
    fetchFn: async (endpoint, init) => {
      seen.push(String(endpoint));
      inits.set(String(endpoint), init);
      return okResponse();
    },
  });
  assert.deepEqual(failures, []);
  assert.equal(seen.length, PROBES.length);
  assert.ok(seen.includes("https://example.supabase.co/rest/v1/ask_master_conversations?select=id&limit=1"));
  assert.ok(seen.includes("https://example.supabase.co/rest/v1/ask_master_usage?select=day&limit=1"));
  assert.ok(seen.includes("https://example.supabase.co/rest/v1/online_players?select=*&limit=1"));
  assert.ok(seen.includes("https://example.supabase.co/rest/v1/rpc/search_online_players"));
  const rpcInit = inits.get("https://example.supabase.co/rest/v1/rpc/search_online_players");
  assert.equal(rpcInit.method, "POST");
  assert.equal(rpcInit.headers["Content-Type"], "application/json");
  assert.deepEqual(JSON.parse(rpcInit.body), { q: "zq", max_rows: 1 });
  assert.equal(inits.get("https://example.supabase.co/rest/v1/online_players?select=*&limit=1").method, undefined);
});

test("a 404 PGRST205 names the exact failing object", async () => {
  const failures = await probeSchema({
    url: "https://example.supabase.co",
    key: "dummy-key",
    fetchFn: async (endpoint) => {
      if (String(endpoint).includes("/rest/v1/linked_accounts")) {
        return {
          ok: false,
          status: 404,
          text: async () =>
            JSON.stringify({
              code: "PGRST205",
              message: "Could not find the table 'public.linked_accounts' in the schema cache",
            }),
        };
      }
      return okResponse();
    },
  });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].object, "linked_accounts");
  assert.equal(failures[0].status, 404);
  assert.equal(failures[0].code, "PGRST205");
});

test("missing env reports the missing variable", () => {
  const { missing } = getSchemaCheckEnv({});
  assert.deepEqual(missing, ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]);
});
