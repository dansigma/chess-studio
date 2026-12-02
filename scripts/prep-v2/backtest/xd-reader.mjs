import { openSync, readFileSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import {
  decodeGamesIndex,
  decodePlayersIndex,
  decodePlayersPage,
  gameFromLine,
  GAME_ID_MASK,
  PLAYER_BLACK_BIT,
} from "../../../src/lib/xd-database/format.ts";

export const DEFAULT_XD_DIR = join(homedir(), "data/xd-database/out/v5");

export function exactDate(rawDate) {
  const date = rawDate?.replaceAll(".", "-");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) return null;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(+parsed) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

export function openXdReader(xdDir = DEFAULT_XD_DIR) {
  const gameIndex = decodeGamesIndex(readFileSync(join(xdDir, "games.idx")), 4);
  const gameFd = openSync(join(xdDir, "games.bin"), "r");
  const meta = readFileSync(join(xdDir, "game-meta.bin"));
  const cuts = readFileSync(join(xdDir, "rating-cuts.bin"));
  const blockCache = new Map();

  function readRange(fd, start, end) {
    const buf = Buffer.allocUnsafe(end - start);
    if (readSync(fd, buf, 0, buf.length, start) !== buf.length) {
      throw new Error("Truncated XD file");
    }
    return buf;
  }

  function getBlock(block) {
    if (!blockCache.has(block)) {
      if (blockCache.size >= 1024) {
        blockCache.delete(blockCache.keys().next().value);
      }
      const raw = readRange(gameFd, gameIndex.offsets[block], gameIndex.offsets[block + 1]);
      const lines = inflateRawSync(raw).toString("utf8").trimEnd().split("\n");
      blockCache.set(block, lines);
    }
    return blockCache.get(block);
  }

  function getGame(id) {
    const block = Math.floor(id / gameIndex.gamesPerBlock);
    const lines = getBlock(block);
    return gameFromLine(lines[id % gameIndex.gamesPerBlock]);
  }

  function getMeta(id) {
    const off = id * 8;
    return {
      whiteElo: meta.readUInt16LE(off),
      blackElo: meta.readUInt16LE(off + 2),
      year: meta.readUInt16LE(off + 4),
      result: meta.readUInt8(off + 6),
    };
  }

  function getRatingCut(minElo) {
    return cuts.readUInt32LE(minElo * 4);
  }

  let playerByFide = null;
  let postings = null;

  function ensurePlayerIndex() {
    if (playerByFide) return;
    const pIndex = decodePlayersIndex(readFileSync(join(xdDir, "players.idx")));
    const pData = readFileSync(join(xdDir, "players.bin"));
    postings = readFileSync(join(xdDir, "player-games.bin"));
    playerByFide = new Map();
    for (let page = 0; page < pIndex.firstKeys.length; page += 1) {
      const entries = decodePlayersPage(
        inflateRawSync(pData.subarray(pIndex.offsets[page], pIndex.offsets[page + 1])),
      );
      for (const entry of entries) {
        if (entry.fideId) {
          playerByFide.set(entry.fideId, entry);
        }
      }
    }
  }

  function getOpponentPriorGames(fideId, opponentColor, beforeDate, maxGames = 200) {
    ensurePlayerIndex();
    const entry = playerByFide.get(fideId);
    if (!entry) return [];
    const wantBlack = opponentColor === "black";
    const games = [];
    // player-games.bin is sorted newest first
    for (let i = 0; i < entry.count; i += 1) {
      const posting = postings.readUInt32LE((entry.start + i) * 4);
      const id = posting & GAME_ID_MASK;
      const isBlack = Boolean(posting & PLAYER_BLACK_BIT);
      if (isBlack !== wantBlack) continue;
      const m = getMeta(id);
      if (m.year && m.year > Number(beforeDate.slice(0, 4))) continue;
      const g = getGame(id);
      const d = exactDate(g.date);
      if (!d || d >= beforeDate) continue;
      games.push({
        id: `xd-${id}`,
        source: "xd",
        color: opponentColor,
        pgn: g.moves,
        playedAt: Date.parse(`${d}T00:00:00Z`),
      });
      if (games.length >= maxGames) break;
    }
    return games;
  }

  return {
    gameCount: gameIndex.gameCount,
    getGame,
    getMeta,
    getRatingCut,
    ensurePlayerIndex,
    hasPlayer(fideId) {
      ensurePlayerIndex();
      return playerByFide.has(fideId);
    },
    getOpponentPriorGames,
  };
}
