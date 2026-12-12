import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const migration = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261007120000_sig861_rls_indexes_drafts.sql"),
  "utf8",
);

describe("sig-861 rls contract", () => {
  it("wraps every auth check as a select subquery", () => {
    const bare = migration.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
    assert.ok(migration.includes("(select auth.uid())"), "expected at least one wrapped auth check");
  });

  it("adds the two missing own-row deletes and the game_positions update", () => {
    for (const name of ["settings_delete_own", "course_progress_delete_own", "game_positions_update_own"]) {
      assert.ok(migration.includes(`"${name}"`), `missing policy ${name}`);
    }
  });

  it("keeps client writes closed on courses, profiles, and course_admins", () => {
    const lines = migration.split("\n");
    const writeOn = (table: string) =>
      lines.filter((line) => new RegExp(`on public\\.${table}$`).test(line.trim()) && /for (insert|update|delete)/.test(line));
    for (const table of ["courses", "profiles", "course_admins"]) {
      assert.deepEqual(writeOn(table), [], `client write policy on ${table}`);
    }
  });

  it("creates the four planned indexes", () => {
    for (const name of ["courses_created_by_idx", "courses_published_updated_idx", "games_white_trgm_idx", "games_black_trgm_idx"]) {
      assert.ok(migration.includes(`create index if not exists ${name}`), `missing index ${name}`);
    }
  });

  it("creates published_at before the index and policy that reference it", () => {
    const col = migration.indexOf("add column if not exists published_at");
    const index = migration.indexOf("courses_published_updated_idx");
    const policy = migration.indexOf("courses_select_published");
    assert.ok(col !== -1 && index !== -1 && policy !== -1, "missing column, index, or policy");
    assert.ok(col < index, "published_at must be created before courses_published_updated_idx (fresh apply)");
    assert.ok(col < policy, "published_at must be created before the courses_select_published policy");
  });
});

describe("sig-1037 games pending swap migration", () => {
  const sig1037 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261023200000_games_pending_swap.sql"),
    "utf8",
  );

  it("adds a pending flag defaulting to false with a partial index", () => {
    assert.ok(sig1037.includes("add column if not exists pending boolean not null default false"), "missing pending column");
    assert.ok(sig1037.includes("where pending"), "partial index must filter on pending");
    assert.ok(sig1037.includes("games_database_pending_idx"), "missing partial index");
  });

  it("defines swap_database_games as security invoker with an empty search_path", () => {
    assert.ok(sig1037.includes("create or replace function public.swap_database_games(p_database_id uuid)"));
    assert.ok(/security invoker/.test(sig1037));
    assert.ok(/set search_path = ''/.test(sig1037));
  });

  it("swaps in one transaction, returns the promoted count, and grants only to authenticated", () => {
    assert.ok(sig1037.includes("delete from public.games where database_id = p_database_id and pending = false"));
    assert.ok(sig1037.includes("update public.games set pending = false"));
    assert.ok(sig1037.includes("get diagnostics promoted = row_count"));
    assert.ok(
      sig1037.includes("grant execute on function public.swap_database_games(uuid) to authenticated"),
      "grant must be scoped to authenticated",
    );
    assert.ok(!/to (anon|public|service_role)/.test(sig1037), "no grants beyond authenticated");
  });
});

describe("sig-1082 size limits and quotas migration", () => {
  const sig1082 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261025000000_size_limits_and_quotas.sql"),
    "utf8",
  );

  it("caps game and board pgn sizes with named, validated checks", () => {
    assert.ok(sig1082.includes("add constraint games_pgn_size check (octet_length(pgn) <= 1000000)"), "missing games pgn check");
    assert.ok(sig1082.includes("validate constraint games_pgn_size"), "games check must be validated");
    assert.ok(sig1082.includes("add constraint boards_pgn_size check (octet_length(pgn) <= 2000000)"), "missing boards pgn check");
    assert.ok(sig1082.includes("validate constraint boards_pgn_size"), "boards check must be validated");
  });

  it("caps the dock layout size with a named, validated check", () => {
    assert.ok(
      sig1082.includes("add constraint user_settings_layout_size check (pg_column_size(layout) < 262144)"),
      "missing layout check",
    );
    assert.ok(sig1082.includes("validate constraint user_settings_layout_size"), "layout check must be validated");
  });

  it("rejects the 51st personal database with a quota trigger", () => {
    assert.ok(sig1082.includes("create or replace function public.check_personal_database_quota()"), "missing quota function");
    assert.ok(/security invoker/.test(sig1082));
    assert.ok(/set search_path = ''/.test(sig1082));
    assert.ok(sig1082.includes("quota_databases"), "trigger must raise the quota_databases token");
    assert.ok(sig1082.includes("owned >= 50"), "trigger must enforce the 50-database quota");
    assert.ok(
      sig1082.includes("before insert on public.game_databases"),
      "quota must run before insert on game_databases",
    );
  });

  it("refuses to swap more than 5,000 games and keeps the grant scoped", () => {
    assert.ok(sig1082.includes("pending_count > 5000"), "swap must enforce the 5,000-game quota");
    assert.ok(sig1082.includes("quota_games"), "swap must raise the quota_games token");
    assert.ok(sig1082.includes("delete from public.games where database_id = p_database_id and pending = false"));
    assert.ok(
      sig1082.includes("grant execute on function public.swap_database_games(uuid) to authenticated"),
      "grant must be scoped to authenticated",
    );
    assert.ok(!/to (anon|public|service_role)/.test(sig1082), "no grants beyond authenticated");
  });
});

describe("sig-1030 admin role lifecycle migration", () => {
  const sig1030 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261020120000_sig1030_admin_role_lifecycle.sql"),
    "utf8",
  );

  it("redefines handle_new_user as security definer with empty search_path", () => {
    assert.ok(sig1030.includes("create or replace function private.handle_new_user()"));
    assert.ok(/security definer/.test(sig1030));
    assert.ok(/set search_path = ''/.test(sig1030));
  });

  it("assigns admin only for confirmed emails", () => {
    const confirmed = sig1030.indexOf("new.email_confirmed_at is not null");
    const listed = sig1030.indexOf("public.course_admins");
    const grant = sig1030.indexOf("assigned := 'admin'");
    assert.ok(confirmed !== -1 && listed !== -1 && grant !== -1, "trigger must check email_confirmed_at");
    assert.ok(confirmed < grant && listed < grant, "checks must precede the admin assignment");
  });
});

describe("sig-1039 linked_accounts migration", () => {
  const sig1039 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021190000_linked_accounts.sql"),
    "utf8",
  );

  it("enables RLS with own-row select, insert, update and delete policies", () => {
    assert.ok(sig1039.includes("alter table public.linked_accounts enable row level security"));
    for (const name of [
      "linked_accounts_select_own",
      "linked_accounts_insert_own",
      "linked_accounts_update_own",
      "linked_accounts_delete_own",
    ]) {
      assert.ok(sig1039.includes(`"${name}"`), `missing policy ${name}`);
    }
  });

  it("wraps every auth check as a select subquery and grants only to authenticated", () => {
    const bare = sig1039.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
    assert.ok(sig1039.includes("(select auth.uid())"), "expected at least one wrapped auth check");
    assert.ok(
      sig1039.includes("grant select, insert, update, delete on public.linked_accounts to authenticated"),
      "grants must be scoped to authenticated",
    );
    assert.ok(!/to (anon|public|service_role)/.test(sig1039), "no grants beyond authenticated");
  });

  it("constrains source to lichess/chesscom and usernames to 2-30 handle chars", () => {
    assert.ok(sig1039.includes("primary key (user_id, source)"), "one account per site");
    assert.ok(sig1039.includes("check (source in ('lichess', 'chesscom'))"));
    assert.ok(sig1039.includes("username ~ '^[A-Za-z0-9_-]{2,30}$'"));
  });
});

describe("sig-1088 my_games migration", () => {
  const sig1088 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021200000_my_games.sql"),
    "utf8",
  );

  it("enables RLS with own-row select, insert and delete policies (no full-table update)", () => {
    assert.ok(sig1088.includes("alter table public.my_games enable row level security"));
    for (const name of ["my_games_select_own", "my_games_insert_own", "my_games_delete_own"]) {
      assert.ok(sig1088.includes(`"${name}"`), `missing policy ${name}`);
    }
    // SIG-1090 adds the narrow my_games_update_review_own policy in its own
    // migration; the base migration must not open a full-table update.
    assert.ok(!sig1088.includes("my_games_update_own"), "no full-table client update on my_games");
  });

  it("wraps every auth check as a select subquery and grants only to authenticated", () => {
    const bare = sig1088.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
    assert.ok(sig1088.includes("(select auth.uid())"), "expected at least one wrapped auth check");
    assert.ok(
      sig1088.includes("grant select, insert, delete on public.my_games to authenticated"),
      "grants must be scoped to authenticated",
    );
    assert.ok(!/to (anon|public|service_role)/.test(sig1088), "no grants beyond authenticated");
  });

  it("dedupes on (user_id, source, external_id) and indexes recent games", () => {
    assert.ok(sig1088.includes("unique (user_id, source, external_id)"), "dedupe scope");
    assert.ok(sig1088.includes("my_games_user_played_idx"), "recent-games index");
    assert.ok(sig1088.includes("(user_id, played_at desc)"), "index order");
  });

  it("constrains source/color/result and caps pgn at 1 MB", () => {
    assert.ok(sig1088.includes("check (source in ('lichess', 'chesscom'))"));
    assert.ok(sig1088.includes("check (color in ('white', 'black'))"));
    assert.ok(sig1088.includes("check (result in ('win', 'loss', 'draw'))"));
    assert.ok(sig1088.includes("octet_length(pgn) <= 1000000"), "1 MB pgn cap");
  });
});

describe("sig-1090 my_games review summary migration", () => {
  const sig1090 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021210000_my_games_review_summary.sql"),
    "utf8",
  );

  it("adds the four review-summary columns with a 2 KB mistake_counts cap", () => {
    for (const column of ["user_accuracy real", "opponent_accuracy real", "reviewed_at timestamptz", "mistake_counts jsonb"]) {
      assert.ok(sig1090.includes(`add column if not exists ${column}`), `missing column ${column}`);
    }
    assert.ok(sig1090.includes("my_games_mistake_counts_size"), "missing size constraint");
    assert.ok(sig1090.includes("pg_column_size(mistake_counts) < 2048"), "2 KB mistake_counts cap");
  });

  it("adds a narrow own-row update policy and a column-scoped grant", () => {
    assert.ok(sig1090.includes('"my_games_update_review_own"'), "missing review update policy");
    assert.ok(sig1090.includes("for update"), "policy must be update-only");
    assert.ok(sig1090.includes("using ((select auth.uid()) = user_id)"), "missing using clause");
    assert.ok(sig1090.includes("with check ((select auth.uid()) = user_id)"), "missing with-check clause");
    assert.ok(
      sig1090.includes("grant update (user_accuracy, opponent_accuracy, reviewed_at, mistake_counts)"),
      "grant must be limited to the four review columns",
    );
    const bare = sig1090.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
    assert.ok(!/to (anon|public|service_role)/.test(sig1090), "no grants beyond authenticated");
  });
});

describe("sig-1048 my_games rated migration", () => {
  const sig1048 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021240000_my_games_rated.sql"),
    "utf8",
  );

  it("adds a nullable rated boolean column and nothing else", () => {
    assert.ok(sig1048.includes("add column if not exists rated boolean"), "missing rated column");
    for (const keyword of ["create policy", "create index", "add constraint"]) {
      assert.ok(!sig1048.includes(keyword), `rated migration must not contain ${keyword}`);
    }
  });
});

describe("sig-1042 puzzles migration", () => {
  const sig1042 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021250000_puzzles.sql"),
    "utf8",
  );

  it("creates a read-only public puzzles table with odd-length lines and rating/theme indexes", () => {
    assert.ok(sig1042.includes("create table if not exists public.puzzles"));
    assert.ok(sig1042.includes("check (cardinality(moves) % 2 = 1)"), "solver-to-move odd line");
    assert.ok(sig1042.includes("puzzles_rating_idx"), "missing rating index");
    assert.ok(sig1042.includes("puzzles_themes_idx"), "missing themes GIN index");
    assert.ok(sig1042.includes("using gin (themes)"), "themes index must be GIN");
  });

  it("enables RLS with a select-only policy and select-only grants", () => {
    assert.ok(sig1042.includes("alter table public.puzzles enable row level security"));
    assert.ok(sig1042.includes('"puzzles_select"'), "missing select policy");
    assert.ok(sig1042.includes("for select to anon, authenticated"), "select must cover anon + authenticated");
    const lines = sig1042.split("\n").map((line) => line.trim());
    const writes = lines.filter(
      (line) => /on public\.puzzles$/.test(line) && /for (insert|update|delete|all)/.test(line),
    );
    assert.deepEqual(writes, [], "no client write policy on puzzles");
    assert.ok(sig1042.includes("grant select on public.puzzles to anon, authenticated"), "select-only grant");
    assert.ok(!/grant\s+(?!select\b)\w+.*on public\.puzzles/.test(sig1042), "no non-select grant on puzzles");
  });
});

describe("sig-1102 puzzles_window migration", () => {
  const sig1102 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021260000_puzzles_sample.sql"),
    "utf8",
  );

  it("samples public.puzzles with rating/theme/exclude filters in seed-stable order", () => {
    assert.ok(sig1102.includes("create or replace function public.puzzles_window("), "missing function");
    assert.ok(sig1102.includes("returns setof public.puzzles"), "must return table rows");
    assert.ok(sig1102.includes("themes @> array[p_theme]"), "missing theme containment filter");
    assert.ok(sig1102.includes("not (id = any (p_exclude))"), "missing exclude filter");
    assert.ok(sig1102.includes("order by md5("), "must order seed-stably");
    assert.ok(sig1102.includes("least(greatest("), "p_limit must be clamped");
  });

  it("is security invoker with an empty search_path and execute-only grants", () => {
    assert.ok(sig1102.includes("security invoker"), "must run as the caller so table RLS applies");
    assert.ok(!/security definer/.test(sig1102), "must not be security definer");
    assert.ok(/set search_path = ''/.test(sig1102), "must pin an empty search_path");
    assert.ok(
      sig1102.includes("grant execute on function public.puzzles_window(int, int, text, int, bigint, text[])"),
      "missing execute grant with the full signature",
    );
    assert.ok(sig1102.includes("to anon, authenticated"), "execute must cover anon + authenticated");
  });
});

describe("sig-1759 puzzles last-move migration", () => {
  const sig1759 = readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../supabase/migrations/20261209180000_sig1759_puzzles_last_move.sql",
    ),
    "utf8",
  );

  it("adds nullable initial_fen/last_move columns set together, with a UCI format check", () => {
    assert.ok(sig1759.includes("add column if not exists initial_fen text"), "missing initial_fen column");
    assert.ok(sig1759.includes("add column if not exists last_move text"), "missing last_move column");
    assert.ok(sig1759.includes("puzzles_intro_pair"), "missing both-or-neither pair check");
    assert.ok(
      sig1759.includes("(initial_fen is null) = (last_move is null)"),
      "pair check must require both null or both set",
    );
    assert.ok(sig1759.includes("puzzles_last_move_uci"), "missing last_move format check");
    assert.ok(
      sig1759.includes("last_move ~ '^[a-h][1-8][a-h][1-8][qrbn]?$'"),
      "last_move must be a UCI move",
    );
  });

  it("recreates both sampling functions over the extended table without touching RLS or grants", () => {
    assert.ok(sig1759.includes("create or replace function public.puzzles_window("), "missing puzzles_window");
    assert.ok(sig1759.includes("create or replace function public.puzzles_unseen("), "missing puzzles_unseen");
    assert.equal(
      sig1759.split("returns setof public.puzzles").length - 1,
      2,
      "both functions must return the full table row (including the new columns)",
    );
    assert.ok(!sig1759.includes("create policy"), "must not add policies to the public read-only table");
    assert.ok(!sig1759.includes("enable row level security"), "must not reconfigure RLS");
    assert.ok(
      !/grant\s+(?!execute\b)\w+.*on public\.puzzles/.test(sig1759),
      "table grants must stay select-only (unchanged)",
    );
    assert.ok(
      sig1759.includes("grant execute on function public.puzzles_window(int, int, text, int, bigint, text[])"),
      "puzzles_window execute grant re-asserted",
    );
    assert.ok(
      sig1759.includes("grant execute on function public.puzzles_unseen(int, int, text, int, bigint, text[])"),
      "puzzles_unseen execute grant re-asserted",
    );
  });
});

describe("sig-1179 puzzle_seen migration", () => {
  const sig1179 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261031000000_puzzle_seen.sql"),
    "utf8",
  );

  it("creates an insert-only per-user seen ledger keyed by (user_id, puzzle_id)", () => {
    assert.ok(sig1179.includes("create table if not exists public.puzzle_seen"));
    assert.ok(sig1179.includes("primary key (user_id, puzzle_id)"), "missing composite primary key");
    assert.ok(sig1179.includes("references auth.users (id) on delete cascade"), "must cascade on user delete");
    assert.ok(sig1179.includes("puzzle_seen_user_idx"), "missing user index");
  });

  it("enables RLS with own-row select and insert policies only", () => {
    assert.ok(sig1179.includes("alter table public.puzzle_seen enable row level security"));
    assert.ok(sig1179.includes('"puzzle_seen_select_own"'), "missing select policy");
    assert.ok(sig1179.includes('"puzzle_seen_insert_own"'), "missing insert policy");
    const lines = sig1179.split("\n").map((line) => line.trim());
    const updates = lines.filter(
      (line) => /on public\.puzzle_seen$/.test(line) && /for (update|delete|all)/.test(line),
    );
    assert.deepEqual(updates, [], "ledger is insert-only: no update/delete/all policy");
  });

  it("wraps every auth check as a select subquery and grants only to authenticated", () => {
    const bare = sig1179.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
    assert.ok(sig1179.includes("(select auth.uid())"), "expected at least one wrapped auth check");
    assert.ok(
      sig1179.includes("grant select, insert on public.puzzle_seen to authenticated"),
      "grants must be select+insert scoped to authenticated",
    );
    assert.ok(!/to (anon|public|service_role)/.test(sig1179), "no grants beyond authenticated");
  });

  it("samples unseen puzzles seed-stably with the same window filters as puzzles_window", () => {
    assert.ok(sig1179.includes("create or replace function public.puzzles_unseen("), "missing function");
    assert.ok(sig1179.includes("returns setof public.puzzles"), "must return table rows");
    assert.ok(sig1179.includes("themes @> array[p_theme]"), "missing theme containment filter");
    assert.ok(sig1179.includes("not (id = any (p_exclude))"), "missing exclude filter");
    assert.ok(sig1179.includes("order by md5("), "must order seed-stably");
    assert.ok(sig1179.includes("least(greatest("), "p_limit must be clamped");
  });

  it("excludes the caller's seen ledger and grants execute to authenticated only", () => {
    assert.ok(sig1179.includes("from public.puzzle_seen"), "missing seen anti-join");
    assert.ok(sig1179.includes("s.puzzle_id = puzzles.id"), "anti-join must match puzzle ids");
    assert.ok(sig1179.includes("security invoker"), "must run as the caller so ledger RLS applies");
    assert.ok(!/security definer/.test(sig1179), "must not be security definer");
    assert.ok(/set search_path = ''/.test(sig1179), "must pin an empty search_path");
    assert.ok(
      sig1179.includes("grant execute on function public.puzzles_unseen(int, int, text, int, bigint, text[])"),
      "missing execute grant with the full signature",
    );
    assert.ok(sig1179.includes("to authenticated"), "execute must cover authenticated");
    const grantLine = sig1179.split("\n").find((line) => line.includes("puzzles_unseen(int"));
    assert.ok(grantLine && !/to anon/.test(grantLine!), "execute must not cover anon");
    // Postgres grants EXECUTE to PUBLIC by default: the grant to authenticated
    // alone still leaves anon callable, so the migration must revoke PUBLIC/anon.
    assert.ok(
      /revoke execute on function public\.puzzles_unseen\(int, int, text, int, bigint, text\[\]\)[\s\S]*?from public, anon/.test(
        sig1179,
      ),
      "must revoke default PUBLIC/anon execute so only authenticated can call",
    );
  });
});

describe("sig-1096 mistake_exercises migration", () => {
  const sig1096 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021230000_mistake_exercises.sql"),
    "utf8",
  );

  it("creates a per-user mistake_exercises table with a 256 KB data cap", () => {
    assert.ok(sig1096.includes("create table if not exists public.mistake_exercises"));
    assert.ok(sig1096.includes("user_id uuid primary key references auth.users (id) on delete cascade"));
    assert.ok(sig1096.includes("data jsonb not null default '{}'::jsonb"));
    assert.ok(sig1096.includes("mistake_exercises_data_size"), "missing size constraint");
    assert.ok(sig1096.includes("pg_column_size(data) < 262144"), "256 KB data cap");
  });

  it("enables RLS with own-row select, insert and update policies", () => {
    assert.ok(sig1096.includes("alter table public.mistake_exercises enable row level security"));
    for (const name of [
      "mistake_exercises_select_own",
      "mistake_exercises_insert_own",
      "mistake_exercises_update_own",
    ]) {
      assert.ok(sig1096.includes(`"${name}"`), `missing policy ${name}`);
    }
  });

  it("wraps every auth check as a select subquery and grants only to authenticated", () => {
    const bare = sig1096.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
    assert.ok(sig1096.includes("(select auth.uid())"), "expected at least one wrapped auth check");
    assert.ok(
      sig1096.includes("grant select, insert, update on public.mistake_exercises to authenticated"),
      "grants must be scoped to authenticated",
    );
    assert.ok(!/to (anon|public|service_role)/.test(sig1096), "no grants beyond authenticated");
  });
});

describe("sig-1049 marketplace roles migration", () => {
  const sig1049 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021120000_marketplace_roles.sql"),
    "utf8",
  );
  const lines = sig1049.split("\n").map((line) => line.trim());

  it("lets profiles.role be student, coach or admin and nothing else", () => {
    assert.ok(sig1049.includes("drop constraint if exists profiles_role_check"));
    assert.ok(sig1049.includes("check (role in ('student', 'coach', 'admin'))"));
  });

  it("adds role_source limited to system or manual", () => {
    assert.ok(sig1049.includes("add column if not exists role_source text not null default 'system'"));
    assert.ok(sig1049.includes("check (role_source in ('system', 'manual'))"));
  });

  for (const table of ["role_changes", "coach_invites"]) {
    it(`keeps ${table} closed to clients (RLS on, no grants, no write policies)`, () => {
      assert.ok(sig1049.includes(`alter table public.${table} enable row level security`));
      assert.ok(sig1049.includes(`revoke all on table public.${table} from anon, authenticated`));
      const writes = lines.filter(
        (line) => new RegExp(`on public\\.${table}$`).test(line) && /for (insert|update|delete|all)/.test(line),
      );
      assert.deepEqual(writes, []);
      assert.ok(sig1049.includes(`on public.${table}\n  for select to authenticated\n  using (false)`));
    });
  }

  it("stores only a hash for invite tokens and a bounded reason for role changes", () => {
    assert.ok(sig1049.includes("token_hash text not null unique"));
    assert.ok(!/\btoken text\b/.test(sig1049));
    assert.ok(sig1049.includes("check (email = lower(email))"));
    assert.ok(sig1049.includes("char_length(btrim(reason)) between 3 and 500"));
  });

  it("does not add client write policies to profiles", () => {
    const writes = lines.filter((line) => /on public\.profiles$/.test(line) && /for (insert|update|delete)/.test(line));
    assert.deepEqual(writes, []);
  });
});

describe("sig-1050 course status and tier migration", () => {
  const sig1050 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021270000_course_status_and_tier.sql"),
    "utf8",
  );

  it("adds status with the five review states", () => {
    assert.ok(sig1050.includes("add column if not exists status text not null default 'draft'"));
    assert.ok(sig1050.includes("check (status in ('draft', 'in_review', 'published', 'rejected', 'archived'))"));
  });

  it("backfills published from published_at and drops the auto-publish default", () => {
    const backfill = sig1050.indexOf("set status = 'published' where published_at is not null");
    const dropDefault = sig1050.indexOf("alter column published_at drop default");
    assert.ok(backfill !== -1, "missing status backfill");
    assert.ok(dropDefault !== -1, "missing drop default");
    assert.ok(backfill < dropDefault, "backfill must precede dropping the published_at default");
  });

  it("adds the tier, price, currency, author, and review-note columns with checks", () => {
    assert.ok(sig1050.includes("add column if not exists access_tier text not null default 'free'"));
    assert.ok(sig1050.includes("check (access_tier in ('free', 'premium', 'paid'))"));
    assert.ok(sig1050.includes("add column if not exists price_cents integer"));
    assert.ok(sig1050.includes("check ((access_tier = 'paid') = (price_cents is not null))"));
    assert.ok(sig1050.includes("add column if not exists currency text not null default 'BRL'"));
    assert.ok(sig1050.includes("check (currency = 'BRL')"));
    assert.ok(sig1050.includes("add column if not exists author_display_name text"));
    assert.ok(sig1050.includes("review_note is null or char_length(review_note) <= 500"));
  });

  it("keeps the published policy on status and no client write policies", () => {
    assert.ok(sig1050.includes('"courses_select_published"'), "missing policy");
    assert.ok(sig1050.includes("for select to anon, authenticated"), "policy must cover anon + authenticated");
    assert.ok(sig1050.includes("using (status = 'published')"), "policy must use status");
    const lines1050 = sig1050.split("\n").map((line) => line.trim());
    const writes = lines1050.filter(
      (line) => /on public\.courses$/.test(line) && /for (insert|update|delete|all)/.test(line),
    );
    assert.deepEqual(writes, [], "no client write policy on courses");
  });

  it("replaces the published index with a status partial index", () => {
    assert.ok(sig1050.includes("courses_status_published_idx"), "missing status index");
    assert.ok(sig1050.includes("where status = 'published'"), "index must filter on status");
  });

  it("syncs published_at from status in a trigger", () => {
    assert.ok(sig1050.includes("courses_sync_published_at"), "missing trigger");
    assert.ok(sig1050.includes("set search_path = ''"), "function must pin the search path");
    assert.ok(sig1050.includes("new.status = 'published'"), "trigger must stamp on publish");
  });
});

describe("sig-1061 role management RPCs migration", () => {
  const sig1061 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021130000_role_management_rpcs.sql"),
    "utf8",
  );

  for (const [name, namedArgs, shortArgs] of [
    ["public.set_user_role", "(p_user_id uuid, p_new_role text, p_changed_by uuid, p_reason text)", "(uuid, text, uuid, text)"],
    ["public.admin_list_users", "(p_search text, p_role text, p_limit int, p_offset int)", "(text, text, int, int)"],
    ["public.admin_count_users", "(p_search text, p_role text)", "(text, text)"],
  ]) {
    const fn = `${name}${shortArgs}`;
    it(`defines ${fn} as security definer with an empty search_path`, () => {
      assert.ok(sig1061.includes(`create or replace function ${name}${namedArgs}`), `missing function ${fn}`);
      assert.ok(/security definer/.test(sig1061));
      assert.ok(/set search_path = ''/.test(sig1061));
    });

    it(`grants ${fn} to service_role only`, () => {
      assert.ok(
        sig1061.includes(`revoke execute on function ${fn} from public, anon, authenticated`),
        `missing revoke for ${fn}`,
      );
      assert.ok(
        sig1061.includes(`grant execute on function ${fn} to service_role`),
        `missing service_role grant for ${fn}`,
      );
    });
  }

  it("counts unpaged matches with the same filters via admin_count_users", () => {
    assert.ok(sig1061.includes("create or replace function public.admin_count_users(p_search text, p_role text)"));
    assert.ok(sig1061.includes("returns bigint"));
    assert.ok(sig1061.includes("revoke execute on function public.admin_count_users(text, text) from public, anon, authenticated"));
    assert.ok(sig1061.includes("grant execute on function public.admin_count_users(text, text) to service_role"));
  });

  it("guards set_user_role against bad input, self-demotion, no-ops and last-admin loss", () => {
    for (const code of ["invalid_role", "invalid_reason", "not_found", "own_role", "unchanged", "last_admin"]) {
      assert.ok(sig1061.includes(`raise exception '${code}'`), `missing ${code} guard`);
    }
  });

  it("serializes set_user_role with an advisory lock and a locked profile row", () => {
    assert.ok(sig1061.includes("pg_advisory_xact_lock(hashtext('set_user_role'))"), "missing advisory lock");
    assert.ok(sig1061.includes("for update"), "missing FOR UPDATE row lock");
  });

  it("writes role_source = 'manual' and the role_changes audit row on success", () => {
    assert.ok(sig1061.includes("role_source = 'manual'"), "must mark manual roles");
    assert.ok(sig1061.includes("insert into public.role_changes"), "must audit the change");
  });

  it("lists users from auth.users with a bounded page and a total count", () => {
    assert.ok(sig1061.includes("join public.profiles"), "must join profiles for roles");
    assert.ok(sig1061.includes("strpos(lower("), "search must be a case-insensitive substring without LIKE wildcards");
    assert.ok(sig1061.includes("select count(*) into v_total"), "must count the full filtered set, not the page window");
    assert.ok(sig1061.includes("least(greatest("), "p_limit must be clamped");
  });
});

describe("sig-1051 billing tables migration", () => {
  const sig1051 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021280000_billing_tables.sql"),
    "utf8",
  );

  it("creates the three tables with RLS enabled", () => {
    for (const table of ["subscriptions", "course_purchases", "payment_events"]) {
      assert.ok(sig1051.includes(`create table if not exists public.${table}`), `missing table ${table}`);
      assert.ok(sig1051.includes(`alter table public.${table} enable row level security`), `missing RLS on ${table}`);
    }
  });

  it("gives subscriptions and course_purchases an own-row select and no client write policy", () => {
    assert.ok(sig1051.includes('"subscriptions_select_own"'), "missing subscriptions select policy");
    assert.ok(sig1051.includes('"course_purchases_select_own"'), "missing course_purchases select policy");
    assert.ok(sig1051.includes("grant select on public.subscriptions to authenticated"));
    assert.ok(sig1051.includes("grant select on public.course_purchases to authenticated"));
    const lines1051 = sig1051.split("\n").map((line) => line.trim());
    for (const table of ["subscriptions", "course_purchases"]) {
      const writes = lines1051.filter(
        (line) => new RegExp(`on public\\.${table}$`).test(line) && /for (insert|update|delete|all)/.test(line),
      );
      assert.deepEqual(writes, [], `client write policy on ${table}`);
    }
  });

  it("keeps payment_events deny-all like course_admins", () => {
    assert.ok(sig1051.includes("revoke all on table public.payment_events from anon, authenticated"));
    assert.ok(sig1051.includes('"payment_events_no_client_access"'), "missing deny-all policy");
    assert.ok(sig1051.includes("using (false)"), "deny-all policy must use (false)");
  });

  it("enforces the paid-purchase uniqueness rules", () => {
    assert.ok(sig1051.includes("on public.course_purchases (provider, provider_payment_id)"), "missing provider payment unique");
    assert.ok(sig1051.includes("on public.subscriptions (provider, provider_subscription_id)"), "missing provider subscription unique");
    assert.ok(
      sig1051.includes("on public.course_purchases (user_id, course_id) where status = 'paid'"),
      "missing partial unique on paid purchases",
    );
  });
});

describe("sig-1052 course content gate migration", () => {
  const sig1052 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021290000_course_content_gate.sql"),
    "utf8",
  );

  it("adds the outline column and backfills it from chapters", () => {
    assert.ok(sig1052.includes("add column if not exists outline jsonb not null"), "missing outline column");
    assert.ok(sig1052.includes("private.course_outline(chapters)"), "missing outline backfill");
  });

  it("defines the outline helper as immutable with an empty search_path", () => {
    assert.ok(sig1052.includes("create or replace function private.course_outline(chapters jsonb)"));
    assert.ok(sig1052.includes("returns jsonb"));
    assert.ok(/immutable/.test(sig1052));
    assert.ok(/set search_path = ''/.test(sig1052));
    assert.ok(sig1052.includes("variation -> 'id'"), "helper must keep variation ids");
    assert.ok(!/variation -> 'pgn'/.test(sig1052), "helper must drop the pgn payload");
  });

  it("creates course_content with RLS on, a select grant, and no write policy", () => {
    assert.ok(sig1052.includes("create table if not exists public.course_content"), "missing table");
    assert.ok(sig1052.includes("alter table public.course_content enable row level security"), "missing RLS");
    assert.ok(sig1052.includes("grant select on public.course_content to anon, authenticated"), "missing grant");
    assert.ok(sig1052.includes('"course_content_select"'), "missing select policy");
    assert.ok(sig1052.includes("using (public.can_access_course(course_id))"), "policy must call the gate");
    const lines = sig1052.split("\n").map((line) => line.trim());
    const writes = lines.filter(
      (line) => /on public\.course_content$/.test(line) && /for (insert|update|delete|all)/.test(line),
    );
    assert.deepEqual(writes, [], "no client write policy on course_content");
  });

  it("keeps outline and content in sync with a chapters trigger", () => {
    assert.ok(sig1052.includes("courses_sync_content"), "missing sync trigger");
    assert.ok(sig1052.includes("after insert or update of chapters on public.courses"), "trigger must fire on chapters writes");
  });

  it("defines can_access_course as security definer with an empty search_path", () => {
    assert.ok(sig1052.includes("create or replace function public.can_access_course(p_course_id uuid)"));
    assert.ok(/security definer/.test(sig1052));
    assert.ok(/set search_path = ''/.test(sig1052));
    assert.ok(
      sig1052.includes("grant execute on function public.can_access_course(uuid) to anon, authenticated"),
      "function must be executable by clients",
    );
    assert.ok(sig1052.includes("status = 'paid'"), "purchase path must check the paid status");
    assert.ok(sig1052.includes("current_period_end > now()"), "subscription path must check the period end");
  });

  it("fails the owner clause closed on NULL created_by", () => {
    assert.ok(
      sig1052.includes("c.created_by = (select auth.uid())"),
      "owner clause must use plain = so NULL owners grant nothing",
    );
    assert.ok(
      !sig1052.includes("created_by is not distinct from"),
      "IS NOT DISTINCT FROM matches NULL/NULL and must not be used",
    );
  });

  it("syncs content with a SECURITY DEFINER trigger revoked from clients", () => {
    assert.ok(
      /function public\.courses_sync_content\(\)[\s\S]*?security definer/.test(sig1052),
      "sync trigger must be security definer so private.course_outline works for any writer role",
    );
    assert.ok(
      sig1052.includes("revoke all on function public.courses_sync_content() from public, anon, authenticated"),
      "sync function is trigger-only and must not be directly callable",
    );
  });
});

describe("sig-1052 course enrollments migration", () => {
  const sig1052enroll = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021320000_course_enrollments.sql"),
    "utf8",
  );

  it("creates the table with a per-user-per-course key and open/completion stamps", () => {
    assert.ok(sig1052enroll.includes("create table if not exists public.course_enrollments"), "missing table");
    assert.ok(sig1052enroll.includes("primary key (user_id, course_id)"), "missing composite key");
    assert.ok(sig1052enroll.includes("first_opened_at timestamptz not null default now()"), "missing first-open stamp");
    assert.ok(sig1052enroll.includes("completed_at timestamptz"), "missing completion stamp");
    assert.ok(sig1052enroll.includes("references auth.users (id) on delete cascade"), "user rows must cascade");
    assert.ok(
      sig1052enroll.includes("references public.courses (id) on delete cascade"),
      "deleted courses must drop their rows",
    );
  });

  it("indexes course_id for the per-course counts", () => {
    assert.ok(sig1052enroll.includes("course_enrollments_course_id_idx"), "missing course index");
    assert.ok(sig1052enroll.includes("on public.course_enrollments (course_id)"), "index must cover course_id");
  });

  it("enables RLS with wrapped own-row select, insert, and update policies", () => {
    assert.ok(sig1052enroll.includes("alter table public.course_enrollments enable row level security"), "missing RLS");
    for (const name of [
      "course_enrollments_select_own",
      "course_enrollments_insert_own",
      "course_enrollments_update_own",
    ]) {
      assert.ok(sig1052enroll.includes(`"${name}"`), `missing policy ${name}`);
    }
    const bare = sig1052enroll.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
    assert.ok(sig1052enroll.includes("((select auth.uid()) = user_id)"), "policies must be own-row");
  });

  it("grants reads and writes to authenticated only and keeps history append-only", () => {
    assert.ok(
      sig1052enroll.includes("grant select, insert, update on public.course_enrollments to authenticated"),
      "missing authenticated grant",
    );
    assert.ok(!/to (anon|public|service_role)/.test(sig1052enroll), "no grants beyond authenticated");
    assert.ok(!/on public\.course_enrollments[\s\S]*?for delete/.test(sig1052enroll), "no delete policy on enrollments");
    assert.ok(!/using \(true\)/.test(sig1052enroll), "no cross-user policy allowed");
  });
});

describe("sig-1796 course wishlist migration", () => {
  const sig1796 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261211120000_sig1796_course_wishlist.sql"),
    "utf8",
  );

  it("creates the table with a per-user-per-course key and creation stamp", () => {
    assert.ok(sig1796.includes("create table if not exists public.course_wishlist"), "missing table");
    assert.ok(sig1796.includes("primary key (user_id, course_id)"), "missing composite key");
    assert.ok(sig1796.includes("created_at timestamptz not null default now()"), "missing creation stamp");
    assert.ok(sig1796.includes("references auth.users (id) on delete cascade"), "user rows must cascade");
    assert.ok(
      sig1796.includes("references public.courses (id) on delete cascade"),
      "deleted courses must drop their rows",
    );
  });

  it("indexes course_id and enables RLS with wrapped own-row policies", () => {
    assert.ok(sig1796.includes("course_wishlist_course_id_idx"), "missing course index");
    assert.ok(sig1796.includes("alter table public.course_wishlist enable row level security"), "missing RLS");
    for (const name of [
      "course_wishlist_select_own",
      "course_wishlist_insert_own",
      "course_wishlist_delete_own",
    ]) {
      assert.ok(sig1796.includes(`"${name}"`), `missing policy ${name}`);
    }
    const bare = sig1796.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
    assert.ok(sig1796.includes("((select auth.uid()) = user_id)"), "policies must be own-row");
    assert.ok(!/on public\.course_wishlist[\s\S]*?for update/.test(sig1796), "no update policy on wishlist");
  });

  it("only saves published courses and grants authenticated select/insert/delete only", () => {
    assert.ok(sig1796.includes("c.status = 'published'"), "insert must require a published course");
    assert.ok(
      sig1796.includes("revoke all on public.course_wishlist from public, anon, authenticated"),
      "missing revoke",
    );
    assert.ok(
      sig1796.includes("grant select, insert, delete on public.course_wishlist to authenticated"),
      "missing authenticated grant",
    );
    assert.ok(!/grant[^;]*on public\.course_wishlist to (anon|public|service_role)/.test(sig1796), "no grants beyond authenticated");
    assert.ok(!/using \(true\)/.test(sig1796), "no cross-user policy allowed");
  });
});

describe("sig-1120 courses hide chapters migration", () => {
  const sig1120 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021300000_courses_hide_chapters.sql"),
    "utf8",
  );

  it("replaces the table-level grant with column-level grants excluding chapters", () => {
    assert.ok(sig1120.includes("revoke select on public.courses from anon, authenticated"), "missing revoke");
    const grant = sig1120.match(/grant select \(([^)]+)\) on public\.courses to anon, authenticated/);
    assert.ok(grant, "missing column-level grant");
    const cols = grant![1].split(",").map((col) => col.trim());
    assert.ok(!cols.includes("chapters"), "chapters must be absent from the grant list");
    for (const col of [
      "id", "slug", "title", "summary", "color", "theme", "cover_url", "video_url",
      "published_at", "status", "review_note", "access_tier", "price_cents",
      "currency", "author_display_name", "outline", "created_by", "updated_at",
    ]) {
      assert.ok(cols.includes(col), `grant list must include ${col}`);
    }
  });

  it("sig-1349 grants the catalog fit columns, still without chapters", () => {
    const sig1349 = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261115000000_course_catalog_fields.sql"),
      "utf8",
    );
    const grant = sig1349.match(/grant select \(([^)]+)\)\s+on public\.courses to anon, authenticated/);
    assert.ok(grant, "missing column-level grant");
    const cols = grant![1].split(",").map((col) => col.trim());
    assert.deepEqual(cols, ["level", "elo_min", "elo_max", "language", "duration_minutes"]);
  });

  it("leaves the row policies and write closure untouched", () => {
    assert.ok(!/for (insert|update|delete)/.test(sig1120), "no write clauses in the grant migration");
  });
});

describe("sig-1062 accept_coach_invite migration", () => {
  const sig1062 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261021140000_accept_coach_invite.sql"),
    "utf8",
  );

  it("defines a locked, security-definer function with an empty search_path", () => {
    assert.ok(sig1062.includes("create or replace function public.accept_coach_invite(p_token_hash text, p_email text, p_user_id uuid)"));
    assert.ok(sig1062.includes("returns jsonb"));
    assert.ok(/security definer/.test(sig1062));
    assert.ok(/set search_path = ''/.test(sig1062));
    assert.ok(sig1062.includes("for update"), "invite row must be locked before guards");
  });

  it("enforces the guard chain in order", () => {
    for (const code of [
      "invalid",
      "not_found",
      "expired",
      "revoked",
      "consumed",
      "email_mismatch",
      "role_unchanged",
      "accepted",
    ]) {
      assert.ok(sig1062.includes(`'${code}'`), `missing guard code ${code}`);
    }
    const order = ["invalid", "not_found", "expired", "revoked", "consumed", "email_mismatch", "role_unchanged", "accepted"];
    const positions = order.map((code) => sig1062.indexOf(`'${code}'`));
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, "guards out of order");
  });

  it("promotes student to coach with a manual stamp and an audit row", () => {
    assert.ok(sig1062.includes("set role = 'coach', role_source = 'manual'"));
    assert.ok(sig1062.includes("insert into public.role_changes"));
    assert.ok(sig1062.includes("'coach invite accepted'"));
    assert.ok(sig1062.includes("accepted_at = now()"), "invite must be marked consumed");
  });

  it("grants execute only to the service role", () => {
    assert.ok(
      sig1062.includes("grant execute on function public.accept_coach_invite(text, text, uuid) to service_role"),
      "missing service_role grant",
    );
    assert.ok(
      sig1062.includes("revoke all on function public.accept_coach_invite(text, text, uuid)"),
      "missing revoke-all",
    );
    assert.ok(
      !/grant execute on function public\.accept_coach_invite\([^)]*\) to (authenticated|anon|public)/.test(sig1062),
      "function must not be granted to clients",
    );
  });
});

describe("sig-1275 my_game_positions migration", () => {
  const sig1275 = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261110000000_my_game_positions.sql"),
    "utf8",
  );

  it("enables RLS with an own-games select policy and no client write policy", () => {
    assert.ok(sig1275.includes("alter table public.my_game_positions enable row level security"));
    assert.ok(sig1275.includes('"my_game_positions_select_own"'));
    assert.ok(/g\.user_id = \(select auth\.uid\(\)\)/.test(sig1275), "select policy scoped to the owner");
    assert.ok(
      !/for (insert|update|delete|all)/.test(sig1275.replace(/--.*$/gm, "")),
      "no client write policy: writes are server-only",
    );
    assert.ok(sig1275.includes("grant select on public.my_game_positions to authenticated"));
    assert.ok(!/grant[^;]*(insert|update|delete)[^;]*my_game_positions/i.test(sig1275), "no client write grants");
  });

  it("wraps every auth check as a select subquery", () => {
    const bare = sig1275.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, `found ${bare.length} unwrapped auth checks`);
  });

  it("uses (game_id, ply) primary key, cascade delete, zkey index and unindexed tracking", () => {
    assert.ok(sig1275.includes("references public.my_games (id) on delete cascade"));
    assert.ok(sig1275.includes("primary key (game_id, ply)"));
    assert.ok(sig1275.includes("my_game_positions_zkey_idx"));
    assert.ok(sig1275.includes("add column if not exists indexed_at timestamptz"));
    assert.ok(sig1275.includes("where indexed_at is null"));
  });

  it("locks the search function to authenticated callers", () => {
    assert.ok(sig1275.includes("security invoker"));
    assert.ok(sig1275.includes("from public, anon"));
    assert.ok(sig1275.includes("to authenticated"));
  });
});

describe("SIG-1416 personal Library quotas", () => {
  const migration = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261120000100_library_limits_10x25000.sql"),
    "utf8",
  );

  it("updates the insert-only database quota without changing existing databases", () => {
    assert.match(migration, /create or replace function public\.check_personal_database_quota\(\)\s+returns trigger\s+language plpgsql\s+security invoker\s+set search_path = ''/);
    assert.match(migration, /if owned >= 10 then\s+raise exception using\s+errcode = 'P0001',\s+message = 'quota_databases'/);
    assert.doesNotMatch(migration, /(?:create|drop) trigger/i);
    assert.doesNotMatch(migration, /delete from public\.game_databases/i);
  });

  it("shares the 25,000-game cap and preserves the swap contract", () => {
    assert.match(migration, /create or replace function public\.max_games_per_database\(\)[\s\S]*?select 25000;/);
    assert.match(migration, /create or replace function public\.swap_database_games\(p_database_id uuid\)\s+returns integer\s+language plpgsql\s+security invoker\s+set search_path = ''/);
    assert.match(migration, /if pending_count > public\.max_games_per_database\(\) then\s+raise exception using\s+errcode = 'P0001',\s+message = 'quota_games'/);
    assert.match(migration, /grant execute on function public\.swap_database_games\(uuid\) to authenticated;/);
    assert.doesNotMatch(migration, /to (anon|public|service_role)/);
  });
});

it("enforces the ten-database quota on all owned rows and ownership or kind changes", () => {
  const migration = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261120000200_owned_database_quota.sql"),
    "utf8",
  );
  assert.match(migration, /security invoker\s+set search_path = ''/);
  assert.match(migration, /if tg_op = 'UPDATE' and old\.user_id is distinct from new\.user_id then\s+previous_lock := pg_catalog\.hashtextextended\(old\.user_id::text, 0\);/);
  assert.match(migration, /pg_advisory_xact_lock\(least\(previous_lock, current_lock\)\);\s+perform pg_catalog\.pg_advisory_xact_lock\(greatest\(previous_lock, current_lock\)\);/);
  assert.match(migration, /if tg_op = 'INSERT' then\s+select count\(\*\) into owned\s+from public\.game_databases\s+where user_id = new\.user_id;\s+else\s+select count\(\*\) into owned\s+from public\.game_databases\s+where user_id = new\.user_id and id <> new\.id;/);
  assert.match(migration, /if owned >= 10 then\s+raise exception using\s+errcode = 'P0001',\s+message = 'quota_databases'/);
  assert.match(migration, /before insert or update of kind, user_id on public\.game_databases\s+for each row execute function public\.check_personal_database_quota\(\);/);
});

describe("SIG-1483 Ask the Master conversations", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261124010000_ask_master_conversations.sql"),
    "utf8",
  );
  const owner = String.raw`\(user_id = \(select auth\.uid\(\)\)\)`;

  it("limits conversation operations to the owner and anonymous grants to the probe column", () => {
    assert.match(sql, new RegExp(`for select to authenticated using ${owner}`));
    assert.match(sql, new RegExp(`for insert to authenticated with check ${owner}`));
    assert.match(sql, new RegExp(`for update to authenticated using ${owner}\\s+with check ${owner}`));
    assert.match(sql, new RegExp(`for delete to authenticated using ${owner}`));
    assert.deepEqual(sql.match(/grant [^;]* to anon;/g), [
      "grant select (id) on public.ask_master_conversations to anon;",
    ]);
  });

  it("appends turns atomically using the session's row policies", () => {
    assert.match(sql, /security invoker\s+set search_path = ''/);
    assert.match(sql, /values\s+\(p_id, \(select auth\.uid\(\)\)/);
    assert.match(sql, /on conflict \(id\) do update\s+set messages = conversation\.messages \|\| excluded\.messages/);
    assert.match(sql, /revoke all on function public\.save_ask_master_conversation_turn[^;]+from public, anon, authenticated, service_role;/);
    assert.match(sql, /grant execute on function public\.save_ask_master_conversation_turn[^;]+to authenticated;/);
  });
});

describe("SIG-1725 Ask the Master split turn saves and quota refund", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261209172500_sig1725_ask_master_history.sql"),
    "utf8",
  );

  it("saves question and answer through owner-scoped invoker functions", () => {
    assert.match(sql, /create function public\.save_ask_master_question\(/);
    assert.match(sql, /create function public\.save_ask_master_answer\(/);
    assert.equal((sql.match(/security invoker\s+set search_path = ''/g) ?? []).length, 2);
    assert.match(sql, /revoke all on function public\.save_ask_master_question[^;]+from public, anon, authenticated, service_role;/);
    assert.match(sql, /grant execute on function public\.save_ask_master_question[^;]+to authenticated;/);
    assert.match(sql, /revoke all on function public\.save_ask_master_answer[^;]+from public, anon, authenticated, service_role;/);
    assert.match(sql, /grant execute on function public\.save_ask_master_answer[^;]+to authenticated;/);
    // The answer appends only while the conversation ends with its question.
    assert.match(sql, /conversation\.messages -> -1 ->> 'role' = 'user'\s+and conversation\.messages -> -1 ->> 'text' = p_question/);
    assert.match(sql, /return found;/);
  });

  it("refunds quota through a service-role-only definer function with a fixed search_path", () => {
    assert.match(sql, /create function public\.refund_ask_master_question\(p_user_id uuid, p_day date\)/);
    assert.match(sql, /security definer\s+set search_path = ''/);
    assert.match(sql, /for update;/);
    assert.match(sql, /revoke all on function public\.refund_ask_master_question[^;]+from public, anon, authenticated, service_role;/);
    assert.match(sql, /grant execute on function public\.refund_ask_master_question\(uuid, date\) to service_role;/);
    assert.doesNotMatch(sql, /grant execute on function public\.refund_ask_master_question[^;]+to authenticated;/);
  });
});

describe("SIG-1635 course move progress", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261204130000_course_move_progress.sql"),
    "utf8",
  );
  const owner = String.raw`\(user_id = \(select auth\.uid\(\)\)\)`;

  it("restricts every operation to the signed-in row owner", () => {
    assert.match(sql, /alter table public\.course_move_progress enable row level security/);
    assert.match(sql, new RegExp(`for select to authenticated using ${owner};`));
    assert.match(sql, new RegExp(`for insert to authenticated with check ${owner};`));
    assert.match(sql, new RegExp(`for update to authenticated using ${owner}\\s+with check ${owner};`));
    assert.match(sql, new RegExp(`for delete to authenticated using ${owner};`));
    assert.match(sql, /revoke all on public\.course_move_progress from public, anon, authenticated/);
    assert.deepEqual(sql.match(/grant [^;]+;/g), [
      "grant select, insert, update, delete on public.course_move_progress to authenticated;",
    ]);
  });

  it("scopes the JSON document to a user and course and caps its size", () => {
    assert.match(sql, /primary key \(user_id, course_key\)/);
    assert.match(sql, /references auth\.users \(id\) on delete cascade/);
    assert.match(sql, /constraint course_move_progress_data_size check \(\s*jsonb_typeof\(data\) = 'object' and octet_length\(data::text\) <= 1048576/);
  });
});

describe("SIG-1687 course study events", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261206120000_course_study_events.sql"),
    "utf8",
  );

  it("stores one append-only attempt per move with checked mode and mistakes", () => {
    assert.match(sql, /id bigint generated always as identity primary key/);
    assert.match(sql, /user_id uuid not null references auth\.users \(id\) on delete cascade/);
    assert.match(sql, /course_id uuid not null references public\.courses \(id\) on delete cascade/);
    assert.match(sql, /variation_id text not null/);
    assert.match(sql, /move_key text not null/);
    assert.match(sql, /mode text not null check \(mode in \('learn', 'train', 'review'\)\)/);
    assert.match(sql, /mistakes smallint not null check \(mistakes >= 0\)/);
    assert.match(sql, /created_at timestamptz not null default now\(\)/);
    assert.match(sql, /on public\.course_study_events \(course_id, created_at\)/);
    assert.match(sql, /on public\.course_study_events \(user_id, created_at\)/);
  });

  it("lets students only insert their own events and read nobody's", () => {
    assert.match(sql, /alter table public\.course_study_events enable row level security/);
    assert.match(
      sql,
      /create policy "course_study_events_insert_own" on public\.course_study_events\s+for insert to authenticated with check \(\s+user_id = \(select auth\.uid\(\)\)[\s\S]*?and public\.can_access_course\(course_id\)\s+\);/,
    );
    assert.deepEqual(
      sql.split("\n").filter((line) => /for (select|update|delete)/.test(line)),
      [],
      "no read/update/delete policy for study events",
    );
    assert.match(sql, /revoke all on public\.course_study_events from public, anon, authenticated;/);
    assert.deepEqual(sql.match(/^grant [^;]+;/gm), [
      "grant insert on public.course_study_events to authenticated;",
      "grant usage on sequence public.course_study_events_id_seq to authenticated;",
    ]);
  });
});

describe("SIG-1653 course collaborators", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261204230000_course_collaborators.sql"),
    "utf8",
  );

  it("enables RLS and keeps client writes closed on every team table", () => {
    for (const table of ["course_members", "course_activity", "course_beta_feedback"]) {
      assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
      assert.match(sql, new RegExp(`revoke all on public\\.${table} from public, anon, authenticated`));
      assert.match(sql, new RegExp(`grant select on public\\.${table} to authenticated;`));
    }
    assert.deepEqual(
      sql.split("\n").filter((line) => /for (insert|update|delete)/.test(line)),
      [],
      "team tables are written by the service role only",
    );
    assert.doesNotMatch(sql, /grant (insert|update|delete)/);
  });

  it("limits memberships to own rows, the owner and admins; the log to the team", () => {
    assert.match(sql, /create policy course_members_select on public\.course_members\s+for select to authenticated\s+using \(\s+user_id = \(select auth\.uid\(\)\)\s+or public\.is_course_owner\(course_id\)/);
    assert.match(sql, /create policy course_activity_select on public\.course_activity\s+for select to authenticated\s+using \(public\.can_view_course_team\(course_id\)\)/);
    assert.match(sql, /using \(user_id = \(select auth\.uid\(\)\) or public\.can_view_course_team\(course_id\)\)/);
  });

  it("keeps definer helpers pinned and wraps every auth check", () => {
    const definers = sql.match(/security definer\s+set search_path = ''/g) ?? [];
    assert.equal(definers.length, (sql.match(/security definer/g) ?? []).length);
    const bare = sql.match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, "unwrapped auth.uid()");
    assert.match(sql, /revoke all on function public\.course_find_user_by_email\(text\) from public, anon, authenticated;/);
    assert.match(sql, /grant execute on function public\.course_find_user_by_email\(text\) to service_role;/);
  });

  it("grants members read access to their course and its gated content", () => {
    assert.match(sql, /create policy courses_select_members on public\.courses\s+for select to authenticated/);
    assert.match(sql, /m\.role = 'coauthor'\s+or \(\s+m\.role = 'beta'\s+and \(c\.status in \('draft', 'in_review', 'rejected'\) or c\.beta_keep_access\)/);
  });

  it("does not let beta testers rate: can_rate_course is untouched and needs published", () => {
    assert.doesNotMatch(sql, /can_rate_course/);
    const ratings = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261204190000_course_ratings_and_stats.sql"),
      "utf8",
    );
    assert.match(ratings, /c\.id = p_course_id and c\.status = 'published'/);
  });
});

describe("sig-1655 admin course dashboard migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261204220000_admin_course_dashboard.sql"),
    "utf8",
  );

  for (const name of ["admin_course_students", "admin_course_purchases"]) {
    it(`public.${name} is security definer, pinned, and service_role only`, () => {
      assert.ok(sql.includes(`create or replace function public.${name}(p_course_id uuid)`), `missing ${name}`);
      assert.ok(sql.includes(`revoke execute on function public.${name}(uuid) from public, anon, authenticated`));
      assert.ok(sql.includes(`grant execute on function public.${name}(uuid) to service_role`));
      assert.ok(!new RegExp(`grant execute on function public\\.${name}\\(uuid\\) to (public|anon|authenticated)`).test(sql));
    });
  }

  it("keeps every function security definer with an empty search_path and opens no RLS", () => {
    assert.equal((sql.match(/security definer/g) ?? []).length, 2);
    assert.equal((sql.match(/set search_path = ''/g) ?? []).length, 2);
    assert.ok(!/create policy|alter table|grant select/i.test(sql));
  });
});

describe("SIG-1688 admin course study milestones migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261207120000_admin_course_study_milestones.sql"),
    "utf8",
  );

  it("public.admin_course_study_milestones is security definer, pinned, and service_role only", () => {
    assert.ok(sql.includes("create or replace function public.admin_course_study_milestones(p_course_id uuid)"));
    assert.ok(sql.includes("revoke execute on function public.admin_course_study_milestones(uuid) from public, anon, authenticated"));
    assert.ok(sql.includes("grant execute on function public.admin_course_study_milestones(uuid) to service_role"));
    assert.ok(!/grant execute on function public\.admin_course_study_milestones\(uuid\) to (public|anon|authenticated)/.test(sql));
    assert.equal((sql.match(/security definer/g) ?? []).length, 1);
    assert.equal((sql.match(/set search_path = ''/g) ?? []).length, 1);
  });

  it("derives the earliest train and review per student in the course and opens no RLS", () => {
    assert.match(sql, /min\(e\.created_at\) filter \(where e\.mode = 'train'\) as first_train_at/);
    assert.match(sql, /min\(e\.created_at\) filter \(where e\.mode = 'review'\) as first_review_at/);
    assert.match(sql, /from public\.course_study_events e\s+where e\.course_id = p_course_id\s+group by e\.user_id/);
    assert.match(sql, /returns table \(\s+user_id uuid,\s+first_train_at timestamptz,\s+first_review_at timestamptz\s+\)/);
    assert.match(sql, /language sql\s+stable\s+security definer\s+set search_path = ''/);
    assert.ok(!/create policy|alter table|grant select/i.test(sql), "milestones must not open client reads on course_study_events");
  });
});

describe("SIG-1648 course community migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261204270000_course_community.sql"),
    "utf8",
  );

  it("enables RLS on every community table and opens no anon grants beyond probe columns", () => {
    for (const table of ["course_comments", "course_comment_reports", "course_leaderboard_members"]) {
      assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
    }
    assert.match(sql, /revoke all on public\.course_comments, public\.course_comment_reports from public, anon, authenticated/);
    assert.match(sql, /revoke all on public\.course_leaderboard_members from public, anon, authenticated/);
    const anon = sql.split("\n").filter((line) => /grant .* to anon;/.test(line));
    assert.deepEqual(anon.map((line) => line.trim()), [
      "grant select (id) on public.course_comments to anon;",
      "grant select (comment_id) on public.course_comment_reports to anon;",
      "grant select (user_id) on public.course_leaderboard_members to anon;",
    ]);
  });

  it("keeps hidden and is_private out of client write grants", () => {
    assert.match(sql, /grant insert \(course_id, variation_id, body, is_private\) on public\.course_comments to authenticated;/);
    assert.match(sql, /grant update \(body\) on public\.course_comments to authenticated;/);
    assert.doesNotMatch(sql, /grant update \([^)]*hidden/);
  });

  it("hides private notes from everyone but the writer, and hidden comments from non-admins", () => {
    const policy = sql.match(/create policy course_comments_select[\s\S]*?\n  \);/)?.[0] ?? "";
    assert.match(policy, /not hidden and user_id = \(select auth\.uid\(\)\)/);
    assert.match(policy, /not hidden and not is_private and public\.can_access_course\(course_id\)/);
    assert.match(policy, /not is_private\s+and exists \(\s+select 1 from public\.profiles p/);
  });

  it("gates inserts on access and a real line, and reports on visible public comments", () => {
    assert.match(sql, /public\.can_access_course\(course_id\)\s+and public\.course_has_line\(course_id, variation_id\)/);
    assert.match(sql, /not c\.is_private and c\.user_id <> \(select auth\.uid\(\)\)/);
  });

  it("applies the 3-student threshold and caps per-student mistakes in the missed-moves aggregate", () => {
    const fn = sql.match(/create function public\.course_missed_moves[\s\S]*?\$\$;/)?.[0] ?? "";
    assert.match(fn, /having count\(\*\) >= 3/);
    assert.match(fn, /json_int\(p\.data -> 'moves' -> mk -> 'mistakeCount', 50\)/);
    assert.match(fn, /public\.can_access_course\(p_course_id\)/);
    assert.match(fn, /returns table \(move_key text, students integer, mistakes bigint\)/);
    assert.doesNotMatch(fn, /returns table[^)]*user/);
  });

  it("makes the leaderboard opt-in and pseudonymous", () => {
    const fn = sql.match(/create function public\.course_leaderboard[\s\S]*?\$\$;/)?.[0] ?? "";
    assert.match(fn, /join public\.course_leaderboard_members lm on lm\.user_id = p\.user_id/);
    assert.match(fn, /returns table \(place bigint, nickname text, points bigint, mine boolean\)/);
    assert.match(sql, /grant insert \(nickname\) on public\.course_leaderboard_members to authenticated;/);
    assert.doesNotMatch(sql, /insert into public\.course_leaderboard_members/);
  });

  it("pins every definer function, wraps auth.uid(), and locks functions to authenticated", () => {
    const definers = sql.match(/security definer\s+set search_path = ''/g) ?? [];
    assert.equal(definers.length, (sql.match(/security definer/g) ?? []).length);
    const bare = sql.replaceAll("default auth.uid()", "").match(/(?<![\w(])auth\.uid\(\)(?!\))/g) ?? [];
    assert.equal(bare.length, 0, "unwrapped auth.uid()");
    assert.doesNotMatch(sql, /grant execute on function [^;]* to (public|anon)/);
    assert.match(sql, /notify pgrst, 'reload schema'/);
  });
});

describe("SIG-1660 course comment moderation rules migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261204280000_course_comment_rules.sql"),
    "utf8",
  );

  it("adds hidden_reason and updates moderate_course_comment to record admin reason", () => {
    assert.match(sql, /add column hidden_reason text check \(hidden_reason in \('admin', 'reports', 'model'\)\)/);
    assert.match(sql, /create or replace function public\.moderate_course_comment/);
    assert.match(sql, /hidden_reason = case when p_hidden then 'admin' else null end/);
  });

  it("pins every definer function, revokes private helpers, and uses new.user_id for rate limiting", () => {
    const definers = sql.match(/security definer\s+set search_path = ''/g) ?? [];
    assert.equal(definers.length, (sql.match(/security definer/g) ?? []).length);
    assert.match(sql, /where c\.user_id = new\.user_id/);
    assert.match(sql, /revoke all on function[\s\S]*?from public, anon, authenticated;/);
    assert.doesNotMatch(sql, /grant execute on function [^;]* to (public|anon)/);
    assert.match(sql, /notify pgrst, 'reload schema'/);
  });
});

describe("SIG-1662 course comment model moderation migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261204290000_course_comment_model_moderation.sql"),
    "utf8",
  );

  it("adds moderation columns and removes direct authenticated inserts", () => {
    assert.match(sql, /add column moderation_label text/);
    assert.match(sql, /moderation_score real/);
    assert.match(sql, /moderation_model text/);
    assert.match(sql, /needs_review boolean not null default false/);
    assert.match(sql, /revoke select, insert on public\.course_comments from authenticated/);
    assert.match(sql, /drop policy if exists course_comments_insert on public\.course_comments/);
  });

  it("keeps moderation_* and needs_review out of authenticated select grants", () => {
    const grant = sql.match(/grant select \([^)]*\) on public\.course_comments to authenticated;/)?.[0] ?? "";
    assert.ok(grant.length > 0);
    assert.doesNotMatch(grant, /moderation_/);
    assert.doesNotMatch(grant, /needs_review/);
  });

  it("lets authors see their own model-hidden comments only and exposes held in course_comments_list", () => {
    const policy = sql.match(/create policy course_comments_select[\s\S]*?\n  \);/)?.[0] ?? "";
    assert.match(policy, /user_id = \(select auth\.uid\(\)\) and \(not hidden or hidden_reason = 'model'\)/);
    const fn = sql.match(/create function public\.course_comments_list[\s\S]*?\$\$;/)?.[0] ?? "";
    assert.doesNotMatch(fn, /security definer/i);
    assert.match(fn, /set search_path = ''/);
    assert.match(fn, /held boolean/);
    assert.match(sql, /notify pgrst, 'reload schema'/);
  });
});

describe("SIG-1665 public display name migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261204300000_public_display_name.sql"),
    "utf8",
  );

  it("creates public_profiles with RLS, own-row select only, and no authenticated write grants", () => {
    assert.match(sql, /create table public\.public_profiles/);
    assert.match(sql, /alter table public\.public_profiles enable row level security/);
    assert.match(sql, /for select to authenticated using \(user_id = \(select auth\.uid\(\)\)\)/);
    assert.doesNotMatch(sql, /grant (insert|update|delete)[^;]*on public\.public_profiles to authenticated/);
    assert.match(sql, /grant select \(user_id\) on public\.public_profiles to anon/);
  });

  it("migrates leaderboard nicknames, drops nickname column, and gates leaderboard join on public_profiles", () => {
    assert.match(sql, /insert into public\.public_profiles \(user_id, display_name\)/);
    assert.match(sql, /alter table public\.course_leaderboard_members drop column nickname/);
    assert.match(sql, /join public\.public_profiles pp on pp\.user_id = lm\.user_id/);
    assert.match(sql, /exists \(\s*select 1 from public\.public_profiles pp/);
  });

  it("replaces course_comments_list as security definer with author_name and revokes user_id select grant", () => {
    const fn = sql.match(/create function public\.course_comments_list[\s\S]*?\$\$;/)?.[0] ?? "";
    assert.match(fn, /security definer\s+set search_path = ''/);
    assert.match(fn, /author_name text/);
    const returnsClause = fn.match(/returns table \([\s\S]*?\)/)?.[0] ?? "";
    assert.ok(returnsClause.length > 0);
    assert.doesNotMatch(returnsClause, /\buser_id\b/);
    const grant = sql.match(/grant select \([^)]*\) on public\.course_comments to authenticated;/)?.[0] ?? "";
    assert.ok(grant.length > 0);
    assert.doesNotMatch(grant, /\buser_id\b/);
    assert.match(sql, /notify pgrst, 'reload schema'/);
  });
});

describe("SIG-1691 course review hash migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261207130000_course_review_hash.sql"),
    "utf8",
  );

  it("adds a nullable review_hash column and opens no RLS surface", () => {
    assert.match(sql, /alter table public\.courses\s+add column if not exists review_hash text;/);
    assert.doesNotMatch(sql, /create policy/);
    assert.match(sql, /notify pgrst, 'reload schema'/);
  });

  it("keeps review_hash out of client grants (column-grant pattern, SIG-1120)", () => {
    assert.match(
      sql,
      /revoke select \(review_hash\), insert \(review_hash\), update \(review_hash\) on public\.courses from anon, authenticated;/,
    );
    assert.doesNotMatch(sql, /grant[^;]*on public\.courses[^;]*review_hash/);
    assert.doesNotMatch(sql, /grant (insert|update|delete)[^;]*on public\.courses to (anon|authenticated)/);
  });
});

describe("SIG-1732 leaderboard real moves migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261209173200_sig1732_leaderboard_real_moves.sql"),
    "utf8",
  );

  it("derives legitimate keys by replaying the line PGN in private helpers", () => {
    assert.match(sql, /create function private\.course_line_move_keys\(pgn text, p_student_color text\)/);
    assert.match(sql, /create function private\.square_is_attacked\(/);
    assert.match(
      sql,
      /revoke all on function private\.square_is_attacked\(text\[\], integer, integer, boolean\),\s*\n?\s*private\.course_line_move_keys\(text, text\)\s*\n?\s*from public, anon, authenticated;/,
    );
    assert.doesNotMatch(sql, /grant execute on function private\./);
    // Every definer in the file pins its search_path.
    const definers = sql.match(/security definer\s+set search_path = ''/g) ?? [];
    assert.equal(definers.length, (sql.match(/security definer/g) ?? []).length);
    assert.ok(definers.length >= 1);
  });

  it("scores only keys that occur in the replayed course lines", () => {
    const fn = sql.match(/create or replace function public\.course_leaderboard[\s\S]*?\$\$;/)?.[0] ?? "";
    assert.match(fn, /returns table \(place bigint, nickname text, points bigint, mine boolean\)/);
    assert.match(fn, /join public\.course_leaderboard_members lm on lm\.user_id = p\.user_id/);
    assert.match(fn, /join public\.public_profiles pp on pp\.user_id = lm\.user_id/);
    assert.match(fn, /private\.course_line_move_keys\(cl\.pgn, cl\.color\)/);
    assert.match(fn, /join valid_keys vk on vk\.line_id = l\.id and vk\.key = mk/);
    // The user's own lines index feeds the join, never the scoring alone.
    assert.match(fn, /jsonb_array_elements_text\(/);
  });

  it("keeps the leaderboard execute grant to authenticated only", () => {
    assert.match(sql, /revoke all on function public\.course_leaderboard\(uuid, text, text\) from public, anon, authenticated;/);
    assert.match(sql, /grant execute on function public\.course_leaderboard\(uuid, text, text\) to authenticated;/);
    assert.doesNotMatch(sql, /grant execute on function [^;]* to (public|anon)/);
    assert.match(sql, /notify pgrst, 'reload schema'/);
  });
});

describe("SIG-1733 per-user quotas migration", () => {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations/20261209173300_sig1733_user_quotas.sql"),
    "utf8",
  );

  it("defines one reusable invoker quota trigger serialized by an advisory lock", () => {
    assert.match(sql, /create function public\.check_user_row_quota\(\)\s+returns trigger\s+language plpgsql\s+security invoker\s+set search_path = ''/);
    assert.match(sql, /pg_catalog\.pg_advisory_xact_lock\(least\(v_previous_lock, v_lock\)\)/);
    assert.match(sql, /if v_owned >= v_cap then\s+raise exception using errcode = 'P0001', message = v_token;/);
    assert.match(sql, /revoke all on function public\.check_user_row_quota\(\) from public, anon, authenticated;/);
    // Upserts that conflict on the primary key update an existing row and
    // must not count against the cap.
    assert.match(sql, /select exists \(select 1 from %I\.%I where %s\)/);
  });

  it("caps every multi-row user-owned table with its typed quota token", () => {
    for (const [table, cap, token, pk] of [
      ["course_move_progress", "1000", "quota_course_move_progress", "user_id,course_key"],
      ["ask_master_conversations", "1000", "quota_ask_master_conversations", "id"],
      ["boards", "1000", "quota_boards", "id"],
      ["course_progress", "10000", "quota_course_progress", "user_id,variation_id"],
      ["player_reports", "100", "quota_player_reports", "user_id,id"],
      ["user_folders", "1000", "quota_user_folders", "id"],
    ] as const) {
      assert.ok(
        sql.includes(`before insert or update of user_id on public.${table}`),
        `${table} quota trigger must fire on insert and ownership changes`,
      );
      assert.ok(
        sql.includes(`execute function public.check_user_row_quota('${cap}', '${token}', '${pk}')`),
        `${table} must cap at ${cap} rows with token ${token}`,
      );
    }
    // One-row-per-user tables (PK on user_id) need no count trigger: the
    // primary key is the row cap and the client writes them by upsert.
    assert.doesNotMatch(sql, /execute function public\.check_user_row_quota\([^)]*'(?:user_settings|repertoire_progress|mistake_exercises)'/);
  });

  it("requires course_move_progress.course_key to name an existing course", () => {
    assert.match(sql, /create function public\.check_course_move_progress_course_key\(\)\s+returns trigger\s+language plpgsql\s+security definer\s+set search_path = ''/);
    assert.match(sql, /v_course_id := new\.course_key::uuid;/);
    assert.match(sql, /when invalid_text_representation then\s+raise exception using errcode = 'P0001', message = 'course_key_unknown';/);
    assert.match(sql, /if not exists \(select 1 from public\.courses where id = v_course_id\) then\s+raise exception using errcode = 'P0001', message = 'course_key_unknown';/);
    assert.match(sql, /before insert or update of course_key on public\.course_move_progress/);
    assert.match(sql, /revoke all on function public\.check_course_move_progress_course_key\(\) from public, anon, authenticated;/);
  });

  it("adds the per-row size caps as grandfathering NOT VALID checks", () => {
    assert.match(sql, /add constraint ask_master_conversations_row_size check \(\s+pg_column_size\(messages\) < 262144/);
    assert.match(sql, /add constraint boards_row_size check \(\s+char_length\(title\) <= 1000\s+and pg_column_size\(current_node_path\) < 262144/);
    assert.match(sql, /add constraint user_settings_text_size check \(/);
    assert.match(sql, /add constraint player_reports_row_size check \(\s+char_length\(name\) <= 500\s+and pg_column_size\(accounts\) < 65536\s+and pg_column_size\(filters\) < 4096/);
    assert.match(sql, /add constraint user_folders_name_size check \(\s+char_length\(name\) <= 500\s+\) not valid;/);
    assert.equal((sql.match(/\) not valid;/g) ?? []).length, 5);
    assert.doesNotMatch(sql, /validate constraint/);
  });

  it("grants no execute to clients beyond the trigger revokes", () => {
    assert.doesNotMatch(sql, /grant execute on function [^;]* to (public|anon|authenticated|service_role)/);
  });
});

describe("SIG-1741 auth.users FK delete actions (all migrations)", () => {
  // Cross-cutting complement to supabase/tests/account_delete_cascades.sql:
  // the SQL test classifies against the live catalog (31 cascade + 5
  // allowlisted SET NULL); this scan keeps the migration text honest so a
  // new `references auth.users` without an explicit action fails fast.
  const migrationsDir = join(dirname(fileURLToPath(import.meta.url)), "../../../supabase/migrations");
  const refs: string[] = [];
  for (const file of readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    for (const match of sql.matchAll(/references\s+auth\.users\s*\(\s*id\s*\)[^\n]*/gi)) {
      refs.push(`${file}: ${match[0].trim()}`);
    }
  }

  it("every FK to auth.users declares cascade or set null on delete", () => {
    const bad = refs.filter((ref) => !/on delete (cascade|set null)/i.test(ref));
    assert.deepEqual(bad, []);
  });

  it("inventories exactly the classified FKs (keep in sync with account_delete_cascades.sql)", () => {
    assert.equal(refs.length, 36);
  });
});

describe("sig-1734 puzzle progress server-owned migration", () => {
  const sig1734 = readFileSync(
    join(
      dirname(fileURLToPath(import.meta.url)),
      "../../../supabase/migrations/20261209173400_sig1734_puzzle_progress_server_owned.sql",
    ),
    "utf8",
  );

  it("revokes direct writes from client roles and restores select only", () => {
    assert.ok(
      sig1734.includes("revoke all on public.puzzle_progress from anon, authenticated"),
      "client roles must lose all table privileges on puzzle_progress",
    );
    assert.ok(
      sig1734.includes("grant select on public.puzzle_progress to authenticated"),
      "authenticated keeps SELECT on puzzle_progress",
    );
    assert.doesNotMatch(sig1734, /grant\s+(insert|update|all)\b[^;]*on public\.puzzle_progress/);
  });

  it("drops the own-row write policies and leaves reads to the select policy", () => {
    assert.ok(
      sig1734.includes('drop policy if exists "puzzle_progress_insert_own" on public.puzzle_progress'),
      "missing insert policy drop",
    );
    assert.ok(
      sig1734.includes('drop policy if exists "puzzle_progress_update_own" on public.puzzle_progress'),
      "missing update policy drop",
    );
    assert.doesNotMatch(sig1734, /create policy/);
  });
});
