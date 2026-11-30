import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { Chess } from "chess.js";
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

function request(route: string, params: Record<string, string>) {
  return new Request(`https://app.test/api/xd-database/${route}?${new URLSearchParams(params)}`);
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
  assert.equal(ranges.length, 2, "read the leaf table and matching block");
  assert.deepEqual((await list(transposed, { ...filter, cursor: first.nextCursor })).ids, [551]);

  const zoneOnly = reads.length;
  const later = await list(transposed, { minYear: "2020", result: "0-1" });
  assert.equal(later.ids[0], 513);
  assert.equal(reads.slice(zoneOnly).filter(({ file }) => file === "warm-large.bin").length, 2);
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

test("player ID and playerQuery intersect the position index in strength order", async () => {
  const { players: [player] } = await (await players(request("players", { q: "costa camila" }))).json();
  const byId = await list(transposed, { player: player.id, color: "white" });
  assert.deepEqual(byId.ids, Array.from({ length: 20 }, (_, i) => 2 * i + 1));
  const byName = await list(transposed, { playerQuery: "camila costa" });
  assert.deepEqual(byName.ids, byId.ids);
  const second = await list(transposed, { playerQuery: "camila costa", cursor: byName.nextCursor });
  assert.deepEqual(second.ids, Array.from({ length: 20 }, (_, i) => 41 + 2 * i));
  assert.deepEqual((await list(deep, { playerQuery: "camila costa", color: "white" })).ids, [375]);
  assert.deepEqual((await list(deep, { playerQuery: "camila costa", color: "black" })).ids, []);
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
