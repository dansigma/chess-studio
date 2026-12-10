import assert from "node:assert/strict";
import test from "node:test";
import {
  CHESSCOM_TITLED_CODES,
  buildOptoutSet,
  buildRenamePlan,
  chesscomProfileToRow,
  drainQueue,
  filterOptedOut,
  isOptedOut,
  isProfileFresh,
  lichessUserToRow,
  parseArgs,
  parseRetryAfterSeconds,
  runSeedJob,
  seedLinkedAccounts,
  seedTitledPlayers,
} from "./lib.mjs";
import { main } from "./seed.mjs";

function makeFakeDb({ players = [], queue = [], renames = [], linkedAccounts = [], optouts = [] } = {}) {
  const state = {
    players: new Map(players.map((p) => [`${p.source}:${p.username}`, { ...p }])),
    queue: new Map(queue.map((q) => [`${q.source}:${q.username}`, { ...q }])),
    renames: new Map(renames.map((r) => [`${r.source}:${r.old_username}`, { ...r }])),
    linkedAccounts: linkedAccounts.map((a) => ({ ...a })),
    optouts: optouts.map((o) => ({ ...o })),
    writes: 0,
  };

  return {
    state,
    async fetchOptouts() {
      return state.optouts.map((o) => ({ ...o }));
    },
    async enqueueTitled(rows) {
      state.writes += 1;
      for (const row of rows) {
        const key = `${row.source}:${row.username}`;
        if (!state.queue.has(key)) {
          state.queue.set(key, { ...row, requested_at: "2026-12-01T00:00:00.000Z" });
        }
      }
    },
    async fetchLinkedAccounts() {
      return state.linkedAccounts.map((a) => ({ ...a }));
    },
    async enqueueLinked(rows) {
      state.writes += 1;
      for (const row of rows) {
        const key = `${row.source}:${row.username}`;
        if (!state.queue.has(key)) {
          state.queue.set(key, { ...row, requested_at: "2026-12-01T00:00:00.000Z" });
        }
      }
    },
    async fetchQueueBatch({ source, limit, excludeUsernames }) {
      const out = [];
      for (const row of state.queue.values()) {
        if (row.source !== source) continue;
        if (excludeUsernames.has(`${source}:${row.username}`)) continue;
        out.push({ ...row });
        if (out.length >= limit) break;
      }
      return out;
    },
    async getExistingPlayers(source, usernames) {
      const map = new Map();
      for (const username of usernames) {
        const row = state.players.get(`${source}:${username}`);
        if (row) map.set(username, { ...row });
      }
      return map;
    },
    async upsertPlayer(row) {
      state.writes += 1;
      state.players.set(`${row.source}:${row.username}`, { ...row });
    },
    async upsertPlayers(rows) {
      state.writes += 1;
      for (const row of rows) {
        state.players.set(`${row.source}:${row.username}`, { ...row });
      }
    },
    async markPlayerUnavailable(source, username, fetchedAt) {
      state.writes += 1;
      const key = `${source}:${username}`;
      const existing = state.players.get(key);
      if (existing) {
        state.players.set(key, { ...existing, status: "unavailable", fetched_at: fetchedAt });
      }
    },
    async deleteQueueRows(source, usernames) {
      state.writes += 1;
      for (const username of usernames) {
        state.queue.delete(`${source}:${username}`);
      }
    },
    async findPlayersByPlayerId(source, playerId) {
      const out = [];
      for (const row of state.players.values()) {
        if (row.source === source && row.player_id === playerId) {
          out.push({ ...row });
        }
      }
      return out;
    },
    async applyRenames(renamesToUpsert, repointFromUsernames, currentUsername) {
      state.writes += 1;
      for (const rename of renamesToUpsert) {
        state.renames.set(`${rename.source}:${rename.old_username}`, { ...rename });
      }
      if (repointFromUsernames.length > 0) {
        const repointSet = new Set(repointFromUsernames);
        for (const [key, rename] of state.renames.entries()) {
          if (
            rename.source === "chesscom" &&
            repointSet.has(rename.current_username) &&
            rename.old_username !== currentUsername
          ) {
            state.renames.set(key, { ...rename, current_username: currentUsername });
          }
        }
      }
    },
  };
}

function jsonResponse(body, status = 200, headers = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const lower = name.toLowerCase();
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === lower) return String(v);
        }
        return null;
      },
    },
    async json() {
      return body;
    },
  };
}

test("chesscomProfileToRow maps full profile, missing fields, and country URL", () => {
  const nowIso = "2026-12-01T12:00:00.000Z";
  assert.deepEqual(
    chesscomProfileToRow(
      {
        username: "E_Marra",
        player_id: 48106838,
        name: "Eduardo Marra",
        title: "FM",
        country: "https://api.chess.com/pub/country/br",
        last_online: 1700000000,
        status: "premium",
      },
      "e_marra",
      nowIso,
    ),
    {
      source: "chesscom",
      username: "e_marra",
      display_username: "E_Marra",
      player_id: 48106838,
      name: "Eduardo Marra",
      title: "FM",
      country: "BR",
      status: "active",
      last_online: new Date(1700000000 * 1000).toISOString(),
      fetched_at: nowIso,
    },
  );

  const sparse = chesscomProfileToRow(
    { username: "anon", name: "   ", country: "invalid" },
    "anon",
    nowIso,
  );
  assert.equal(sparse.name, null);
  assert.equal(sparse.title, null);
  assert.equal(sparse.country, null);
  assert.equal(sparse.player_id, null);
  assert.equal(sparse.last_online, null);
});

test("lichessUserToRow maps active, disabled, blank realName, and flag", () => {
  const nowIso = "2026-12-01T12:00:00.000Z";
  assert.deepEqual(
    lichessUserToRow(
      {
        id: "plogrinder",
        username: "PloGrinder",
        title: "FM",
        profile: { realName: "EDUARDO MARRA", flag: "br" },
        seenAt: 1700000000000,
      },
      nowIso,
    ),
    {
      source: "lichess",
      username: "plogrinder",
      display_username: "PloGrinder",
      player_id: null,
      name: "EDUARDO MARRA",
      title: "FM",
      country: "BR",
      status: "active",
      last_online: new Date(1700000000000).toISOString(),
      fetched_at: nowIso,
    },
  );

  const disabled = lichessUserToRow(
    {
      id: "closed_acc",
      username: "closed_acc",
      disabled: true,
      profile: { realName: "   ", flag: "_earth" },
    },
    nowIso,
  );
  assert.equal(disabled.status, "unavailable");
  assert.equal(disabled.name, null);
  assert.equal(disabled.country, null);
});

test("buildRenamePlan detects unavailable old row, ignores active old row", () => {
  const newRow = {
    source: "chesscom",
    username: "new_name",
    player_id: 42,
    status: "active",
  };
  const plan = buildRenamePlan(newRow, [
    { source: "chesscom", username: "old_name", player_id: 42, status: "unavailable", last_online: "2026-10-15T08:00:00.000Z" },
    { source: "chesscom", username: "other_active", player_id: 42, status: "active", last_online: "2026-11-01T00:00:00.000Z" },
    { source: "chesscom", username: "new_name", player_id: 42, status: "active", last_online: "2026-12-01T00:00:00.000Z" },
  ]);

  assert.deepEqual(plan, {
    renamesToUpsert: [
      {
        source: "chesscom",
        old_username: "old_name",
        current_username: "new_name",
        evidence: "player_id",
        old_last_seen: "2026-10-15",
      },
    ],
    repointFromUsernames: ["old_name"],
  });
});

test("rename chain A -> B -> C repoints A to C", async () => {
  const db = makeFakeDb({
    players: [
      {
        source: "chesscom",
        username: "name_b",
        display_username: "name_b",
        player_id: 777,
        name: "Player",
        title: null,
        country: "BR",
        status: "unavailable",
        last_online: "2026-11-10T00:00:00.000Z",
        fetched_at: "2026-11-15T00:00:00.000Z",
      },
    ],
    renames: [
      {
        source: "chesscom",
        old_username: "name_a",
        current_username: "name_b",
        evidence: "player_id",
        old_last_seen: "2026-09-01",
      },
    ],
    queue: [{ source: "chesscom", username: "name_c", reason: "search" }],
  });

  const fetchFn = async (url) => {
    if (url.endsWith("/name_c")) {
      return jsonResponse({ username: "name_c", player_id: 777, name: "Player", country: "https://api.chess.com/pub/country/BR" });
    }
    return jsonResponse({}, 404);
  };

  await drainQueue({
    fetchFn,
    db,
    sleep: async () => {},
    nowFn: () => new Date("2026-12-01T12:00:00.000Z"),
    log: () => {},
  });

  assert.equal(db.state.renames.get("chesscom:name_a").current_username, "name_c");
  assert.equal(db.state.renames.get("chesscom:name_b").current_username, "name_c");
  assert.equal(db.state.renames.get("chesscom:name_b").old_last_seen, "2026-11-10");
});

test("404 marks existing account unavailable without erasing fields, and skips unknown 404", async () => {
  const db = makeFakeDb({
    players: [
      {
        source: "chesscom",
        username: "slowdgehammer",
        display_username: "slowdgehammer",
        player_id: 123,
        name: "Slowdge Hammer",
        title: "FM",
        country: "BR",
        status: "active",
        last_online: "2026-10-01T00:00:00.000Z",
        fetched_at: "2026-10-01T00:00:00.000Z",
      },
    ],
    queue: [
      { source: "chesscom", username: "slowdgehammer", reason: "titled" },
      { source: "chesscom", username: "never_existed", reason: "search" },
    ],
  });

  const fetchFn = async () => jsonResponse({}, 404);

  await drainQueue({
    fetchFn,
    db,
    sleep: async () => {},
    nowFn: () => new Date("2026-12-01T12:00:00.000Z"),
    log: () => {},
  });

  const slow = db.state.players.get("chesscom:slowdgehammer");
  assert.equal(slow.status, "unavailable");
  assert.equal(slow.name, "Slowdge Hammer");
  assert.equal(slow.player_id, 123);
  assert.equal(db.state.players.has("chesscom:never_existed"), false);
  assert.equal(db.state.queue.size, 0);
});

test("never sends two Chess.com requests in flight at the same time", async () => {
  const db = makeFakeDb();
  let inFlight = 0;
  let maxInFlight = 0;

  const fetchFn = async (url) => {
    if (url.includes("api.chess.com")) {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;

      if (url.includes("/pub/titled/GM")) {
        return jsonResponse({ players: ["e_marra", "marreta84"] });
      }
      if (url.includes("/pub/titled/")) {
        return jsonResponse({ players: [] });
      }
      if (url.endsWith("/e_marra")) {
        return jsonResponse({ username: "e_marra", player_id: 1, name: "Eduardo Marra", title: "FM", country: "https://api.chess.com/pub/country/BR" });
      }
      if (url.endsWith("/marreta84")) {
        return jsonResponse({ username: "marreta84", player_id: 2, name: "Eduardo Marra", title: "FM", country: "https://api.chess.com/pub/country/BR" });
      }
    }
    return jsonResponse({}, 404);
  };

  await runSeedJob({
    options: parseArgs([]),
    fetchFn,
    db,
    sleep: async () => {},
    nowFn: () => new Date("2026-12-01T12:00:00.000Z"),
    log: () => {},
  });

  assert.equal(maxInFlight, 1);
  assert.equal(db.state.players.get("chesscom:e_marra").name, "Eduardo Marra");
  assert.equal(db.state.players.get("chesscom:marreta84").country, "BR");
  assert.equal(db.state.queue.size, 0);
});

test("429 waits Retry-After (default 60s) and retries; 5xx leaves queue row on failure", async () => {
  assert.equal(parseRetryAfterSeconds("12", 60), 12);
  assert.equal(parseRetryAfterSeconds(null, 60), 60);

  const db = makeFakeDb({
    queue: [
      { source: "chesscom", username: "e_marra", reason: "titled" },
      { source: "chesscom", username: "broken_user", reason: "titled" },
    ],
  });

  const sleeps = [];
  let emarraCalls = 0;

  const fetchFn = async (url) => {
    if (url.endsWith("/e_marra")) {
      emarraCalls += 1;
      if (emarraCalls === 1) {
        return jsonResponse({}, 429, { "Retry-After": "15" });
      }
      if (emarraCalls === 2) {
        return jsonResponse({}, 429);
      }
      return jsonResponse({ username: "e_marra", player_id: 1, name: "Eduardo Marra" });
    }
    return jsonResponse({}, 503);
  };

  const stats = await drainQueue({
    fetchFn,
    db,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    nowFn: () => new Date("2026-12-01T12:00:00.000Z"),
    log: () => {},
    retryOptions: { max5xxRetries: 2, baseBackoffMs: 10 },
  });

  assert.ok(sleeps.includes(15_000));
  assert.ok(sleeps.includes(60_000));
  assert.equal(db.state.players.get("chesscom:e_marra").name, "Eduardo Marra");
  assert.equal(db.state.queue.has("chesscom:e_marra"), false);
  assert.equal(db.state.queue.has("chesscom:broken_user"), true);
  assert.equal(stats.errors, 1);
});

test("--refresh-days skips fresh profiles and deletes their queue rows", async () => {
  const now = new Date("2026-12-01T12:00:00.000Z");
  assert.equal(isProfileFresh("2026-11-15T12:00:00.000Z", now, 30), true);
  assert.equal(isProfileFresh("2026-10-15T12:00:00.000Z", now, 30), false);

  const db = makeFakeDb({
    players: [
      {
        source: "lichess",
        username: "fresh_user",
        display_username: "fresh_user",
        fetched_at: "2026-11-25T12:00:00.000Z",
        status: "active",
      },
    ],
    queue: [
      { source: "lichess", username: "fresh_user", reason: "search" },
      { source: "lichess", username: "plogrinder", reason: "search" },
    ],
  });

  const requestedBodies = [];
  const fetchFn = async (_url, init) => {
    requestedBodies.push(init.body);
    return jsonResponse([
      {
        id: "plogrinder",
        username: "PloGrinder",
        title: "FM",
        profile: { realName: "EDUARDO MARRA", flag: "BR" },
      },
    ]);
  };

  const stats = await drainQueue({
    fetchFn,
    db,
    sleep: async () => {},
    refreshDays: 30,
    nowFn: () => now,
    log: () => {},
  });

  assert.deepEqual(requestedBodies, ["plogrinder"]);
  assert.equal(stats.skippedFresh, 1);
  assert.equal(db.state.players.get("lichess:plogrinder").name, "EDUARDO MARRA");
  assert.equal(db.state.queue.size, 0);
});

test("--dry-run writes nothing to database", async () => {
  const db = makeFakeDb({
    queue: [{ source: "chesscom", username: "e_marra", reason: "titled" }],
  });

  const fetchFn = async (url) => {
    if (url.includes("/pub/titled/")) {
      return jsonResponse({ players: url.endsWith("/GM") ? ["hikaru"] : [] });
    }
    return jsonResponse({ username: "e_marra", player_id: 1, name: "Eduardo Marra" });
  };

  await runSeedJob({
    options: parseArgs(["--dry-run"]),
    fetchFn,
    db,
    sleep: async () => {},
    nowFn: () => new Date("2026-12-01T12:00:00.000Z"),
    log: () => {},
  });

  assert.equal(db.state.writes, 0);
  assert.equal(db.state.players.size, 0);
  assert.equal(db.state.queue.size, 1);
  assert.equal(CHESSCOM_TITLED_CODES.length, 10);
});

test("main refuses to start without SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY", async () => {
  await assert.rejects(
    () => main(["--dry-run"], {}),
    /SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/,
  );
  await assert.rejects(
    () => main(["--dry-run"], { SUPABASE_URL: "https://example.supabase.co" }),
    /SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/,
  );
});

test("a failed rename write keeps the queue row for the next run", async () => {
  const db = makeFakeDb({
    players: [
      {
        source: "chesscom",
        username: "slowdgehammer",
        display_username: "slowdgehammer",
        player_id: 48106838,
        status: "unavailable",
        last_online: "2026-02-17T20:00:00.000Z",
        fetched_at: "2026-01-01T00:00:00.000Z",
      },
    ],
    queue: [{ source: "chesscom", username: "e_marra", reason: "titled" }],
  });
  db.applyRenames = async () => {
    throw new Error("db down");
  };

  const stats = await drainQueue({
    fetchFn: async () =>
      jsonResponse({ username: "E_Marra", player_id: 48106838, name: "Eduardo Marra", title: "FM" }),
    db,
    sleep: async () => {},
    nowFn: () => new Date("2026-12-01T12:00:00.000Z"),
    log: () => {},
  });

  assert.equal(stats.errors, 1);
  assert.equal(db.state.queue.has("chesscom:e_marra"), true);
});

test("--only linked enqueues linked accounts with reason linked", async () => {
  const db = makeFakeDb({
    linkedAccounts: [
      { source: "chesscom", username: "EduMarra" },
      { source: "chesscom", username: "edumarra" },
      { source: "lichess", username: "PloGrinder" },
      { source: "studio", username: "ignored" },
    ],
  });

  const summary = await runSeedJob({
    options: parseArgs(["--only", "linked"]),
    fetchFn: async () => {
      throw new Error("should not fetch");
    },
    db,
    sleep: async () => {},
    log: () => {},
  });

  assert.equal(summary.titled, null);
  assert.equal(summary.queue, null);
  assert.deepEqual(summary.linked, { enqueued: 2 });
  assert.equal(db.state.queue.get("chesscom:edumarra")?.reason, "linked");
  assert.equal(db.state.queue.get("lichess:plogrinder")?.reason, "linked");
});

test("runSeedJob without --only enqueues linked accounts before draining the queue", async () => {
  const db = makeFakeDb({
    linkedAccounts: [
      { source: "lichess", username: "edumarra" },
      { source: "chesscom", username: "e_marra" },
    ],
  });

  const summary = await runSeedJob({
    options: parseArgs([]),
    fetchFn: async (url) => {
      if (url.startsWith("https://api.chess.com/pub/titled/")) {
        return jsonResponse({ players: [] });
      }
      if (url === "https://lichess.org/api/users") {
        return jsonResponse([{ id: "edumarra", username: "Edumarra" }]);
      }
      if (url === "https://api.chess.com/pub/player/e_marra") {
        return jsonResponse({ username: "E_Marra", player_id: 99 });
      }
      return jsonResponse({}, 404);
    },
    db,
    sleep: async () => {},
    nowFn: () => new Date("2026-12-01T12:00:00.000Z"),
    log: () => {},
  });

  assert.deepEqual(summary.linked, { enqueued: 2 });
  assert.equal(summary.queue.upserted, 2);
  assert.equal(db.state.players.has("lichess:edumarra"), true);
  assert.equal(db.state.players.has("chesscom:e_marra"), true);
  assert.equal(db.state.queue.size, 0);
});

test("filterOptedOut skips by (source, username) and by player_id under a new username", () => {
  const optouts = buildOptoutSet([
    { source: "chesscom", username: "Old_Name", player_id: 42 },
    { source: "lichess", username: "someone", player_id: null },
  ]);

  const rows = [
    // New Chess.com username, same opted-out player_id (rename sharing player_id).
    { source: "chesscom", username: "new_name", player_id: 42 },
    // Same username, different case.
    { source: "chesscom", username: "OLD_NAME", player_id: 99 },
    // Rename row touching the opted-out username.
    { source: "chesscom", old_username: "old_name", current_username: "other", player_id: null },
    // FIDE link row for the opted-out Lichess account.
    { source: "lichess", username: "Someone", fide_id: 123 },
    // Kept rows: player_id matches another source only, and an unrelated row.
    { source: "lichess", username: "old_name", player_id: 42 },
    { source: "chesscom", username: "kept_user", player_id: 7 },
  ];

  assert.deepEqual(filterOptedOut(rows, optouts), [rows[4], rows[5]]);
  assert.equal(isOptedOut(rows[0], optouts), true);
  assert.equal(isOptedOut(rows[5], optouts), false);
  // Raw rows are accepted too; empty/null opt-outs keep everything.
  assert.deepEqual(filterOptedOut(rows, [{ source: "chesscom", username: "kept_user", player_id: null }]).length, 5);
  assert.equal(filterOptedOut(rows, null).length, rows.length);
  assert.equal(filterOptedOut(rows, buildOptoutSet([])).length, rows.length);
});

test("drainQueue never upserts opted-out accounts (by username or player_id) and clears their queue rows", async () => {
  const db = makeFakeDb({
    optouts: [
      { source: "chesscom", username: "opted_user", player_id: 111 },
      { source: "chesscom", username: "previous_name", player_id: 4242 },
      { source: "lichess", username: "opted_lichess", player_id: null },
    ],
    queue: [
      { source: "chesscom", username: "opted_user", reason: "search" },
      { source: "chesscom", username: "renamed_user", reason: "search" },
      { source: "lichess", username: "opted_lichess", reason: "search" },
      { source: "lichess", username: "kept_lichess", reason: "search" },
    ],
  });

  const fetchedUrls = [];
  const fetchFn = async (url) => {
    fetchedUrls.push(url);
    if (url === "https://lichess.org/api/users") {
      return jsonResponse([
        { id: "opted_lichess", username: "Opted_Lichess", profile: { realName: "Opted Person" } },
        { id: "kept_lichess", username: "Kept_Lichess", profile: { realName: "Kept Person" } },
      ]);
    }
    if (url.endsWith("/renamed_user")) {
      return jsonResponse({ username: "renamed_user", player_id: 4242, name: "Opted Person" });
    }
    return jsonResponse({}, 404);
  };

  const stats = await drainQueue({
    fetchFn,
    db,
    sleep: async () => {},
    nowFn: () => new Date("2026-12-01T12:00:00.000Z"),
    log: () => {},
  });

  assert.equal(db.state.players.has("chesscom:opted_user"), false);
  assert.equal(db.state.players.has("chesscom:renamed_user"), false);
  assert.equal(db.state.players.has("lichess:opted_lichess"), false);
  assert.equal(db.state.players.get("lichess:kept_lichess")?.name, "Kept Person");
  assert.equal(db.state.queue.size, 0);
  assert.equal(fetchedUrls.includes("https://api.chess.com/pub/player/opted_user"), false);
  assert.equal(stats.skippedOptedOut, 3);
  assert.equal(stats.upserted, 1);
});

test("seed enqueue steps skip opted-out accounts", async () => {
  const db = makeFakeDb({
    optouts: [
      { source: "chesscom", username: "opted_user", player_id: 111 },
      { source: "lichess", username: "opted_lichess", player_id: null },
    ],
    linkedAccounts: [
      { source: "lichess", username: "Opted_Lichess" },
      { source: "lichess", username: "kept_lichess" },
    ],
  });

  const titled = await seedTitledPlayers({
    fetchFn: async (url) =>
      jsonResponse({ players: url.endsWith("/GM") ? ["opted_user", "kept_user"] : [] }),
    db,
    sleep: async () => {},
    log: () => {},
  });
  assert.equal(titled.enqueued, 1);
  assert.equal(db.state.queue.has("chesscom:opted_user"), false);
  assert.equal(db.state.queue.get("chesscom:kept_user")?.reason, "titled");

  const linked = await seedLinkedAccounts({ db, log: () => {} });
  assert.equal(linked.enqueued, 1);
  assert.equal(db.state.queue.has("lichess:opted_lichess"), false);
  assert.equal(db.state.queue.get("lichess:kept_lichess")?.reason, "linked");
});
