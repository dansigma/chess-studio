#!/usr/bin/env node
// SIG-1188: production schema smoke probe. Reads NEXT_PUBLIC_SUPABASE_URL and
// the publishable key, probes the tables/columns the app needs with
// `select=*&limit=1` (never row data), and exits non-zero naming the exact
// failing object plus the PostgREST response. Fail-closed: missing env,
// network errors, and non-2xx responses all fail.
import process from "node:process";

export const PROBES = [
  { object: "ask_master_conversations", table: "ask_master_conversations", select: "id" },
  { object: "ask_master_usage", table: "ask_master_usage", select: "day" },
  { object: "linked_accounts", table: "linked_accounts", select: "*" },
  { object: "my_games", table: "my_games", select: "*" },
  { object: "my_game_positions", table: "my_game_positions", select: "*" },
  { object: "my_games.indexed_at", table: "my_games", select: "indexed_at" },
  { object: "puzzles", table: "puzzles", select: "*" },
  { object: "courses ratings and stats fields", table: "courses", select: "elo_best_min,elo_best_max,stats,author_title,author_rating,author_photo_url" },
  { object: "course_rating_summaries", rpc: "course_rating_summaries", args: { p_course_ids: [] } },
  { object: "courses_with_position", rpc: "courses_with_position", args: { fen_key: "" } },
  { object: "course_enrollment_counts", rpc: "course_enrollment_counts", args: { p_course_ids: [] } },
  { object: "course_reviews", rpc: "course_reviews", args: { p_course_id: "00000000-0000-0000-0000-000000000000" } },
  { object: "course_enrollments", table: "course_enrollments", select: "*" },
  { object: "user_settings.layouts", table: "user_settings", select: "layouts" },
  { object: "boards.repertoire_color", table: "boards", select: "repertoire_color" },
  { object: "course_members", table: "course_members", select: "course_id" },
  { object: "course_activity", table: "course_activity", select: "course_id" },
  { object: "course_beta_feedback", table: "course_beta_feedback", select: "course_id" },
  { object: "course_comments", table: "course_comments", select: "id" },
  { object: "course_comment_reports", table: "course_comment_reports", select: "comment_id" },
  { object: "course_leaderboard_members", table: "course_leaderboard_members", select: "user_id" },
  { object: "public_profiles", table: "public_profiles", select: "user_id" },
  { object: "online_players", table: "online_players", select: "*" },
  { object: "search_online_players", rpc: "search_online_players", args: { q: "zq", max_rows: 1 } },
];

export function getSchemaCheckEnv(env = process.env) {
  const url = env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL;
  const key =
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    env.SUPABASE_PUBLISHABLE_KEY;
  const missing = [];
  if (!url) missing.push("NEXT_PUBLIC_SUPABASE_URL");
  if (!key) missing.push("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  return { url, key, missing };
}

export async function probeSchema({ url, key, fetchFn = fetch }) {
  const failures = [];
  const baseUrl = url.replace(/\/$/, "");
  for (const probe of PROBES) {
    const isRpc = Boolean(probe.rpc);
    const endpoint = isRpc
      ? `${baseUrl}/rest/v1/rpc/${probe.rpc}`
      : `${baseUrl}/rest/v1/${probe.table}?select=${probe.select}&limit=1`;
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(isRpc ? { "Content-Type": "application/json" } : {}),
    };
    let res;
    try {
      res = await fetchFn(endpoint, {
        ...(isRpc ? { method: "POST", body: JSON.stringify(probe.args ?? {}) } : {}),
        headers,
      });
    } catch (error) {
      failures.push({
        object: probe.object,
        status: "fetch_error",
        code: undefined,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (res.ok) continue;
    let body = "";
    try {
      body = await res.text();
    } catch {
      body = "<unreadable body>";
    }
    let code;
    let message = body;
    try {
      const parsed = JSON.parse(body);
      code = parsed.code;
      if (typeof parsed.message === "string") message = parsed.message;
    } catch {
      // Non-JSON body: keep the raw text as the message.
    }
    failures.push({ object: probe.object, status: res.status, code, message });
  }
  return failures;
}

function formatFailure(failure) {
  const code = failure.code ? ` code=${failure.code}` : "";
  return `missing or unreadable: ${failure.object} (status=${failure.status}${code}) message=${failure.message}`;
}

async function main() {
  const { url, key, missing } = getSchemaCheckEnv();
  if (missing.length > 0) {
    console.error(`check:schema misconfigured: missing ${missing.join(", ")}`);
    process.exit(1);
  }
  const failures = await probeSchema({ url, key });
  if (failures.length > 0) {
    for (const failure of failures) console.error(`check:schema ${formatFailure(failure)}`);
    process.exit(1);
  }
  console.log(`check:schema ok: ${PROBES.map((probe) => probe.object).join(", ")}`);
}

const invokedAsScript =
  process.argv[1] != null && import.meta.url.endsWith(process.argv[1].split("/").pop() ?? "");
if (invokedAsScript) {
  await main();
}
