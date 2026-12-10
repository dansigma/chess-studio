import test from "node:test";
import assert from "node:assert/strict";
import {
  findMatchingTournamentUrl,
  isValidChesscomUsername,
  planEventLinks,
  playersFromRoom,
  resolveCurrentUsernames,
  tournamentSlugPrefixForDate,
} from "./chesscom-events.mjs";
import { parseEventLinkArgs, runEventLinkJob } from "./link-chesscom-events.mjs";

const ROOM_FIXTURE = {
  room: {
    id: 22723,
    slug: "2026-titled-tuesday-blitz-february-17",
    name: "February 17 2026",
    startAt: "2026-02-17T13:55:00.000Z",
  },
  rounds: [],
  groups: [],
  games: [
    {
      id: 4288312,
      metadata: {
        chesscomGameId: 165657615441,
        sourceWhiteName: "slowdgehammer",
        sourceBlackName: "MrLion3000",
        isChesscomOnlineGame: true,
      },
      white: {
        id: 101,
        name: "Marra, Eduardo da Costa",
        fideId: 2106990,
        fed: "BRA",
        title: "FM",
      },
      black: {
        id: 102,
        name: "Lion, Mister",
        fideId: 2100001,
        fed: "BRA",
        title: "IM",
      },
    },
    {
      id: 4288313,
      metadata: {
        chesscomGameId: 165657615999,
        sourceWhiteName: "Pelev, Iassen",
        sourceBlackName: "two_acc_one",
        isChesscomOnlineGame: true,
      },
      white: {
        id: 103,
        name: "Pelev, Iassen",
        fideId: 2900001,
        fed: "BUL",
        title: "FM",
      },
      black: {
        id: 104,
        name: "Two, Account",
        fideId: 2000123,
        fed: "USA",
        title: "GM",
      },
    },
    {
      id: 4288314,
      metadata: {
        chesscomGameId: 165657616000,
        sourceWhiteName: "two_acc_two",
        sourceBlackName: "MissingFideUser",
        isChesscomOnlineGame: true,
      },
      white: {
        id: 104,
        name: "Two, Account",
        fideId: 2000123,
        fed: "USA",
        title: "GM",
      },
      black: {
        id: 105,
        name: "Missing, Fide",
        fideId: 9999999,
        fed: "ENG",
        title: "FM",
      },
    },
  ],
};

const PUBAPI_GAMES_FIXTURE = [
  {
    url: "https://www.chess.com/game/live/165657615441",
    white: { username: "E_Marra" },
    black: { username: "MrLion3000" },
  },
  {
    url: "https://www.chess.com/game/live/165657615999",
    white: { username: "IassenPelev" },
    black: { username: "two_acc_one" },
  },
  {
    url: "https://www.chess.com/game/live/165657616000",
    white: { username: "two_acc_two" },
    black: { username: "MissingFideUser" },
  },
];

test("isValidChesscomUsername validates Chess.com username format", () => {
  assert.equal(isValidChesscomUsername("e_marra"), true);
  assert.equal(isValidChesscomUsername("MrLion3000"), true);
  assert.equal(isValidChesscomUsername("Pelev, Iassen"), false);
  assert.equal(isValidChesscomUsername("a"), false);
});

test("tournamentSlugPrefixForDate and findMatchingTournamentUrl match room date", () => {
  assert.equal(
    tournamentSlugPrefixForDate("2026-02-17"),
    "titled-tuesday-blitz-february-0?17-2026-",
  );
  const url = findMatchingTournamentUrl(
    {
      finished: [
        { "@id": "https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-10-2026-6200000" },
        { "@id": "https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393" },
      ],
    },
    "2026-02-17",
  );
  assert.equal(
    url,
    "https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393",
  );
});

test("playersFromRoom excludes invalid usernames from probeUsernames", () => {
  const parsed = playersFromRoom(ROOM_FIXTURE);
  assert.equal(parsed.roomDate, "2026-02-17");
  assert.equal(parsed.games.length, 3);
  assert.equal(parsed.probeUsernames.includes("slowdgehammer"), true);
  assert.equal(parsed.probeUsernames.some((u) => u.includes("pelev")), false);
});

test("resolveCurrentUsernames maps old and invalid names via game id", () => {
  const { games } = playersFromRoom(ROOM_FIXTURE);
  const { observations, unresolvedGames } = resolveCurrentUsernames(games, PUBAPI_GAMES_FIXTURE);
  assert.equal(unresolvedGames, 0);
  assert.equal(observations.length, 6);

  const marra = observations.find((o) => o.fideId === 2106990);
  assert.equal(marra.currentUsername, "e_marra");
  assert.equal(marra.sourceUsername, "slowdgehammer");

  const pelev = observations.find((o) => o.fideId === 2900001);
  assert.equal(pelev.currentUsername, "iassenpelev");
  assert.equal(pelev.sourceUsername, null);
});

test("resolveCurrentUsernames falls back to final position and end time without a game id", () => {
  const fen = "r1b1kb1r/2p2Qpp/p1p1p3/3qN3/P2P4/R7/2P2PPP/2B2RK1 b kq - 0 14";
  const side = (id, fideId, name) => ({ id, fideId, name, fed: "BRA", title: "FM" });
  const room = {
    room: { id: 1, slug: "2026-titled-tuesday-blitz-january-06", startAt: "2026-01-06T13:55:00.000Z" },
    rounds: [],
    groups: [],
    games: [
      {
        id: 1,
        endAt: "2026-01-06T16:01:39.477Z",
        currentFEN: fen,
        metadata: { sourceWhiteName: "slowdgehammer", sourceBlackName: "Rival" },
        white: side(101, 2106990, "Marra, Eduardo"),
        black: side(102, 2900002, "Rival, Some"),
      },
      {
        id: 2,
        endAt: "2026-01-06T17:30:00.000Z",
        currentFEN: fen,
        metadata: { sourceWhiteName: "a", sourceBlackName: "b" },
        white: side(103, 2900003, "A"),
        black: side(104, 2900004, "B"),
      },
    ],
  };
  const pubapi = [
    {
      url: "https://www.chess.com/game/live/1",
      fen: "r1b1kb1r/2p2Qpp/p1p1p3/3qN3/P2P4/R7/2P2PPP/2B2RK1 b kq - 0 14",
      end_time: Math.round(Date.parse("2026-01-06T16:01:40Z") / 1000),
      white: { username: "E_Marra" },
      black: { username: "Rival" },
    },
  ];
  const { games } = playersFromRoom(room);
  const { observations, unresolvedGames } = resolveCurrentUsernames(games, pubapi);
  // Second game has the same final position but ends 90 minutes later: unresolved.
  assert.equal(unresolvedGames, 1);
  const marra = observations.find((o) => o.fideId === 2106990);
  assert.equal(marra.currentUsername, "e_marra");
  assert.equal(marra.sourceUsername, "slowdgehammer");
});

test("planEventLinks handles renames collapsing, two live accounts, missing FIDE, and precedence", () => {
  const { games } = playersFromRoom(ROOM_FIXTURE);
  const { observations } = resolveCurrentUsernames(games, PUBAPI_GAMES_FIXTURE);

  // Add a second room observation where Marra already plays as E_Marra (same person -> collapses to one account)
  observations.push({
    eventPersonId: 101,
    fideId: 2106990,
    currentUsername: "e_marra",
    currentDisplayUsername: "E_Marra",
    sourceUsername: "e_marra",
    roomDate: "2026-03-03",
  });

  const existingFideIds = new Set([2106990, 2100001, 2900001, 2000123]);
  const existingLinks = new Map([
    ["mrlion3000", { fide_id: 2100001, method: "confirmed" }],
    ["iassenpelev", { fide_id: 9990000, method: "titled-auto" }],
  ]);

  const plan = planEventLinks({ observations, existingFideIds, existingLinks });

  // Rename recorded for slowdgehammer -> e_marra, NOT for invalid "Pelev, Iassen"
  assert.deepEqual(plan.renames, [
    {
      source: "chesscom",
      old_username: "slowdgehammer",
      current_username: "e_marra",
      evidence: "event",
      old_last_seen: "2026-02-17",
    },
  ]);

  // Two live accounts for person 104 both get linked to 2000123; mrlion3000 (confirmed) is skipped;
  // missingfideuser (9999999 not in fide_players) is skipped; iassenpelev replaces titled-auto.
  const linkedMap = new Map(plan.linksToUpsert.map((l) => [l.username, l]));
  assert.equal(linkedMap.get("e_marra")?.fide_id, 2106990);
  assert.equal(linkedMap.get("e_marra")?.method, "chesscom-event");
  assert.equal(linkedMap.get("two_acc_one")?.fide_id, 2000123);
  assert.equal(linkedMap.get("two_acc_two")?.fide_id, 2000123);
  assert.equal(linkedMap.get("iassenpelev")?.fide_id, 2900001);
  assert.equal(linkedMap.has("mrlion3000"), false);
  assert.equal(linkedMap.has("missingfideuser"), false);

  assert.equal(plan.skippedConfirmed, 1);
  assert.deepEqual(plan.skippedMissingFide, [{ username: "missingfideuser", fideId: 9999999 }]);
  assert.deepEqual(plan.replacedLinks, [
    {
      username: "iassenpelev",
      oldFideId: 9990000,
      oldMethod: "titled-auto",
      newFideId: 2900001,
    },
  ]);
  assert.equal(plan.queueUsernames.includes("e_marra"), true);
});

test("planEventLinks reports and skips username with two distinct FIDE ids", () => {
  const plan = planEventLinks({
    observations: [
      { eventPersonId: 1, fideId: 1001, currentUsername: "shared_acc", sourceUsername: "shared_acc", roomDate: "2026-02-17" },
      { eventPersonId: 2, fideId: 1002, currentUsername: "shared_acc", sourceUsername: "shared_acc", roomDate: "2026-02-24" },
    ],
    existingFideIds: new Set([1001, 1002]),
  });

  assert.deepEqual(plan.conflicts, [{ username: "shared_acc", fideIds: [1001, 1002] }]);
  assert.equal(plan.linksToUpsert.length, 0);
});

test("runEventLinkJob stops with error and writes nothing when events endpoint returns HTML or 404", async () => {
  let writes = 0;
  const db = {
    async fetchExistingFideIds() { return new Set(); },
    async fetchExistingLinks() { return new Map(); },
    async fetchExistingPlayerUsernames() { return new Set(); },
    async upsertPlayers() { writes += 1; },
    async upsertLinks() { writes += 1; },
    async applyRenames() { writes += 1; },
    async enqueuePlayers() { writes += 1; },
  };

  // HTML response on index
  await assert.rejects(
    () =>
      runEventLinkJob({
        options: parseEventLinkArgs(["--index", "2025-2026-titled-tuesday-grand-prix"]),
        db,
        delayMs: 0,
        log: () => {},
        fetchFn: async () =>
          new Response("<html><body>Blocked</body></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      }),
    /non-JSON/,
  );
  assert.equal(writes, 0);

  // 404 response on room
  await assert.rejects(
    () =>
      runEventLinkJob({
        options: parseEventLinkArgs(["--room", "missing-room"]),
        db,
        delayMs: 0,
        log: () => {},
        fetchFn: async () => new Response("Not found", { status: 404 }),
      }),
    /HTTP 404/,
  );
  assert.equal(writes, 0);
});

test("runEventLinkJob fetches missing online_players before writing links, renames, and queue", async () => {
  const operations = [];
  const db = {
    async fetchExistingFideIds() {
      return new Set([2106990, 2100001, 2900001, 2000123]);
    },
    async fetchExistingLinks() {
      return new Map();
    },
    async fetchExistingPlayerUsernames() {
      // Only mrlion3000 already exists; e_marra and others must be fetched & upserted first
      return new Set(["mrlion3000"]);
    },
    async upsertPlayers(rows) {
      operations.push({ type: "upsertPlayers", usernames: rows.map((r) => r.username) });
    },
    async upsertLinks(links) {
      operations.push({ type: "upsertLinks", links });
    },
    async applyRenames(renames, repointFrom, currentUsername) {
      operations.push({ type: "applyRenames", renames, repointFrom, currentUsername });
    },
    async enqueuePlayers(usernames) {
      operations.push({ type: "enqueuePlayers", usernames });
    },
  };

  const fetchFn = async (url) => {
    if (url.endsWith("/events/v1/api/index/2025-2026-titled-tuesday-grand-prix")) {
      return new Response(
        JSON.stringify({
          index: { slug: "2025-2026-titled-tuesday-grand-prix" },
          rooms: [{ slug: "2026-titled-tuesday-blitz-february-17", startAt: "2026-02-17T13:55:00.000Z" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/events/v1/api/room/2026-titled-tuesday-blitz-february-17")) {
      return new Response(JSON.stringify(ROOM_FIXTURE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/pub/player/slowdgehammer") || url.endsWith("/pub/player/slowdgehammer/tournaments")) {
      return new Response("Not Found", { status: 404 });
    }
    if (url.endsWith("/pub/player/mrlion3000/tournaments")) {
      return new Response(
        JSON.stringify({
          finished: [
            { "@id": "https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393")) {
      return new Response(
        JSON.stringify({
          rounds: ["https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393/1"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393/1")) {
      return new Response(
        JSON.stringify({
          groups: ["https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393/1/1"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393/1/1")) {
      return new Response(JSON.stringify({ games: PUBAPI_GAMES_FIXTURE }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    const playerMatch = url.match(/\/pub\/player\/([^/]+)$/);
    if (playerMatch) {
      const uname = decodeURIComponent(playerMatch[1]);
      return new Response(
        JSON.stringify({
          username: uname === "e_marra" ? "E_Marra" : uname,
          player_id: 1000 + uname.length,
          name: uname,
          country: "https://api.chess.com/pub/country/BR",
          last_online: 1771344000,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`Unexpected fetch URL in test: ${url}`);
  };

  const { summary } = await runEventLinkJob({
    options: parseEventLinkArgs(["--index", "2025-2026-titled-tuesday-grand-prix"]),
    db,
    fetchFn,
    delayMs: 0,
    now: () => "2026-12-01T00:00:00.000Z",
    log: () => {},
  });

  assert.equal(summary.rooms, 1);
  assert.equal(summary.linksUpserted, 5);
  assert.equal(summary.renamesUpserted, 1);

  // upsertPlayers must happen BEFORE upsertLinks
  const types = operations.map((op) => op.type);
  assert.deepEqual(types, ["upsertPlayers", "upsertLinks", "applyRenames", "enqueuePlayers"]);
  assert.equal(operations[0].usernames.includes("e_marra"), true);
  assert.equal(operations[0].usernames.includes("mrlion3000"), false);
});

test("runEventLinkJob never writes opted-out accounts, including a renamed player_id match", async () => {
  const operations = [];
  const db = {
    async fetchOptouts() {
      // e_marra's fetched profile has player_id 1000 + "e_marra".length = 1007:
      // opted out under an old username, recognised here by player_id.
      return [{ source: "chesscom", username: "some_old_name", player_id: 1007 }];
    },
    async fetchExistingFideIds() {
      return new Set([2106990, 2100001, 2900001, 2000123]);
    },
    async fetchExistingLinks() {
      return new Map();
    },
    async fetchExistingPlayerUsernames() {
      return new Set(["mrlion3000"]);
    },
    async upsertPlayers(rows) {
      operations.push({ type: "upsertPlayers", usernames: rows.map((r) => r.username) });
    },
    async upsertLinks(links) {
      operations.push({ type: "upsertLinks", links });
    },
    async applyRenames(renames, repointFrom, currentUsername) {
      operations.push({ type: "applyRenames", renames, repointFrom, currentUsername });
    },
    async enqueuePlayers(usernames) {
      operations.push({ type: "enqueuePlayers", usernames });
    },
  };

  const fetchFn = async (url) => {
    if (url.endsWith("/events/v1/api/index/2025-2026-titled-tuesday-grand-prix")) {
      return new Response(
        JSON.stringify({
          index: { slug: "2025-2026-titled-tuesday-grand-prix" },
          rooms: [{ slug: "2026-titled-tuesday-blitz-february-17", startAt: "2026-02-17T13:55:00.000Z" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/events/v1/api/room/2026-titled-tuesday-blitz-february-17")) {
      return new Response(JSON.stringify(ROOM_FIXTURE), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.endsWith("/pub/player/slowdgehammer") || url.endsWith("/pub/player/slowdgehammer/tournaments")) {
      return new Response("Not Found", { status: 404 });
    }
    if (url.endsWith("/pub/player/mrlion3000/tournaments")) {
      return new Response(
        JSON.stringify({
          finished: [
            { "@id": "https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393" },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393")) {
      return new Response(
        JSON.stringify({
          rounds: ["https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393/1"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393/1")) {
      return new Response(
        JSON.stringify({
          groups: ["https://api.chess.com/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393/1/1"],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (url.endsWith("/pub/tournament/titled-tuesday-blitz-february-17-2026-6221393/1/1")) {
      return new Response(JSON.stringify({ games: PUBAPI_GAMES_FIXTURE }), {
        status: 200,
        headers: { "content-type": "application/json" } },
      );
    }
    const playerMatch = url.match(/\/pub\/player\/([^/]+)$/);
    if (playerMatch) {
      const uname = decodeURIComponent(playerMatch[1]);
      return new Response(
        JSON.stringify({
          username: uname === "e_marra" ? "E_Marra" : uname,
          player_id: 1000 + uname.length,
          name: uname,
          country: "https://api.chess.com/pub/country/BR",
          last_online: 1771344000,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    throw new Error(`Unexpected fetch URL in test: ${url}`);
  };

  const { summary, plan } = await runEventLinkJob({
    options: parseEventLinkArgs(["--index", "2025-2026-titled-tuesday-grand-prix"]),
    db,
    fetchFn,
    delayMs: 0,
    now: () => "2026-12-01T00:00:00.000Z",
    log: () => {},
  });

  assert.equal(summary.linksUpserted, 4);
  assert.equal(summary.renamesUpserted, 0);

  const types = operations.map((op) => op.type);
  assert.deepEqual(types, ["upsertPlayers", "upsertLinks", "enqueuePlayers"]);
  assert.equal(operations[0].usernames.includes("e_marra"), false);
  assert.equal(operations[0].usernames.includes("iassenpelev"), true);
  assert.equal(plan.linksToUpsert.some((l) => l.username === "e_marra"), false);
  assert.equal(plan.queueUsernames.includes("e_marra"), false);
});

test("findMatchingTournamentUrls handles padded days and two tournaments on one date", async () => {
  const { findMatchingTournamentUrls } = await import("./chesscom-events.mjs");
  const urls = findMatchingTournamentUrls(
    {
      finished: [
        { "@id": "https://api.chess.com/pub/tournament/titled-tuesday-blitz-november-03-2026-31201855" },
        { "@id": "https://api.chess.com/pub/tournament/titled-tuesday-blitz-november-03-2026-31201999" },
        { "@id": "https://api.chess.com/pub/tournament/titled-tuesday-blitz-november-10-2026-31221249" },
      ],
    },
    "2026-11-03",
  );
  assert.deepEqual(urls, [
    "https://api.chess.com/pub/tournament/titled-tuesday-blitz-november-03-2026-31201855",
    "https://api.chess.com/pub/tournament/titled-tuesday-blitz-november-03-2026-31201999",
  ]);
});
