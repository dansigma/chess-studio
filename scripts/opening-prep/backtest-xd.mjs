// Local XD v3 extraction and cutoff master counts for backtest.py.
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { inflateRawSync } from "node:zlib";
import { decodeMove } from "../../src/chess/opening-book-format.ts";
import {
  decodeGamesIndex, decodePlayersIndex, decodePlayersPage, gameFromLine,
} from "../../src/lib/xd-database/format.ts";
import { replayGame } from "../opening-book/build-book.mjs";
import { sanTokens } from "../opening-book/pgn.mjs";

const { values: args } = parseArgs({ options: {
  xd: { type: "string" }, cutoff: { type: "string", default: "2023-12-31" },
  "validation-start": { type: "string", default: "2024-02-01" },
  "test-start": { type: "string", default: "2025-01-01" },
  seed: { type: "string", default: "1552" },
  "per-stratum": { type: "string", default: "2" },
  "max-players": { type: "string", default: "0" },
  "master-games": { type: "string", default: "100000" }, keys: { type: "string" },
} });
const cutoff = args.cutoff;
const gapEnd = args["validation-start"];
const testStart = args["test-start"];
const bands = [2000, 2200, 2400, 2600];
const perStratum = Number(args["per-stratum"]);
const maxPlayers = Number(args["max-players"]);
const masterGames = Number(args["master-games"]);
if (!args.xd || ![perStratum, maxPlayers, masterGames].every(Number.isSafeInteger)
    || perStratum <= 0 || maxPlayers < 0 || masterGames < 0
    || ![cutoff, gapEnd, testStart].every((date) => exactDate({ date }) === date)
    || Date.parse(gapEnd) - Date.parse(cutoff) < 29 * 86_400_000 || testStart <= gapEnd) {
  throw new Error("Expected --xd, a cutoff followed by a one-month gap and ordered splits, and valid sample sizes");
}

function rank(id) {
  return createHash("sha256").update(`${args.seed}:${id}`).digest().readUInt32LE();
}

function exactDate(game) {
  const date = game.date?.replaceAll(".", "-");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) return null;
  const parsed = new Date(date);
  return !Number.isNaN(+parsed) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

function nearestBand(elo) {
  return bands.reduce((best, band) => Math.abs(elo - band) < Math.abs(elo - best) ? band : best);
}

function readRange(fd, start, end) {
  const bytes = Buffer.allocUnsafe(end - start);
  if (readSync(fd, bytes, 0, bytes.length, start) !== bytes.length) throw new Error("Truncated XD file");
  return bytes;
}

const gameIndex = decodeGamesIndex(readFileSync(join(args.xd, "games.idx")));
const gameFd = openSync(join(args.xd, "games.bin"), "r");
const cache = new Map();

function blockLines(block) {
  return inflateRawSync(readRange(gameFd, gameIndex.offsets[block], gameIndex.offsets[block + 1]))
    .toString("utf8").trimEnd().split("\n");
}

function getGame(id) {
  const block = Math.floor(id / gameIndex.gamesPerBlock);
  if (!cache.has(block)) {
    if (cache.size >= 768) cache.delete(cache.keys().next().value);
    cache.set(block, blockLines(block));
  }
  return gameFromLine(cache.get(block)[id % gameIndex.gamesPerBlock]);
}

function roster() {
  const index = decodePlayersIndex(readFileSync(join(args.xd, "players.idx")));
  const data = readFileSync(join(args.xd, "players.bin"));
  const postings = readFileSync(join(args.xd, "player-games.bin"));
  const candidates = index.firstKeys.flatMap((_, page) =>
    decodePlayersPage(inflateRawSync(data.subarray(index.offsets[page], index.offsets[page + 1])))
      .map((entry, slot) => ({ ...entry, id: `${page}-${slot}` })))
    .filter((player) => player.fideId && player.count >= 16 &&
      player.firstYear <= Number(cutoff.slice(0, 4)) && player.lastYear >= Number(testStart.slice(0, 4)))
    .map((player) => ({ ...player, rank: rank(player.id) }))
    .sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
  const selected = new Map();
  for (const player of candidates) {
    const games = [];
    for (let i = 0; i < player.count; i += 1) {
      const posting = postings.readUInt32LE((player.start + i) * 4);
      const id = posting & 0x7fffffff;
      const color = posting >>> 31;
      const game = getGame(id);
      const elo = color ? game.blackElo : game.whiteElo;
      const date = exactDate(game);
      if (elo < 2000 || !date || (date > cutoff && date < gapEnd)) continue;
      const split = date <= cutoff ? "train" : date < testStart ? "validation" : "test";
      games.push({ id, color, elo, other: color ? game.whiteElo : game.blackElo,
        date, split, san: sanTokens(game.moves).slice(0, 40) });
    }
    const train = games.filter((game) => game.split === "train");
    const validation = games.filter((game) => game.split === "validation");
    const test = games.filter((game) => game.split === "test");
    if (train.length < 10 || validation.length < 3 || test.length < 3) continue;
    const newest = train.reduce((a, b) => a.date >= b.date ? a : b);
    const volume = train.length < 30 ? "10–29" : train.length < 100 ? "30–99" : "100+";
    const band = nearestBand(newest.elo);
    const stratum = `${volume}/${band}`;
    const count = selected.get(stratum) ?? 0;
    if (count >= perStratum) continue;
    selected.set(stratum, count + 1);
    const { name, id, fideId } = player;
    console.log(JSON.stringify({ name, id, fideId, volume, band, games }));
    const total = [...selected.values()].reduce((a, b) => a + b, 0);
    if (total === 12 * perStratum || total === maxPlayers) break;
  }
  console.error("Selected player strata", Object.fromEntries(selected));
}

function masterCounts() {
  const keys = new Map(JSON.parse(readFileSync(args.keys, "utf8")).map((key) => [BigInt(`0x${key}`), new Map()]));
  // Systematic sampling of the full game-ID range with a seeded phase.
  const stride = masterGames ? Math.max(1, Math.floor(gameIndex.gameCount / masterGames)) : 1;
  const phase = rank("master") % stride;
  let used = 0;
  let invalid = 0;
  for (let block = 0; block < gameIndex.offsets.length - 1; block += 1) {
    const first = block * gameIndex.gamesPerBlock;
    const start = (phase - first % stride + stride) % stride;
    if (start >= gameIndex.gamesPerBlock) continue;
    const lines = blockLines(block);
    for (let line = start; line < lines.length; line += stride) {
      const game = gameFromLine(lines[line]);
      if (game.whiteElo < 2100 || game.blackElo < 2100) continue;
      const date = exactDate(game);
      if (!date || date > cutoff) continue;
      const moves = replayGame(sanTokens(game.moves), 40);
      if (!moves) {
        invalid += 1;
        continue;
      }
      used += 1;
      for (const { key, code } of moves) {
        const counts = keys.get(key);
        if (counts) counts.set(code, (counts.get(code) ?? 0) + 1);
      }
    }
  }
  console.log(JSON.stringify({ cutoff, stride, phase, used, invalid, counts: Object.fromEntries(
    [...keys].map(([key, moves]) => [key.toString(16).padStart(16, "0"),
      Object.fromEntries([...moves].map(([code, count]) => [decodeMove(code), count]))]),
  ) }));
}

try {
  if (args.keys) masterCounts();
  else roster();
} finally {
  closeSync(gameFd);
}
