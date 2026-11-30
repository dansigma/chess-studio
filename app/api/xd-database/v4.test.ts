import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { Chess } from "chess.js";
import { dateNumber } from "@/src/lib/xd-database/format";
import { XD_DATABASE_PREFIX } from "@/src/lib/xd-database/manifest";
import { treeKeyOfFen, XdDatabaseReader, type XdFileName, type XdRangeSource } from "@/src/lib/xd-database/reader";
import { GET as games } from "./games/route";
import { GET as players } from "./players/route";
import { GET as tree } from "./tree/route";

const fixture = new URL("./fixtures/v4/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("manifest.json", fixture), "utf8"));
const files = new Map(Object.keys(manifest.files).map((file) => [file, file === "cold.idx"
  ? gunzipSync(readFileSync(new URL("cold.idx.gz", fixture)))
  : readFileSync(new URL(file, fixture))]));
files.set("manifest.json", Buffer.from(JSON.stringify(manifest)));

const reads: { file: XdFileName; start: number; end: number }[] = [];
const source: XdRangeSource = async (file, range) => {
  const bytes = files.get(file);
  assert.ok(bytes, file);
  const { start, end } = range ?? { start: 0, end: bytes.length };
  assert.ok(end - start <= 65536, `${file}: ${end - start}`);
  assert.ok(start >= 0 && end <= bytes.length, file);
  if (file.endsWith(".bin") && file !== "rating-cuts.bin") assert.ok(range, file);
  reads.push({ file, start, end });
  return bytes.subarray(start, end);
};

const host = globalThis as typeof globalThis & { __CF_ENV?: Record<string, unknown> };
host.__CF_ENV = {
  RL_60_MIN: { limit: async () => ({ success: true }) },
  XD_DATABASE: {
    async get(key: string, options?: { range: { offset: number; length: number } }) {
      assert.ok(key.startsWith(XD_DATABASE_PREFIX));
      const range = options?.range;
      const bytes = await source(key.slice(XD_DATABASE_PREFIX.length) as XdFileName, range && {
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

const transposed = fen("e4 e5 Nf3 Nc6");
const deep = fen(["c4 e5 Nc3 Nf6", ...Array(12).fill("Nb1 Ng8 Nc3 Nf6"), "d4"].join(" "));

let requestId = 0;
function request(route: string, params: Record<string, string>) {
  return new Request(`https://app.test/api/xd-database/${route}?${new URLSearchParams(params)}`, {
    headers: { "cf-connecting-ip": `2001:db8::${(++requestId).toString(16)}` },
  });
}

async function list(fen: string, filters: Record<string, string> = {}) {
  const response = await games(request("games", { fen, ...filters }));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.index, true);
  assert.equal(body.continuation, undefined);
  return { ...body, ids: body.games.map(({ id }: { id: number }) => id) };
}

test("v4 preview, pages and blocks return the same strength order for transpositions", async () => {
  const before = reads.length;
  const first = await list(transposed);
  assert.deepEqual(first.ids, Array.from({ length: 20 }, (_, i) => i));
  assert.ok(reads.slice(before).every(({ file }) => !["warm-large.bin", "tree.bin", "position-games.bin"].includes(file)));
  const coldReads = reads.filter(({ file }) => file === "cold.idx").length;
  const alternate = await list(fen("Nf3 Nc6 e4 e5"));
  assert.deepEqual(alternate.ids, first.ids);
  assert.equal(reads.filter(({ file }) => file === "cold.idx").length, coldReads);
  const ids: number[] = [...first.ids];
  let cursor = first.nextCursor;
  while (cursor !== null) {
    const page = await list(transposed, { cursor });
    assert.equal(page.ids.length, 20);
    ids.push(...page.ids);
    cursor = page.nextCursor;
    assert.ok(ids.length <= 600);
  }
  assert.deepEqual(ids, Array.from({ length: 601 }, (_, i) => i).filter((id) => id !== 375));
});

test("rating cuts and zones prune large posting blocks before reading them", async () => {
  const before = reads.length;
  const filter = { minRating: "2300", maxRating: "2320", minYear: "2020", maxYear: "2020", result: "0-1" };
  const first = await list(transposed, filter);
  assert.deepEqual(first.ids, Array.from({ length: 20 }, (_, i) => 531 + i));
  const ranges = reads.slice(before).filter(({ file }) => file === "warm-large.bin");
  assert.equal(ranges.length, 1, "the leaf table and its blocks share one read");
  assert.deepEqual((await list(transposed, { ...filter, cursor: first.nextCursor })).ids, [551]);

  const zoneOnly = reads.length;
  const later = await list(transposed, { minYear: "2020", result: "0-1" });
  assert.equal(later.ids[0], 513);
  assert.equal(reads.slice(zoneOnly).filter(({ file }) => file === "warm-large.bin").length, 1);
  assert.deepEqual((await list(transposed, { maxYear: "0", maxRating: "0" })).ids, [600]);
  assert.deepEqual((await list(transposed, { maxYear: "0", minRating: "1" })).ids, []);
});

test("cold game past ply 50 appears for a setup FEN and ignores the continuation line", async () => {
  const setup = deep.split(" ").slice(0, 4).join(" ") + " 0 1";
  const treeBody = await (await tree(request("tree", { fen: setup }))).json();
  assert.equal(treeBody.total, 0);
  assert.equal(treeBody.index, true);
  assert.deepEqual((await list(setup, { line: "e2e4" })).ids, [375]);
  assert.deepEqual((await list(setup, { result: "1/2-1/2" })).ids, []);
});

test("player ID and playerQuery return games newest first across pages", async () => {
  const { players: [player] } = await (await players(request("players", { q: "costa camila" }))).json();
  const byId = await list(transposed, { player: player.id, color: "white" });
  assert.deepEqual(byId.ids, Array.from({ length: 20 }, (_, i) => 255 - 2 * i));
  const byName = await list(transposed, { playerQuery: "camila costa" });
  assert.deepEqual(byName.ids, byId.ids);
  const second = await list(transposed, { playerQuery: "camila costa", cursor: byName.nextCursor });
  assert.deepEqual(second.ids, Array.from({ length: 20 }, (_, i) => 215 - 2 * i));
  assert.deepEqual((await list(deep, { playerQuery: "camila costa", color: "white" })).ids, [375]);
  assert.deepEqual((await list(deep, { playerQuery: "camila costa", color: "black" })).ids, []);

  // Multi-player query merges streams newest-first without gaps or repeats.
  const reader = new XdDatabaseReader(source);
  assert.equal(await reader.hasPositionIndex(), true);
  const matched = await reader.searchPlayersByWords("s", 20);
  assert.ok(matched.length >= 2);
  const allPostings = (await Promise.all(matched.map((p) => reader.playerGameIds(p, 0, p.count)))).flat();
  const uniqueIds = [...new Set(allPostings.map(({ id }) => id))];
  const records = await reader.gamesById(uniqueIds);
  const target = treeKeyOfFen(transposed);
  const expected = records
    .filter(({ game }) => {
      const board = new Chess();
      if (treeKeyOfFen(board.fen()) === target) return true;
      for (const move of game.moves.split(" ")) {
        board.move(move);
        if (treeKeyOfFen(board.fen()) === target) return true;
      }
      return false;
    })
    .sort((a, b) => dateNumber(b.game.date) - dateNumber(a.game.date) || b.id - a.id)
    .map(({ id }) => id);
  const actual: number[] = [];
  let cursor: string | null = null;
  do {
    const page = await list(transposed, cursor ? { playerQuery: "s", cursor } : { playerQuery: "s" });
    actual.push(...page.ids);
    cursor = page.nextCursor;
  } while (cursor !== null);
  assert.deepEqual(actual, expected);
});

test("sparse player games page through popular positions newest first", async (t) => {
  const reader = new XdDatabaseReader(source);
  assert.equal(await reader.hasPositionIndex(), true);
  const [player] = await reader.searchPlayersByWords("camila costa", 1);
  const playerGameIds = XdDatabaseReader.prototype.playerGameIds;
  const rows = await reader.playerGameIds(player, 0, player.count);
  // Give the fixture player a sparse game history to exercise paging across date bands.
  const sparse = rows.filter(({ id }) => id < 60 || id === 375 || id >= 525);
  t.mock.method(XdDatabaseReader.prototype, "playerGameIds", function (
    this: XdDatabaseReader, ...args: Parameters<typeof playerGameIds>
  ) {
    if (args[0].start !== player.start) return playerGameIds.apply(this, args);
    return Promise.resolve(sparse.slice(args[1], args[1] + args[2]));
  });
  const records = await reader.gamesById(sparse.map(({ id }) => id).sort((a, b) => a - b));
  const byId = new Map(records.map((r) => [r.id, r]));
  const start = new Chess().fen();
  for (const position of [start, transposed]) {
    const target = treeKeyOfFen(position);
    const expected = sparse
      .map(({ id }) => byId.get(id)!)
      .filter(({ game }) => {
        const board = new Chess();
        const keys = [treeKeyOfFen(board.fen())];
        for (const move of game.moves.split(" ")) {
          board.move(move);
          keys.push(treeKeyOfFen(board.fen()));
        }
        return keys.includes(target);
      })
      .map(({ id }) => id);
    const before = reads.length;
    const filter: Record<string, string> = position === start ? { playerQuery: "camila costa" } : { player: player.id };
    const first = await list(position, filter);
    assert.deepEqual(first.ids, expected.slice(0, 20));
    assert.equal(typeof first.nextCursor, "string");
    const actual: number[] = [...first.ids];
    let cursor = first.nextCursor;
    while (cursor !== null) {
      const page = await list(position, { ...filter, cursor });
      assert.ok(page.ids.length > 0);
      actual.push(...page.ids);
      assert.ok(actual.length <= expected.length);
      cursor = page.nextCursor;
    }
    assert.deepEqual(actual, expected);
    assert.ok(reads.slice(before).every(({ file }) => file !== "warm-large.bin"));
  }

  const combined = {
    player: player.id, minRating: "2300", maxRating: "2320", minYear: "2020", maxYear: "2020", result: "0-1",
  };
  assert.deepEqual((await list(transposed, { ...combined, color: "white" })).ids,
    Array.from({ length: 10 }, (_, i) => 550 - 2 * i));
  assert.deepEqual((await list(transposed, { ...combined, color: "black" })).ids, []);
  assert.deepEqual((await list(transposed, { player: player.id, maxYear: "0", maxRating: "0" })).ids, [600]);
});

test("player filters reject invalid cursors with 400", async () => {
  const { players: [player] } = await (await players(request("players", { q: "costa camila" }))).json();
  const invalidCursors = [
    "0-0",
    "!",
    Buffer.from("[]").toString("base64url"),
    Buffer.from("{}").toString("base64url"),
    Buffer.from('{"999-999":0}').toString("base64url"),
    Buffer.from(JSON.stringify({ [player.id]: -1 })).toString("base64url"),
    Buffer.from(JSON.stringify({ [player.id]: player.count + 1 })).toString("base64url"),
  ];
  for (const cursor of invalidCursors) {
    assert.equal((await games(request("games", { fen: transposed, player: player.id, cursor }))).status, 400);
    assert.equal((await games(request("games", { fen: transposed, playerQuery: "camila costa", cursor }))).status, 400);
  }
});

test("a cold candidate with the same stored key bits is rejected by replay", async () => {
  const reader = new XdDatabaseReader(source);
  assert.equal(await reader.hasPositionIndex(), true);
  const key = treeKeyOfFen(deep)!;
  const filter = { cursor: { offset: 0, id: -1 }, limit: 20, minRating: 0, maxRating: 65535, minYear: 0, maxYear: 9999, result: null };
  assert.deepEqual((await reader.positionPostings(key, filter)).ids, [375]);
  const before = reads.length;
  assert.deepEqual((await reader.positionPostings(key ^ 1n, filter)).ids, []);
  assert.ok(reads.slice(before).some(({ file }) => file === "games.bin"), "the colliding candidate was loaded");
});

const DIRECTORY = /^(manifest\.json|rating-cuts\.bin|.*\.idx)$/;

/**
 * Serves one request from a fresh isolate. Reads issued together resolve
 * together, so a read's round is one more than the rounds finished before it.
 */
async function rounds(params: Record<string, string>) {
  const original = host.__CF_ENV!.XD_DATABASE;
  const seen: { file: string; round: number }[] = [];
  let finished = 0;
  let waiting: (() => void)[] = [];
  host.__CF_ENV!.XD_DATABASE = {
    async get(key: string, options?: { range: { offset: number; length: number } }) {
      const file = key.slice(XD_DATABASE_PREFIX.length) as XdFileName;
      const round = finished + 1;
      seen.push({ file, round });
      if (!waiting.length) {
        setTimeout(() => {
          const batch = waiting;
          waiting = [];
          finished = round;
          for (const resolve of batch) resolve();
        }, 20);
      }
      await new Promise<void>((resolve) => waiting.push(resolve));
      const range = options?.range;
      const bytes = await source(file, range && { start: range.offset, end: range.offset + range.length });
      return { arrayBuffer: async () => Uint8Array.from(bytes).buffer };
    },
  };
  try {
    const response = await games(request("games", params));
    assert.equal(response.status, 200);
    assert.ok((await response.json()).games.length, JSON.stringify(params));
    const data = seen.filter(({ file }) => !DIRECTORY.test(file));
    return { data: new Set(data.map(({ round }) => round)).size, files: data.map(({ file }) => file) };
  } finally {
    host.__CF_ENV!.XD_DATABASE = original;
  }
}

test("a games page takes two rounds of data reads once the directories are loaded", async () => {
  const setup = deep.split(" ").slice(0, 4).join(" ") + " 0 1";
  const popular = await rounds({ fen: transposed });
  assert.equal(popular.data, 2);
  assert.ok(popular.files.every((file) => ["cold.bin", "games.bin", "warm.bin"].includes(file)));
  assert.equal((await rounds({ fen: fen("e4") })).data, 2, "inline warm list");
  assert.equal((await rounds({ fen: setup })).data, 2, "cold position");
  assert.equal((await rounds({ fen: setup, minYear: "1" })).data, 2, "filtered cold position");
  assert.equal((await rounds({ fen: transposed, minRating: "2300" })).data, 2, "preview satisfies the filter");
});

test("large lists and player filters take one round per data dependency", async () => {
  const filtered = await rounds({ fen: transposed, minRating: "2300", maxRating: "2320" });
  assert.equal(filtered.data, 3, "warm page, large list, games");
  const first = await list(transposed);
  assert.equal((await rounds({ fen: transposed, cursor: first.nextCursor })).data, 3);
  const { players: [player] } = await (await players(request("players", { q: "costa camila" }))).json();
  // Player page, player games, games.
  assert.equal((await rounds({ fen: transposed, player: player.id })).data, 3);
  assert.equal((await rounds({ fen: transposed, playerQuery: "camila costa" })).data, 3);
});
