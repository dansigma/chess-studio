import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { mock } from "node:test";
import { gunzipSync } from "node:zlib";
import { Chess } from "chess.js";
import * as manifestModule from "@/src/lib/xd-database/manifest";
import { XdDatabaseReader, type XdRangeSource } from "@/src/lib/xd-database/reader";

mock.module("@/src/lib/xd-database/manifest", {
  namedExports: { ...manifestModule, XD_DATABASE_VERSION: 5, XD_DATABASE_PREFIX: "xd-database/v5/" },
});
const { GET: tree } = await import("./tree/route");
const { GET: games } = await import("./games/route");
const { GET: game } = await import("./game/[id]/route");
const { loadXdGamePgn } = await import("@/src/lib/xd-database/client");

const fixture = new URL("./fixtures/v5/", import.meta.url);
const source = (legacyTree = false): XdRangeSource => async (file, range) => {
  const name = legacyTree && file.startsWith("tree.") ? `legacy-${file}` : file;
  const bytes = file === "cold.idx"
    ? gunzipSync(readFileSync(new URL("cold.idx.gz", fixture)))
    : readFileSync(new URL(name, fixture));
  return range ? bytes.subarray(range.start, range.end) : bytes;
};

const reads: string[] = [];
const host = globalThis as typeof globalThis & { __CF_ENV?: Record<string, unknown> };
host.__CF_ENV = {
  RL_60_MIN: { limit: async () => ({ success: true }) },
  XD_DATABASE: {
    async get(key: string, options?: { range: { offset: number; length: number } }) {
      reads.push(key);
      const [, version, file] = key.split("/");
      assert.equal(version, "v5");
      const range = options?.range;
      const bytes = await source()(file as Parameters<XdRangeSource>[0], range && {
        start: range.offset, end: range.offset + range.length,
      });
      return { arrayBuffer: async () => Uint8Array.from(bytes).buffer };
    },
  },
};

function fen(sans: string) {
  const board = new Chess();
  for (const san of sans.split(" ")) board.move(san);
  return board.fen();
}

const repeat = " Nb1 Ng8 Nc3 Nf6".repeat(12);
const deep = fen("c4 e5 Nc3 Nf6" + repeat + " d4");
const transposed = fen("c4 Nf6 Nc3 e5" + repeat + " d4");

async function stats(position: string) {
  const response = await tree(new Request(`https://app.test/api/xd-database/tree?${new URLSearchParams({ fen: position })}`));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.index, true);
  return { total: body.total, moves: body.moves };
}

test("all-ply tree aggregates transpositions and includes games that end at the position", async () => {
  assert.equal(deep.split(" ").at(-1), "27");
  const expected = {
    total: 3,
    moves: [{ uci: "e5d4", white: 1, draws: 1, black: 0, averageRating: 2301, lastYear: 0 }],
  };
  assert.deepEqual(await stats(deep), expected);
  assert.deepEqual(await stats(transposed), expected);
  const repeated = await stats(fen("c4 e5 Nc3 Nf6" + repeat));
  assert.equal(repeated.total, 3);
  assert.equal(repeated.moves[0].uci, "c3b1");
  assert.equal(repeated.moves.length, 1, "the first continuation wins over later repetitions");
});

test("cold tree returns a game's legal continuation, counts terminal games and rejects absent positions", async () => {
  assert.deepEqual(await stats(fen("c4 c5")), {
    total: 1,
    moves: [{ uci: "g2g3", white: 0, draws: 0, black: 1, averageRating: 2475, lastYear: 0 }],
  });
  assert.deepEqual(await stats(fen("c4 c5 g3")), { total: 1, moves: [] });
  assert.deepEqual(await stats(fen("a4 a5")), { total: 0, moves: [] });
});

test("reader selects the tree decoder from the directory version", async () => {
  const legacy = new XdDatabaseReader(source(true));
  const allPly = new XdDatabaseReader(source());
  assert.equal(await legacy.maxPly(), 50);
  assert.equal(await allPly.maxPly(), Infinity);
  assert.equal((await legacy.positionByFen(new Chess().fen()))?.total, 4);
  assert.equal((await allPly.positionByFen(new Chess().fen()))?.total, 4);
  assert.equal(await legacy.positionByFen(deep), null);
  assert.equal((await allPly.positionByFen(deep))?.total, 3);
});

test("active v5 serves v4 game citations with the same PGN", async () => {
  const params = { params: Promise.resolve({ id: "0" }) };
  const fetchGame: typeof fetch = async (input) => game(new Request(new URL(String(input), "https://app.test")), params);
  const pgn = await loadXdGamePgn("0", undefined, fetchGame, 4);
  assert.match(pgn, /\[White "Lima, Bruno"\]/);
  assert.equal(pgn, await loadXdGamePgn("0", undefined, fetchGame, 5));
  assert.equal(pgn, await loadXdGamePgn("0", undefined, fetchGame));
  assert.ok(reads.some((key) => key === "xd-database/v5/games.bin"));
  assert.equal((await fetchGame("/api/xd-database/game/0?release=6")).status, 400);
  assert.equal(manifestModule.xdGameStorageRelease("3", 5), 3);
  assert.equal(manifestModule.xdGameStorageRelease("5", 4), null);
});

test("v5 games keep strength order unfiltered and newest-first for player searches", async () => {
  const start = new Chess().fen();
  const unfiltered = await (await games(new Request(`https://app.test/api/xd-database/games?${new URLSearchParams({ fen: start })}`))).json();
  assert.deepEqual(unfiltered.games.map(({ id }: { id: number }) => id), [0, 1, 2, 3]);

  const multi = await (await games(new Request(`https://app.test/api/xd-database/games?${new URLSearchParams({ fen: start, playerQuery: "s" })}`))).json();
  assert.equal(multi.players.length, 2);
  assert.deepEqual(multi.games.map(({ id }: { id: number }) => id), [2, 1]);
  assert.equal(multi.nextCursor, null);

  const atDeep = await (await games(new Request(`https://app.test/api/xd-database/games?${new URLSearchParams({ fen: deep, playerQuery: "s" })}`))).json();
  assert.deepEqual(atDeep.games.map(({ id }: { id: number }) => id), [2]);

  const badCursor = await games(new Request(`https://app.test/api/xd-database/games?${new URLSearchParams({ fen: start, playerQuery: "s", cursor: "0-0" })}`));
  assert.equal(badCursor.status, 400);
});
