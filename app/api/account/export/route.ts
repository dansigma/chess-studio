import { isSameOriginRequest } from "@/src/lib/auth/same-origin";
import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";

// SIG-1741: LGPD data export ("Baixar meus dados"). POST-only + same-origin
// so a cross-site page cannot trigger a download with the victim's cookies;
// rate-limited per user AND per IP (both keys must pass) because a full
// export is the heaviest read the account can make. Reads go through the
// caller's own session (RLS) except the deny-all audit/allowlist tables at
// the bottom, which the service client reads filtered strictly to this
// user (id or own e-mail). Payload size is tracked page by page and the
// export aborts with 413 as soon as the running estimate passes the cap,
// instead of building a potentially huge payload first.
const limiter = createRouteLimiter({ limit: 5, windowMs: 60 * 60 * 1000, bindingName: "RL_AUTH" });

const PAGE_SIZE = 1000;
const MAX_EXPORT_BYTES = 32 * 1024 * 1024;
// `.in()` lists ride in the request URL; cap each games query at 100
// database ids so accounts with many databases stay well under URL limits.
const GAMES_ID_CHUNK = 100;

class ExportTooLargeError extends Error {
  constructor() {
    super("export exceeds size limit");
    this.name = "ExportTooLargeError";
  }
}

// Every table whose rows are keyed by the account holder AND that the
// caller's session can read with select("*") (table-level SELECT, or
// column grants covering every column — supabase/tests/
// account_export_grants.sql guards this list). `column` is the ownership
// filter column: `user_id` everywhere except profiles (PK `id`),
// shared_boards (`owner_id`) and course_comment_reports (`reporter_id`).
// `orderBy` is the table's primary key (columns in PK order, from the
// migrations): pagination must order by a UNIQUE key — ordering by the
// constant filter column makes range() pages non-deterministic, duplicating
// or skipping rows past the first page.
// course_comments and course_study_events are NOT here: authenticated has
// no table-level SELECT on them in production (column-scoped / insert-only
// grants), so select("*") would error the whole export; they are read
// through the service client below, filtered by the caller's user id.
// Deliberately excluded (see PR): game_positions / my_game_positions are
// derived position indexes rebuildable from the exported games' PGN;
// course_content mirrors courses.chapters (exported via authored courses);
// payment_events, puzzles and the online/FIDE player tables carry no user
// key; actor-side audit rows (role_changes.changed_by, invites'
// invited_by, course_activity.actor_id) describe actions on other users.
const OWN_TABLES: ReadonlyArray<{ table: string; column: string; orderBy: string[] }> = [
  { table: "profiles", column: "id", orderBy: ["id"] },
  { table: "public_profiles", column: "user_id", orderBy: ["user_id"] },
  { table: "user_settings", column: "user_id", orderBy: ["user_id"] },
  { table: "boards", column: "user_id", orderBy: ["id"] },
  { table: "user_folders", column: "user_id", orderBy: ["id"] },
  { table: "game_databases", column: "user_id", orderBy: ["id"] },
  { table: "my_games", column: "user_id", orderBy: ["id"] },
  { table: "linked_accounts", column: "user_id", orderBy: ["user_id", "source"] },
  { table: "player_bookmarks", column: "user_id", orderBy: ["id"] },
  { table: "player_reports", column: "user_id", orderBy: ["user_id", "id"] },
  { table: "puzzle_progress", column: "user_id", orderBy: ["user_id"] },
  { table: "puzzle_seen", column: "user_id", orderBy: ["user_id", "puzzle_id"] },
  { table: "repertoire_progress", column: "user_id", orderBy: ["user_id"] },
  { table: "mistake_exercises", column: "user_id", orderBy: ["user_id"] },
  { table: "course_progress", column: "user_id", orderBy: ["user_id", "variation_id"] },
  { table: "course_move_progress", column: "user_id", orderBy: ["user_id", "course_key"] },
  { table: "course_enrollments", column: "user_id", orderBy: ["user_id", "course_id"] },
  { table: "course_wishlist", column: "user_id", orderBy: ["user_id", "course_id"] },
  { table: "course_ratings", column: "user_id", orderBy: ["course_id", "user_id"] },
  { table: "course_comment_reports", column: "reporter_id", orderBy: ["comment_id", "reporter_id"] },
  { table: "course_leaderboard_members", column: "user_id", orderBy: ["user_id"] },
  { table: "course_beta_feedback", column: "user_id", orderBy: ["course_id", "user_id"] },
  { table: "course_members", column: "user_id", orderBy: ["course_id", "user_id"] },
  { table: "subscriptions", column: "user_id", orderBy: ["id"] },
  { table: "course_purchases", column: "user_id", orderBy: ["id"] },
  // No PK on ask_master_usage; (user_id, day) is its de-facto unique key
  // (one counter row per user per day, maintained by the usage RPCs).
  { table: "ask_master_usage", column: "user_id", orderBy: ["user_id", "day"] },
  { table: "ask_master_conversations", column: "user_id", orderBy: ["id"] },
  { table: "shared_boards", column: "owner_id", orderBy: ["id"] },
];

// Minimal structural view of the query builder: table names above are
// internal constants and every filter value is the caller's own id/e-mail,
// so one loose adapter serves both clients without per-table generics.
interface LooseQuery {
  select(columns: string): LooseQuery;
  eq(column: string, value: unknown): LooseQuery;
  in(column: string, values: readonly unknown[]): LooseQuery;
  order(column: string): LooseQuery;
  range(from: number, to: number): Promise<{ data: unknown[] | null; error: unknown }>;
}

interface LooseClient {
  from(table: string): LooseQuery;
}

async function fetchAllRows(
  client: LooseClient,
  table: string,
  applyFilter: (query: LooseQuery) => LooseQuery,
  onPage?: (rows: readonly unknown[]) => void,
): Promise<unknown[]> {
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await applyFilter(client.from(table).select("*")).range(from, from + PAGE_SIZE - 1);
    if (error) {
      throw new Error(`export query failed for ${table}`);
    }
    const page = data ?? [];
    // Size tracking runs before the rows accumulate: the callback throws
    // ExportTooLargeError once the estimate passes the cap, aborting the
    // export mid-fetch instead of after building the whole payload.
    onPage?.(page);
    rows.push(...page);
    if (page.length < PAGE_SIZE) {
      return rows;
    }
  }
}

/** Applies `.order()` per column: successive calls append tie-breakers. */
function ordered(query: LooseQuery, columns: readonly string[]): LooseQuery {
  let result = query;
  for (const column of columns) {
    result = result.order(column);
  }
  return result;
}

/**
 * Drops `changed_by` (the admin who changed this user's role) from a
 * role_changes row: it identifies another person, not the export subject.
 */
function withoutChangedBy(row: unknown): unknown {
  if (!row || typeof row !== "object") {
    return row;
  }
  const copy = { ...(row as Record<string, unknown>) };
  delete copy.changed_by;
  return copy;
}

type AuthUserLike = {
  id: string;
  email?: string | null;
  created_at?: string | null;
  email_confirmed_at?: string | null;
  last_sign_in_at?: string | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
  identities?: ReadonlyArray<{ provider?: unknown }> | null;
};

function exportAccount(user: AuthUserLike) {
  const providers = new Set<string>();
  const appProviders = user.app_metadata?.providers;
  if (Array.isArray(appProviders)) {
    for (const provider of appProviders) {
      if (typeof provider === "string") providers.add(provider);
    }
  }
  if (typeof user.app_metadata?.provider === "string") {
    providers.add(user.app_metadata.provider);
  }
  for (const identity of user.identities ?? []) {
    if (typeof identity?.provider === "string") providers.add(identity.provider);
  }
  return {
    id: user.id,
    email: user.email ?? null,
    created_at: user.created_at ?? null,
    email_confirmed_at: user.email_confirmed_at ?? null,
    last_sign_in_at: user.last_sign_in_at ?? null,
    providers: [...providers],
    display_name: typeof user.user_metadata?.display_name === "string" ? user.user_metadata.display_name : null,
    user_metadata: user.user_metadata ?? {},
  };
}

function rowIds(rows: readonly unknown[], column: string): string[] {
  const ids: string[] = [];
  for (const row of rows) {
    if (row && typeof row === "object") {
      const value = (row as Record<string, unknown>)[column];
      if (typeof value === "string") ids.push(value);
    }
  }
  return ids;
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return Response.json({ ok: false, reason: "forbidden" }, { status: 403 });
  }

  const supabase = await createServerSupabase();
  if (!supabase) {
    return Response.json({ ok: false, reason: "unavailable" }, { status: 503 });
  }

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user) {
    return Response.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  }
  const user = authData.user as unknown as AuthUserLike;

  const userVerdict = await limiter.checkAsync(rateLimitKey("account-export", user.id));
  const ipVerdict = await limiter.checkAsync(rateLimitKey("account-export-ip", clientIp(request.headers)));
  if (!userVerdict.ok || !ipVerdict.ok) {
    const retryAfter = Math.max(
      userVerdict.ok ? 0 : userVerdict.retryAfterSeconds,
      ipVerdict.ok ? 0 : ipVerdict.retryAfterSeconds,
    );
    return Response.json(
      { ok: false, reason: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  const exportedAt = new Date().toISOString();
  const payload: Record<string, unknown> = {
    exported_at: exportedAt,
    account: exportAccount(user),
  };
  const notes: string[] = [];

  try {
    const client = supabase as unknown as LooseClient;
    // Approximate running size in UTF-8 bytes (encoded length per page);
    // the exact byte check before responding remains the backstop.
    const encoder = new TextEncoder();
    let approxBytes = encoder.encode(JSON.stringify(payload.account)).length;
    const trackPage = (rows: readonly unknown[]) => {
      if (rows.length === 0) {
        return;
      }
      approxBytes += encoder.encode(JSON.stringify(rows)).length + 16;
      if (approxBytes > MAX_EXPORT_BYTES) {
        throw new ExportTooLargeError();
      }
    };
    for (const { table, column, orderBy } of OWN_TABLES) {
      try {
        payload[table] = await fetchAllRows(
          client,
          table,
          (query) => ordered(query.eq(column, user.id), orderBy),
          trackPage,
        );
      } catch (error) {
        if (error instanceof ExportTooLargeError) {
          throw error;
        }
        console.error(`[account-export] fetch failed for table ${table}`, error);
        throw error;
      }
    }
    // Games hang off the user's databases (games.database_id), not a user
    // column; shared databases (user_id null) are not the caller's to export.
    // Chunked so the `.in()` list stays far below URL length limits.
    const databaseIds = rowIds(payload.game_databases as unknown[], "id");
    const games: unknown[] = [];
    for (let start = 0; start < databaseIds.length; start += GAMES_ID_CHUNK) {
      const chunk = databaseIds.slice(start, start + GAMES_ID_CHUNK);
      try {
        const rows = await fetchAllRows(
          client,
          "games",
          (query) => ordered(query.in("database_id", chunk), ["id"]),
          trackPage,
        );
        games.push(...rows);
      } catch (error) {
        if (error instanceof ExportTooLargeError) {
          throw error;
        }
        console.error("[account-export] fetch failed for table games", error);
        throw error;
      }
    }
    payload.games = games;
  } catch (error) {
    if (error instanceof ExportTooLargeError) {
      return Response.json({ ok: false, reason: "too_large" }, { status: 413 });
    }
    // Per-table failures are already logged with the table name above.
    return Response.json({ ok: false, reason: "error" }, { status: 500 });
  }

  // Tables the caller's session cannot SELECT * from: the deny-all audit/
  // allowlist tables, plus course_comments / course_study_events, where
  // authenticated has only column-scoped or insert-only grants (no
  // table-level SELECT), so a user-client select("*") errors. The service
  // client is given only equality filters on this user's id / own e-mail,
  // so it can never return another user's rows. Best-effort: failures
  // degrade to null + a note instead of failing the whole export.
  const service = createServiceSupabase() as unknown as LooseClient | null;
  const email = user.email?.trim().toLowerCase() ?? null;
  const serviceTables: ReadonlyArray<{
    key: string;
    table: string;
    column: string;
    value: string | null;
    orderBy: string[];
  }> = [
    { key: "course_comments", table: "course_comments", column: "user_id", value: user.id, orderBy: ["id"] },
    { key: "course_study_events", table: "course_study_events", column: "user_id", value: user.id, orderBy: ["id"] },
    { key: "role_changes", table: "role_changes", column: "user_id", value: user.id, orderBy: ["id"] },
    { key: "coach_invites", table: "coach_invites", column: "email", value: email, orderBy: ["id"] },
    { key: "course_admins", table: "course_admins", column: "email", value: email, orderBy: ["email"] },
    { key: "authored_courses", table: "courses", column: "created_by", value: user.id, orderBy: ["id"] },
  ];
  for (const { key, table, column, value, orderBy } of serviceTables) {
    if (!service || !value) {
      payload[key] = null;
      notes.push(`${table} could not be included in this export.`);
      continue;
    }
    try {
      const fetched = await fetchAllRows(service, table, (query) => ordered(query.eq(column, value), orderBy));
      payload[key] = key === "role_changes" ? fetched.map(withoutChangedBy) : fetched;
    } catch (error) {
      console.error(`[account-export] service fetch failed for ${table}`, error);
      payload[key] = null;
      notes.push(`${table} could not be included in this export.`);
    }
  }
  if (notes.length > 0) {
    payload.notes = notes;
  }

  const body = JSON.stringify(payload);
  if (new TextEncoder().encode(body).length > MAX_EXPORT_BYTES) {
    return Response.json({ ok: false, reason: "too_large" }, { status: 413 });
  }

  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="chess-studio-data-${exportedAt.slice(0, 10)}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
