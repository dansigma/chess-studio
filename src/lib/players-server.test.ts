// SIG-1029: studio results depend on the caller's session and must never be
// shared through the process-wide games cache; lichess caching is unchanged.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types.ts";

function hit(id: string, source: PlayerHit["source"]): PlayerHit {
  return { id, source, username: id, displayName: id, subtitle: source };
}

const state = {
  viewer: "A",
  studioCalls: 0,
  lichessCalls: 0,
  studioCount: 1,
  failLichess: false,
  failChesscom: false,
  chesscomPartial: false,
  failStudio: false,
  failIndex: false,
  indexHits: [] as PlayerHit[],
  renameHit: null as PlayerHit | null,
  chesscomHits: null as PlayerHit[] | null,
  lichessHits: null as PlayerHit[] | null,
  studioHits: null as PlayerHit[] | null,
  queueCalls: [] as Array<{ source: string; usernames: readonly string[]; reason: string }>,
  throwOnQueue: false,
};

function game(id: string, playedAt: number): PlayerGame {
  return {
    id,
    winner: null,
    whiteName: "w",
    whiteRating: null,
    blackName: "b",
    blackRating: null,
    year: null,
    month: null,
    event: null,
    eco: null,
    opening: null,
    color: "white",
    playerResult: null,
    playedAt,
  };
}

mock.module("@/src/lib/players/studio.ts", {
  namedExports: {
    searchStudioDatabase: async () => {
      if (state.failStudio) {
        throw new Error("studio down");
      }
      return state.studioHits ?? [hit("studio:club-night", "studio")];
    },
    studioGames: async () => {
      state.studioCalls += 1;
      if (state.studioCount > 1) {
        return Array.from({ length: state.studioCount }, (_, i) => game(`s${i}`, i));
      }
      return [game(`private-${state.viewer}`, 1)];
    },
  },
});
mock.module("@/src/lib/players/lichess.ts", {
  namedExports: {
    searchLichess: async () => {
      if (state.failLichess) {
        throw new Error("lichess down");
      }
      return state.lichessHits ?? [hit("lichess:hikaru", "lichess")];
    },
    lichessGames: async () => {
      state.lichessCalls += 1;
      return [game("li1", 1)];
    },
  },
});
mock.module("@/src/lib/players/chesscom.ts", {
  namedExports: {
    searchChesscom: async () => {
      if (state.failChesscom) {
        throw new Error("chesscom down");
      }
      return state.chesscomHits ?? [hit("chesscom:hikaru", "chesscom")];
    },
    chesscomGamesDetailed: async () => ({ games: [], partial: state.chesscomPartial }),
  },
});
mock.module("@/src/lib/players/online-index.ts", {
  namedExports: {
    searchOnlineIndex: async () => {
      if (state.failIndex) {
        throw new Error("index down");
      }
      return state.indexHits;
    },
    resolveOnlinePlayerRename: async () => {
      if (state.failIndex) {
        throw new Error("index down");
      }
      return state.renameHit;
    },
    queueOnlinePlayers: async (source: string, usernames: readonly string[], reason: string) => {
      state.queueCalls.push({ source, usernames, reason });
      if (state.throwOnQueue) {
        throw new Error("queue rpc exploded");
      }
      return usernames.length;
    },
    deferBackgroundWork: async (work: () => Promise<unknown>) => {
      try {
        await work();
      } catch {
        // swallowed like production deferBackgroundWork
      }
    },
  },
});
mock.module("@/src/lib/players/fide.ts", { namedExports: { searchFidePlayers: async () => [] } });

const { loadPlayerGames, searchPlayers } = await import("@/src/lib/players-server.ts");

test("studio games are never shared between sessions", async () => {
  state.viewer = "A";
  const a = await loadPlayerGames("studio", "Carlsen");
  state.viewer = "B";
  const b = await loadPlayerGames("studio", "Carlsen");
  assert.deepEqual(a.games.map((g) => g.id), ["private-A"]);
  assert.deepEqual(b.games.map((g) => g.id), ["private-B"]);
  assert.equal(state.studioCalls, 2);
});

test("studio results are capped at MAX_PLAYER_GAMES", async () => {
  state.studioCount = 150;
  const res = await loadPlayerGames("studio", "Capped");
  state.studioCount = 1;
  assert.equal(res.games.length, 100);
  assert.equal(res.truncated, true);
  assert.equal(res.notice, "Showing the 100 most recent Studio games.");
  assert.equal(res.games[0].id, "s149", "most recent kept");
});

test("lichess results are still cached", async () => {
  await loadPlayerGames("lichess", "Hikaru");
  const again = await loadPlayerGames("lichess", "hikaru", "Hikaru N");
  assert.equal(state.lichessCalls, 1);
  assert.equal(again.player.displayName, "Hikaru N");
});

test("searchPlayers merges all sources with no failures", async () => {
  state.failLichess = false;
  state.failChesscom = false;
  state.failStudio = false;
  const result = await searchPlayers("hikaru");
  assert.deepEqual(result.failedSources, []);
  assert.deepEqual(
    result.players.map((player) => player.id),
    ["studio:club-night", "chesscom:hikaru", "lichess:hikaru"],
  );
});

test("searchPlayers reports the one source that failed", async () => {
  state.failLichess = true;
  state.failChesscom = false;
  state.failStudio = false;
  try {
    const result = await searchPlayers("hikaru");
    assert.deepEqual(result.failedSources, ["lichess"]);
    assert.deepEqual(
      result.players.map((player) => player.id),
      ["studio:club-night", "chesscom:hikaru"],
    );
  } finally {
    state.failLichess = false;
  }
});

test("searchPlayers reports all three sources when every source fails", async () => {
  state.failLichess = true;
  state.failChesscom = true;
  state.failStudio = true;
  try {
    const result = await searchPlayers("hikaru");
    assert.deepEqual(result.players, []);
    assert.deepEqual(result.failedSources, ["lichess", "chesscom", "studio"]);
  } finally {
    state.failLichess = false;
    state.failChesscom = false;
    state.failStudio = false;
  }
});

test("searchPlayers returns empty without failures for short queries", async () => {
  const result = await searchPlayers("x");
  assert.deepEqual(result, { players: [], failedSources: [] });
});

test("loadPlayerGames exposes partial and does not cache it when Chess.com months were skipped", async () => {
  state.chesscomPartial = true;
  try {
    const first = await loadPlayerGames("chesscom", "partial-user");
    assert.equal(first.partial, true);
    assert.match(first.notice ?? "", /Chess\.com months could not be loaded/);
    state.chesscomPartial = false;
    const second = await loadPlayerGames("chesscom", "partial-user");
    assert.equal(second.partial, undefined);
    assert.equal(second.notice, undefined);
  } finally {
    state.chesscomPartial = false;
  }
});

test("searchPlayers dedupes index and live hits with index winning", async () => {
  state.indexHits = [
    {
      id: "chesscom:marreta84",
      source: "chesscom",
      username: "marreta84",
      displayName: "FM Eduardo Marra",
      subtitle: "Chess.com · marreta84",
      title: "FM",
    },
    {
      id: "lichess:plogrinder",
      source: "lichess",
      username: "plogrinder",
      displayName: "FM EDUARDO MARRA",
      subtitle: "Lichess · PloGrinder",
      title: "FM",
    },
  ];
  state.chesscomHits = [
    {
      id: "chesscom:marreta84",
      source: "chesscom",
      username: "marreta84",
      displayName: "marreta84",
      subtitle: "Chess.com · marreta84",
    },
  ];
  state.lichessHits = [];
  state.studioHits = [];
  try {
    const result = await searchPlayers("marra, eduardo");
    assert.deepEqual(result.failedSources, []);
    assert.deepEqual(
      result.players.map((p) => ({ id: p.id, displayName: p.displayName })),
      [
        { id: "chesscom:marreta84", displayName: "FM Eduardo Marra" },
        { id: "lichess:plogrinder", displayName: "FM EDUARDO MARRA" },
      ],
    );
  } finally {
    state.indexHits = [];
    state.chesscomHits = null;
    state.lichessHits = null;
    state.studioHits = null;
  }
});

test("searchPlayers swallows index failures without affecting live results or failedSources", async () => {
  state.failIndex = true;
  state.failLichess = false;
  state.failChesscom = false;
  state.failStudio = false;
  try {
    const result = await searchPlayers("hikaru");
    assert.deepEqual(result.failedSources, []);
    assert.deepEqual(
      result.players.map((player) => player.id),
      ["studio:club-night", "chesscom:hikaru", "lichess:hikaru"],
    );
  } finally {
    state.failIndex = false;
  }
});

test("searchPlayers ranks titled accounts before untitled ones across index and live hits", async () => {
  state.indexHits = [
    {
      id: "chesscom:e_marra",
      source: "chesscom",
      username: "e_marra",
      displayName: "E_Marra",
      subtitle: "Chess.com · E_Marra",
    },
    {
      id: "lichess:edumarra",
      source: "lichess",
      username: "edumarra",
      displayName: "Luis Eduardo Marra",
      subtitle: "Lichess · Edumarra",
    },
    {
      id: "lichess:plogrinder",
      source: "lichess",
      username: "plogrinder",
      displayName: "FM EDUARDO MARRA",
      subtitle: "Lichess · PloGrinder",
      title: "FM",
    },
    {
      id: "chesscom:marreta84",
      source: "chesscom",
      username: "marreta84",
      displayName: "FM Eduardo Marra",
      subtitle: "Chess.com · marreta84",
      title: "FM",
    },
  ];
  state.chesscomHits = [];
  state.lichessHits = [];
  state.studioHits = [];
  try {
    const result = await searchPlayers("marra, eduardo");
    assert.deepEqual(
      result.players.map((p) => p.id),
      ["chesscom:marreta84", "lichess:plogrinder", "chesscom:e_marra", "lichess:edumarra"],
    );
  } finally {
    state.indexHits = [];
    state.chesscomHits = null;
    state.lichessHits = null;
    state.studioHits = null;
  }
});

test("searchPlayers lets rename hit win dedupe over plain index and live hits", async () => {
  state.renameHit = {
    id: "chesscom:e_marra",
    source: "chesscom",
    username: "e_marra",
    displayName: "E_Marra",
    subtitle: "Chess.com · E_Marra",
    formerUsername: "slowdgehammer",
  };
  state.indexHits = [
    {
      id: "chesscom:e_marra",
      source: "chesscom",
      username: "e_marra",
      displayName: "E_Marra",
      subtitle: "Chess.com · E_Marra",
    },
  ];
  state.chesscomHits = [
    {
      id: "chesscom:e_marra",
      source: "chesscom",
      username: "e_marra",
      displayName: "e_marra",
      subtitle: "Chess.com · e_marra",
    },
  ];
  state.lichessHits = [];
  state.studioHits = [];
  try {
    const result = await searchPlayers("slowdgehammer");
    assert.equal(result.players.length, 1);
    assert.equal(result.players[0].id, "chesscom:e_marra");
    assert.equal(result.players[0].formerUsername, "slowdgehammer");
  } finally {
    state.renameHit = null;
    state.indexHits = [];
    state.chesscomHits = null;
    state.lichessHits = null;
    state.studioHits = null;
  }
});

test("searchPlayers queues only live Chess.com and Lichess hits with reason search", async () => {
  state.queueCalls = [];
  state.indexHits = [hit("chesscom:from-index", "chesscom")];
  state.renameHit = hit("chesscom:from-rename", "chesscom");
  state.studioHits = [hit("studio:local", "studio")];
  state.chesscomHits = [hit("eduardomarra", "chesscom")];
  state.lichessHits = [hit("edumarra", "lichess")];
  try {
    await searchPlayers("eduardomarra");
    assert.deepEqual(state.queueCalls, [
      { source: "chesscom", usernames: ["eduardomarra"], reason: "search" },
      { source: "lichess", usernames: ["edumarra"], reason: "search" },
    ]);
  } finally {
    state.queueCalls = [];
    state.indexHits = [];
    state.renameHit = null;
    state.studioHits = null;
    state.chesscomHits = null;
    state.lichessHits = null;
  }
});

test("searchPlayers returns results unchanged when queueOnlinePlayers throws", async () => {
  state.queueCalls = [];
  state.throwOnQueue = true;
  state.chesscomHits = [hit("eduardomarra", "chesscom")];
  state.lichessHits = [];
  state.studioHits = [];
  try {
    const result = await searchPlayers("eduardomarra");
    assert.equal(result.players.length, 1);
    assert.equal(result.players[0].username, "eduardomarra");
    assert.deepEqual(result.failedSources, []);
  } finally {
    state.throwOnQueue = false;
    state.queueCalls = [];
    state.chesscomHits = null;
    state.lichessHits = null;
    state.studioHits = null;
  }
});
