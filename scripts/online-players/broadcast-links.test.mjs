import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  collectBroadcastRecords,
  expandMonthsSpec,
  groupRecordsByUsername,
  parseNdjsonGames,
  partitionByExistingFide,
  planBroadcastLinks,
  selectBroadcastUrls,
} from "./broadcast-links.mjs";
import { parseBroadcastArgs, runBroadcastLinksJob } from "./link-broadcasts.mjs";

const TWO_GAME_PGN = [
  '[Event "Queens\' American Online Blitz Qualification 2026"]',
  '[Site "https://lichess.org/MvbntDrV"]',
  '[Date "2026.03.15"]',
  '[Round "1"]',
  '[White "Cori T., Deysi"]',
  '[Black "Someone Else"]',
  '[Result "1-0"]',
  '[WhiteTitle "IM"]',
  '[WhiteFideId "3801934"]',
  "",
  "1. e4 e5 2. Nf3 Nc6 1-0",
  "",
  '[Event "Local OTB Open 2026"]',
  '[Site "Lima PER"]',
  '[Date "2026.03.16"]',
  '[Round "2"]',
  '[White "Player, OTB"]',
  '[Black "Opponent, OTB"]',
  '[Result "1/2-1/2"]',
  '[WhiteFideId "9999999"]',
  '[BlackFideId "8888888"]',
  "",
  "1. d4 d5 1/2-1/2",
  "",
];

test("collectBroadcastRecords parses tags on 2-game fixture (1 Lichess, 1 OTB) and skips moves", async () => {
  const result = await collectBroadcastRecords(TWO_GAME_PGN);
  assert.equal(result.totalGames, 2);
  assert.equal(result.lichessGames, 1);
  assert.deepEqual(result.records, [
    {
      gameId: "MvbntDrV",
      color: "white",
      fideId: 3801934,
      pgnName: "Cori T., Deysi",
      title: "IM",
    },
  ]);
});

test("groupRecordsByUsername links single FIDE id, reports conflict for two FIDE ids, and skips anonymous players", () => {
  const records = [
    { gameId: "game0001", color: "white", fideId: 3801934, pgnName: "Cori T., Deysi", title: "IM" },
    { gameId: "game0002", color: "black", fideId: 3801934, pgnName: "Cori T., Deysi", title: "IM" },
    { gameId: "game0001", color: "black", fideId: 1111111, pgnName: "Anon Player", title: null },
    { gameId: "game0003", color: "white", fideId: 2000001, pgnName: "Player One", title: "FM" },
    { gameId: "game0004", color: "black", fideId: 2000002, pgnName: "Player Two", title: "FM" },
  ];

  const gamesById = parseNdjsonGames(
    [
      JSON.stringify({
        id: "game0001",
        players: {
          white: { user: { id: "dey2580", name: "Dey2580" } },
          black: { rating: 1500 }, // anonymous
        },
      }),
      JSON.stringify({
        id: "game0002",
        players: {
          white: { user: { id: "other", name: "other" } },
          black: { user: { id: "dey2580", name: "Dey2580" } },
        },
      }),
      JSON.stringify({
        id: "game0003",
        players: {
          white: { user: { id: "shared_acct", name: "Shared_Acct" } },
          black: { user: { id: "opp3", name: "opp3" } },
        },
      }),
      JSON.stringify({
        id: "game0004",
        players: {
          white: { user: { id: "opp4", name: "opp4" } },
          black: { user: { id: "shared_acct", name: "Shared_Acct" } },
        },
      }),
    ].join("\n"),
  );

  const grouped = groupRecordsByUsername(records, gamesById);
  assert.equal(grouped.anonymousSkipped, 1);
  assert.equal(grouped.missingGames, 0);
  assert.deepEqual(grouped.candidates, [
    {
      username: "dey2580",
      fideId: 3801934,
      pgnNames: ["Cori T., Deysi"],
      titles: ["IM"],
      gameIds: ["game0001", "game0002"],
    },
  ]);
  assert.deepEqual(grouped.conflicts, [
    {
      username: "shared_acct",
      fideIds: [2000001, 2000002],
      pgnNames: ["Player One", "Player Two"],
      gameIds: ["game0003", "game0004"],
    },
  ]);
});

test("planBroadcastLinks keeps confirmed, replaces titled-auto and national-auto when FIDE id differs", () => {
  const candidates = [
    { username: "confirmed_user", fideId: 100 },
    { username: "auto_titled", fideId: 200 },
    { username: "auto_national", fideId: 300 },
    { username: "already_broadcast", fideId: 400 },
    { username: "brand_new", fideId: 500 },
  ];
  const existingLinks = new Map([
    ["confirmed_user", { fide_id: 999, method: "confirmed" }],
    ["auto_titled", { fide_id: 201, method: "titled-auto" }],
    ["auto_national", { fide_id: 301, method: "national-auto" }],
    ["already_broadcast", { fide_id: 400, method: "broadcast" }],
  ]);

  const plan = planBroadcastLinks(candidates, existingLinks);
  assert.deepEqual(plan.skippedConfirmed, [
    { username: "confirmed_user", existingFideId: 999, candidateFideId: 100 },
  ]);
  assert.deepEqual(plan.replacedAutoLinks, [
    { username: "auto_titled", oldMethod: "titled-auto", oldFideId: 201, newFideId: 200 },
    { username: "auto_national", oldMethod: "national-auto", oldFideId: 301, newFideId: 300 },
  ]);
  assert.equal(plan.alreadyLinkedSameFide, 1);
  assert.deepEqual(plan.linksToUpsert, [
    { source: "lichess", username: "auto_titled", fide_id: 200, method: "broadcast" },
    { source: "lichess", username: "auto_national", fide_id: 300, method: "broadcast" },
    { source: "lichess", username: "brand_new", fide_id: 500, method: "broadcast" },
  ]);
  assert.deepEqual(
    plan.rowsToQueue.map((r) => r.username),
    ["auto_titled", "auto_national", "already_broadcast", "brand_new"],
  );
  assert.ok(plan.rowsToQueue.every((r) => r.source === "lichess" && r.reason === "broadcast"));
});

test("partitionByExistingFide skips candidates whose FIDE id is missing from fide_players", () => {
  const { validCandidates, missingFideIds } = partitionByExistingFide(
    [
      { username: "dey2580", fideId: 3801934 },
      { username: "unknown_fide", fideId: 9999999 },
    ],
    new Set([3801934]),
  );
  assert.deepEqual(validCandidates, [{ username: "dey2580", fideId: 3801934 }]);
  assert.deepEqual(missingFideIds, [{ username: "unknown_fide", fideId: 9999999 }]);
});

test("expandMonthsSpec and selectBroadcastUrls resolve range from list.txt", () => {
  const months = expandMonthsSpec("2026-01..2026-03");
  assert.deepEqual(months, ["2026-01", "2026-02", "2026-03"]);

  const listText = [
    "https://database.lichess.org/broadcast/lichess_db_broadcast_2026-03.pgn.zst\r",
    "https://database.lichess.org/broadcast/lichess_db_broadcast_2026-01.pgn.zst\r",
    "https://database.lichess.org/broadcast/lichess_db_broadcast_2025-12.pgn.zst\r",
  ].join("\n");

  const { urls, missingMonths } = selectBroadcastUrls(listText, months);
  assert.deepEqual(urls, [
    { month: "2026-01", url: "https://database.lichess.org/broadcast/lichess_db_broadcast_2026-01.pgn.zst" },
    { month: "2026-03", url: "https://database.lichess.org/broadcast/lichess_db_broadcast_2026-03.pgn.zst" },
  ]);
  assert.deepEqual(missingMonths, ["2026-02"]);
});

test("runBroadcastLinksJob fetches missing online_players, skips closed/missing, writes links and queues", async () => {
  const upsertedPlayers = [];
  const upsertedLinks = [];
  const queuedRows = [];

  const db = {
    async fetchExistingFideIds() {
      return new Set([3801934, 1234567]);
    },
    async fetchExistingOnlineUsernames() {
      return new Set(); // neither dey2580 nor closed_user is in online_players yet
    },
    async upsertOnlinePlayers(rows) {
      upsertedPlayers.push(...rows);
    },
    async fetchExistingLinks() {
      return new Map();
    },
    async upsertLinks(links) {
      upsertedLinks.push(...links);
    },
    async enqueuePlayers(rows) {
      queuedRows.push(...rows);
    },
  };

  let gamesCalls = 0;
  const fetchFn = async (url, init) => {
    if (url.includes("/broadcast/list.txt")) {
      return new Response("https://database.lichess.org/broadcast/lichess_db_broadcast_2026-03.pgn.zst\n", {
        status: 200,
      });
    }
    if (url.endsWith(".pgn.zst")) {
      return new Response(Readable.from(["placeholder-zst"]), { status: 200 });
    }
    if (url.includes("/api/games/export/_ids")) {
      gamesCalls += 1;
      if (gamesCalls === 1) {
        return new Response("", { status: 429, headers: { "retry-after": "1" } });
      }
      return new Response(
        [
          JSON.stringify({
            id: "MvbntDrV",
            players: {
              white: { user: { id: "dey2580", name: "dey2580" } },
              black: { user: { id: "closed_user", name: "closed_user" } },
            },
          }),
        ].join("\n"),
        { status: 200 },
      );
    }
    if (url.includes("/api/users")) {
      assert.equal(init.method, "POST");
      return new Response(
        JSON.stringify([
          {
            id: "dey2580",
            username: "dey2580",
            title: "IM",
            profile: { realName: "Deysi Cori", flag: "PE" },
            seenAt: 1773580136151,
          },
          // closed_user omitted by Lichess API
        ]),
        { status: 200 },
      );
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const pgnFixture = [
    '[Event "Queens\' American Online Blitz Qualification 2026"]',
    '[Site "https://lichess.org/MvbntDrV"]',
    '[White "Cori T., Deysi"]',
    '[Black "Closed, User"]',
    '[Result "1-0"]',
    '[WhiteFideId "3801934"]',
    '[BlackFideId "1234567"]',
    "",
    "1. e4 e5 1-0",
    "",
  ];

  const sleepCalls = [];
  const logs = [];
  const res = await runBroadcastLinksJob({
    options: parseBroadcastArgs(["--months", "2026-03"]),
    db,
    fetchFn,
    sleep: async (ms) => {
      sleepCalls.push(ms);
    },
    log: (...args) => logs.push(args.join(" ")),
    openZstdLines: async function* () {
      yield* pgnFixture;
    },
    now: () => new Date("2026-12-01T00:00:00.000Z"),
  });

  assert.deepEqual(sleepCalls, [1000]);
  assert.equal(upsertedPlayers.length, 1);
  assert.equal(upsertedPlayers[0].username, "dey2580");
  assert.equal(upsertedPlayers[0].source, "lichess");
  assert.deepEqual(upsertedLinks, [
    { source: "lichess", username: "dey2580", fide_id: 3801934, method: "broadcast" },
  ]);
  assert.deepEqual(queuedRows, [{ source: "lichess", username: "dey2580", reason: "broadcast" }]);
  assert.deepEqual(res.closedOrMissingAccounts, [{ username: "closed_user", reason: "missing" }]);
  assert.equal(res.summary.linksWritten, 1);
  assert.equal(res.summary.queued, 1);
});

test("runBroadcastLinksJob --dry-run does not write to database", async () => {
  let wrote = false;
  const db = {
    async fetchExistingFideIds() {
      return new Set([3801934]);
    },
    async fetchExistingOnlineUsernames() {
      return new Set(["dey2580"]);
    },
    async upsertOnlinePlayers() {
      wrote = true;
    },
    async fetchExistingLinks() {
      return new Map();
    },
    async upsertLinks() {
      wrote = true;
    },
    async enqueuePlayers() {
      wrote = true;
    },
  };

  const res = await runBroadcastLinksJob({
    options: parseBroadcastArgs(["--file", "local.pgn", "--dry-run"]),
    db,
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          id: "MvbntDrV",
          players: { white: { user: { id: "dey2580", name: "dey2580" } } },
        }),
        { status: 200 },
      ),
    sleep: async () => {},
    log: () => {},
    openFileLines: async function* () {
      yield* TWO_GAME_PGN;
    },
  });

  assert.equal(wrote, false);
  assert.equal(res.summary.linksWritten, 0);
  assert.equal(res.summary.linksPlanned, 1);
  assert.equal(res.summary.queued, 0);
  assert.equal(res.summary.queuedPlanned, 1);
});

test("runBroadcastLinksJob never writes profiles, links, or queue rows for opted-out accounts", async () => {
  const upsertedPlayers = [];
  const upsertedLinks = [];
  const queuedRows = [];

  const db = {
    async fetchOptouts() {
      return [{ source: "lichess", username: "dey2580", player_id: null }];
    },
    async fetchExistingFideIds() {
      return new Set([3801934]);
    },
    async fetchExistingOnlineUsernames() {
      return new Set(); // dey2580 would need a profile fetch if not opted out
    },
    async upsertOnlinePlayers(rows) {
      upsertedPlayers.push(...rows);
    },
    async fetchExistingLinks() {
      return new Map();
    },
    async upsertLinks(links) {
      upsertedLinks.push(...links);
    },
    async enqueuePlayers(rows) {
      queuedRows.push(...rows);
    },
  };

  const res = await runBroadcastLinksJob({
    options: parseBroadcastArgs(["--file", "local.pgn"]),
    db,
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          id: "MvbntDrV",
          players: { white: { user: { id: "dey2580", name: "dey2580" } } },
        }),
        { status: 200 },
      ),
    sleep: async () => {},
    log: () => {},
    openFileLines: async function* () {
      yield* TWO_GAME_PGN;
    },
  });

  assert.deepEqual(upsertedPlayers, []);
  assert.deepEqual(upsertedLinks, []);
  assert.deepEqual(queuedRows, []);
  assert.equal(res.summary.optedOutSkipped, 1);
  assert.equal(res.summary.linksWritten, 0);
  assert.equal(res.summary.queued, 0);
});
