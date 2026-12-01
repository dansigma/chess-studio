import assert from "node:assert/strict";
import test from "node:test";
import { hitFromLichessUser, lichessGames, lichessGamesSince, lichessWinner, searchLichess } from "./lichess.ts";
import { NoPublicGamesError } from "./shared.ts";
import { mockFetch } from "@/src/test-utils/route-test.ts";
import { UpstreamPayloadTooLargeError } from "../read-capped.ts";

test("hitFromLichessUser builds a Lichess hit with a title and real name", () => {
  const hit = hitFromLichessUser(
    {
      id: "plogrinder",
      username: "PloGrinder",
      title: "FM",
      profile: { realName: "EDUARDO MARRA" },
    },
    "fallback",
  );
  assert.deepEqual(hit, {
    id: "lichess:plogrinder",
    source: "lichess",
    username: "plogrinder",
    displayName: "FM EDUARDO MARRA",
    subtitle: "Lichess · PloGrinder",
    title: "FM",
  });
});

test("hitFromLichessUser falls back to username when profile.realName is missing, blank, or has no letters", () => {
  assert.deepEqual(
    hitFromLichessUser({ id: "plogrinder", username: "PloGrinder", title: "FM" }, "fallback"),
    {
      id: "lichess:plogrinder",
      source: "lichess",
      username: "plogrinder",
      displayName: "FM PloGrinder",
      subtitle: "Lichess · PloGrinder",
      title: "FM",
    },
  );
  assert.equal(
    hitFromLichessUser(
      { id: "plogrinder", username: "PloGrinder", profile: { realName: "   " } },
      "fallback",
    )?.displayName,
    "PloGrinder",
  );
  assert.equal(
    hitFromLichessUser(
      { id: "plogrinder", username: "PloGrinder", profile: { realName: "12345" } },
      "fallback",
    )?.displayName,
    "PloGrinder",
  );
});

test("hitFromLichessUser falls back to the query when the payload has no names", () => {
  const hit = hitFromLichessUser({}, "Hikaru");
  assert.equal(hit?.username, "Hikaru");
  assert.equal(hit?.displayName, "Hikaru");
  assert.equal(hit?.subtitle, "Lichess · Hikaru");
});

test("searchLichess hydrates autocomplete results with profile.realName", async (t) => {
  mockFetch(t, (url) => {
    if (url.includes("lichess.org/api/user/")) {
      return new Response("{}", { status: 404 });
    }
    if (url.includes("lichess.org/api/player/autocomplete")) {
      return new Response(
        JSON.stringify({ result: [{ id: "plogrinder", name: "PloGrinder" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (url.includes("lichess.org/api/users")) {
      return new Response(
        JSON.stringify([
          {
            id: "plogrinder",
            username: "PloGrinder",
            title: "FM",
            profile: { realName: "EDUARDO MARRA" },
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return null;
  });

  const hits = await searchLichess("plogr");
  assert.deepEqual(hits, [
    {
      id: "lichess:plogrinder",
      source: "lichess",
      username: "plogrinder",
      displayName: "FM EDUARDO MARRA",
      subtitle: "Lichess · PloGrinder",
      title: "FM",
    },
  ]);
});

test("hitFromLichessUser returns null for closed or empty accounts", () => {
  assert.equal(hitFromLichessUser({ id: "someone", disabled: true }, "someone"), null);
  assert.equal(hitFromLichessUser({}, ""), null);
});

test("lichessWinner prefers the declared winner then draw statuses", () => {
  assert.equal(lichessWinner({ winner: "white" }), "white");
  assert.equal(lichessWinner({ winner: "black" }), "black");
  assert.equal(lichessWinner({ status: "draw" }), "draw");
  assert.equal(lichessWinner({ status: "stalemate" }), "draw");
  assert.equal(lichessWinner({ status: "started" }), null);
});

test("lichessGames skips malformed NDJSON lines and returns valid games", async (t) => {
  const g1 = {
    id: "game1",
    createdAt: 1700000000000,
    speed: "blitz",
    players: {
      white: { user: { name: "Magnus", id: "drnykterstein" }, rating: 2800 },
      black: { user: { name: "Hikaru", id: "hikaru" }, rating: 2800 },
    },
    winner: "white",
  };
  const g2 = {
    id: "game2",
    createdAt: 1700001000000,
    speed: "rapid",
    players: {
      white: { user: { name: "Hikaru", id: "hikaru" }, rating: 2800 },
      black: { user: { name: "Magnus", id: "drnykterstein" }, rating: 2800 },
    },
    winner: "black",
  };

  mockFetch(t, (url) => {
    if (url.includes("api/games/user/hikaru")) {
      const ndjson = [
        JSON.stringify(g1),
        "MALFORMED_NON_JSON_LINE",
        JSON.stringify(g2),
        "",
      ].join("\n");
      return new Response(ndjson, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
    }
    return null;
  });

  const games = await lichessGames("hikaru");
  assert.equal(games.length, 2);
  assert.equal(games[0].id, "game1");
  assert.equal(games[1].id, "game2");
});

test("lichessGames maps rated and speed to rated and timeClass", async (t) => {
  mockFetch(t, (url) => {
    if (url.includes("api/games/user/hikaru")) {
      const ndjson = [
        JSON.stringify({
          id: "rated1",
          createdAt: 1700000000000,
          rated: true,
          speed: "blitz",
          moves: "e4 e5",
          players: {
            white: { user: { name: "Hikaru", id: "hikaru" }, rating: 2800 },
            black: { user: { name: "Magnus", id: "drnykterstein" }, rating: 2850 },
          },
          winner: "white",
        }),
        JSON.stringify({
          id: "unrated1",
          createdAt: 1700001000000,
          moves: "d4 d5",
          players: {
            white: { user: { name: "Magnus", id: "drnykterstein" }, rating: 2850 },
            black: { user: { name: "Hikaru", id: "hikaru" }, rating: 2800 },
          },
          winner: "black",
        }),
      ].join("\n");
      return new Response(ndjson, { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
    }
    return null;
  });

  const games = await lichessGames("hikaru");
  assert.equal(games[0]?.rated, true);
  assert.equal(games[0]?.timeClass, "blitz");
  assert.equal(games[1]?.rated, null);
  assert.equal(games[1]?.timeClass, null);
});

test("lichessGamesSince sends since and max params", async (t) => {
  const seen: string[] = [];
  mockFetch(t, (url) => {
    if (url.includes("api/games/user/hikaru")) {
      seen.push(url);
      return new Response("", { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
    }
    return null;
  });

  await lichessGamesSince("hikaru", 1_700_000_000_000, 200);
  assert.equal(seen.length, 1);
  const params = new URL(seen[0] ?? "").searchParams;
  assert.equal(params.get("since"), "1700000000000");
  assert.equal(params.get("max"), "200");
});

test("lichessGamesSince omits since when sinceMs is zero", async (t) => {
  const seen: string[] = [];
  mockFetch(t, (url) => {
    if (url.includes("api/games/user/hikaru")) {
      seen.push(url);
      return new Response("", { status: 200, headers: { "Content-Type": "application/x-ndjson" } });
    }
    return null;
  });

  await lichessGamesSince("hikaru", 0, 80);
  assert.equal(seen.length, 1);
  const params = new URL(seen[0] ?? "").searchParams;
  assert.equal(params.get("since"), null);
  assert.equal(params.get("max"), "80");
});

test("lichessGames throws NoPublicGamesError on a 404 response", async (t) => {
  mockFetch(t, (url) => {
    if (url.includes("api/games/user/hikaru")) {
      return new Response("{}", { status: 404, headers: { "Content-Type": "application/json" } });
    }
    return null;
  });

  await assert.rejects(
    async () => {
      await lichessGames("hikaru");
    },
    (err: unknown) => err instanceof NoPublicGamesError,
  );
});

test("lichessGames throws UpstreamPayloadTooLargeError when response exceeds cap", async (t) => {
  mockFetch(t, (url) => {
    if (url.includes("api/games/user/hikaru")) {
      return new Response("x".repeat(2 * 1024 * 1024 + 100), {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" },
      });
    }
    return null;
  });

  await assert.rejects(
    async () => {
      await lichessGames("hikaru");
    },
    (err: unknown) => err instanceof UpstreamPayloadTooLargeError,
  );
});


test("lichessGamesSince requests clocks and stores them as [%clk] with TimeControl", async (t) => {
  const seen: string[] = [];
  mockFetch(t, (url) => {
    if (url.includes("api/games/user/hikaru")) {
      seen.push(url);
      return new Response(
        JSON.stringify({
          id: "c1",
          createdAt: 1700000000000,
          moves: "e4 e5 Nf3",
          clocks: [18000, 17990, 17850],
          clock: { initial: 180, increment: 2, totalTime: 260 },
          players: {
            white: { user: { name: "Hikaru", id: "hikaru" }, rating: 2800 },
            black: { user: { name: "Magnus", id: "drnykterstein" }, rating: 2850 },
          },
          winner: "white",
        }),
        { status: 200 },
      );
    }
    return null;
  });
  const games = await lichessGamesSince("hikaru", 0, 10);
  assert.match(seen[0] ?? "", /clocks=true/);
  const pgn = games[0]?.pgn ?? "";
  assert.ok(pgn.includes("1. e4 {[%clk 0:03:00]} e5 {[%clk 0:02:59.9]} 2. Nf3 {[%clk 0:02:58.5]}"));
  assert.ok(pgn.includes('[TimeControl "180+2"]'));
});

test("lichess games without clocks keep the old PGN shape", async (t) => {
  mockFetch(t, (url) => {
    if (url.includes("api/games/user/hikaru")) {
      return new Response(
        JSON.stringify({
          id: "c2",
          createdAt: 1700000000000,
          moves: "e4 e5",
          players: {
            white: { user: { name: "Hikaru", id: "hikaru" } },
            black: { user: { name: "Magnus", id: "drnykterstein" } },
          },
        }),
        { status: 200 },
      );
    }
    return null;
  });
  const pgn = (await lichessGamesSince("hikaru", 0, 10))[0]?.pgn ?? "";
  assert.ok(!pgn.includes("%clk"));
  assert.ok(!pgn.includes("TimeControl"));
  assert.ok(pgn.includes("1. e4 e5"));
});
