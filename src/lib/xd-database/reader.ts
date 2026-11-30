// SIG-1449: reads a built Xadrez Digital database through a byte-range source
// (R2 in the app, local files in the builder's `inspect` and the tests).
import { Chess } from "chess.js";
import { bookKey } from "../../chess/opening-book.ts";
import {
  ByteReader,
  XD_ALL_PLY_TREE_FORMAT,
  GAME_ID_MASK,
  GAME_RESULTS,
  PLAYER_BLACK_BIT,
  POSITION_GAME_BYTES,
  compareUtf8,
  decodeGamesIndex,
  decodePlayersIndex,
  decodePlayersPage,
  decodeTreeIndex,
  findInTreePage,
  gameBlockRange,
  gameFromLine,
  pageFor,
  playerSearchKey,
  type GameRecord,
  type GamesIndex,
  type PlayerEntry,
  type PlayersIndex,
  type TreeIndex,
  type TreePosition,
} from "./format.ts";

import { PositionIndex, type PositionFilters } from "./position-index.ts";

export type XdFileName = "games.bin" | "games.idx" | "tree.bin" | "tree.idx" | "players.bin" | "players.idx" | "player-games.bin" | "position-games.bin" |
  "manifest.json" | "warm.idx" | "warm.bin" | "warm-large.bin" | "cold.idx" | "cold.bin" | "rating-cuts.bin" | "game-meta.bin";

/** Byte source of one database version. `end` is exclusive; omitted range = whole file. */
export type XdRangeSource = (file: XdFileName, range?: { start: number; end: number }) => Promise<Uint8Array>;

export async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Position key of a FEN as the builder computes it (normalized through chess.js). */
export function treeKeyOfFen(fen: string): bigint | null {
  try {
    return bookKey(new Chess(fen).fen());
  } catch {
    return null;
  }
}

export type PositionGame = {
  id: number;
  whiteElo: number;
  blackElo: number;
  year: number;
  result: GameRecord["result"];
};

export type PlayerGame = { id: number; color: "white" | "black" };
export type DirectoryPlayer = PlayerEntry & { id: string };

function comparePlayers(a: DirectoryPlayer, b: DirectoryPlayer): number {
  return b.count - a.count || compareUtf8(a.searchKey, b.searchKey);
}

const PLAYER_PAGE_BATCH = 4;

export class XdDatabaseReader {
  // Cache decoded values only. Pending R2 reads belong to their originating request.
  private gamesIndex: GamesIndex | null = null;
  private treeIndex: TreeIndex | null = null;
  private playersIndex: PlayersIndex | null = null;
  private positionIndex: PositionIndex | null | undefined;
  private readonly source: XdRangeSource;

  async hasPositionIndex(): Promise<boolean> {
    if (this.positionIndex === undefined) {
      const manifest: {
        formatVersion?: number;
        positionIndex?: { layout?: string; warmMeta?: boolean };
        files?: Partial<Record<XdFileName, { bytes: number }>>;
      } = JSON.parse(new TextDecoder().decode(await this.rawSource("manifest.json")));
      if (this.positionIndex !== undefined) return this.positionIndex !== null;
      if (manifest.formatVersion === 4 && manifest.positionIndex?.layout === "v4.1") {
        this.fileSizes = manifest.files;
        const warmBytes = manifest.files?.["warm.bin"]?.bytes;
        if (warmBytes === undefined) throw new Error("xd-database: missing warm file size");
        this.positionIndex = new PositionIndex(this.source, this, warmBytes, manifest.positionIndex.warmMeta !== false);
      } else {
        this.positionIndex = null;
      }
    }
    return this.positionIndex !== null;
  }

  async warmCount(key: bigint): Promise<number> {
    if (!this.positionIndex) throw new Error("xd-database: position index unavailable");
    return this.positionIndex.warmCount(key);
  }

  async positionPostings(key: bigint, filters: PositionFilters) {
    if (!this.positionIndex) throw new Error("xd-database: position index unavailable");
    return this.positionIndex.positionPostings(key, filters);
  }

  async ratingRange(minRating: number, maxRating: number): Promise<{ minId: number; maxId: number }> {
    if (!this.positionIndex) throw new Error("xd-database: position index unavailable");
    return this.positionIndex.ratingRange(minRating, maxRating);
  }

  async gameMeta(ids: readonly number[]): Promise<PositionGame[]> {
    const rows: PositionGame[] = [];
    // IDs come in strength order. Fetch nearby records together.
    for (let i = 0; i < ids.length;) {
      const first = ids[i];
      let end = i + 1;
      while (end < ids.length && ids[end] - ids[end - 1] <= 256 && ids[end] - first < 8192) end++;
      const bytes = await this.source("game-meta.bin", { start: first * 8, end: (ids[end - 1] + 1) * 8 });
      const input = new ByteReader(bytes);
      for (; i < end; i++) {
        const id = ids[i];
        input.offset = (id - first) * 8;
        const whiteElo = input.u16();
        const blackElo = input.u16();
        const year = input.u16();
        const result = GAME_RESULTS[input.u8()];
        if (!result || input.u8() !== 0) throw new Error("xd-database: invalid game metadata");
        rows.push({ id, whiteElo, blackElo, year, result });
      }
    }
    return rows;
  }

  private fileSizes?: Partial<Record<XdFileName, { bytes: number }>>;

  private readonly rawSource: XdRangeSource;

  readonly decode: <T>(fn: () => T | Promise<T>) => Promise<T>;

  constructor(
    rawSource: XdRangeSource,
    decode: <T>(fn: () => T | Promise<T>) => Promise<T> = async (fn) => fn(),
  ) {
    this.rawSource = rawSource;
    this.decode = decode;
    this.source = async (file, range) => {
      const end = range?.end ?? this.fileSizes?.[file]?.bytes;
      const start = range?.start ?? 0;
      if (!this.fileSizes || end === undefined || end - start <= 65536) return rawSource(file, range);
      const bytes = new Uint8Array(end - start);
      // SIG-1582: the chunks are independent, so they share one round.
      await Promise.all(Array.from({ length: Math.ceil((end - start) / 65536) }, async (_, i) => {
        const offset = start + i * 65536;
        const to = Math.min(end, offset + 65536);
        const chunk = await rawSource(file, { start: offset, end: to });
        if (chunk.length !== to - offset) throw new Error(`xd-database: short read of ${file}`);
        bytes.set(chunk, offset - start);
      }));
      return bytes;
    };
  }

  /** The game block directory, cached by the reader. */
  async games(): Promise<GamesIndex> {
    this.gamesIndex ??= decodeGamesIndex(await this.source("games.idx"), this.positionIndex ? 4 : undefined);
    return this.gamesIndex;
  }

  private async tree(): Promise<TreeIndex> {
    this.treeIndex ??= decodeTreeIndex(await this.source("tree.idx"));
    return this.treeIndex;
  }

  private async players(): Promise<PlayersIndex> {
    this.playersIndex ??= decodePlayersIndex(await this.source("players.idx"));
    return this.playersIndex;
  }

  async gameCount(): Promise<number> {
    return (await this.games()).gameCount;
  }

  async maxPly(): Promise<number> {
    const { formatVersion, maxPly } = await this.tree();
    return formatVersion === XD_ALL_PLY_TREE_FORMAT && maxPly === 0 ? Infinity : maxPly;
  }

  /** The move statistics of a position, including cold singletons for the all-ply tree. */
  async position(key: bigint): Promise<TreePosition | null> {
    const index = await this.tree();
    const range = pageFor(index, key);
    const allPly = index.formatVersion === XD_ALL_PLY_TREE_FORMAT;
    if (range) {
      const bytes = await this.source("tree.bin", range);
      const position = await this.decode(async () => findInTreePage(
        await inflateRaw(bytes), key, allPly ? index.firstKeys[range.page] : undefined,
      ));
      if (position) return position;
    }
    if (!allPly) return null;
    await this.hasPositionIndex();
    return this.positionIndex?.singletonTree(key) ?? null;
  }

  async positionByFen(fen: string): Promise<TreePosition | null> {
    const key = treeKeyOfFen(fen);
    return key === null ? null : this.position(key);
  }

  /** Games by id, in the order asked. Ids out of range are skipped. Reads each block once. */
  async gamesById(ids: readonly number[]): Promise<Array<{ id: number; game: GameRecord }>> {
    const index = await this.games();
    const blocks = new Map<number, Promise<string[]>>();
    const out: Array<{ id: number; game: GameRecord }> = [];
    const loaded = await Promise.all(
      ids.map(async (id) => {
        const range = gameBlockRange(index, id);
        if (!range) {
          return null;
        }
        let lines = blocks.get(range.block);
        if (!lines) {
          lines = this.source("games.bin", { start: range.start, end: range.end })
            .then((bytes) => this.decode(async () => new TextDecoder().decode(await inflateRaw(bytes)).split("\n")));
          blocks.set(range.block, lines);
        }
        const line = (await lines)[range.line];
        return line === undefined ? null : { id, game: gameFromLine(line) };
      }),
    );
    for (const entry of loaded) {
      if (entry) {
        out.push(entry);
      }
    }
    return out;
  }

  async game(id: number): Promise<GameRecord | null> {
    return (await this.gamesById([id]))[0]?.game ?? null;
  }

  /** Legacy v3 postings for benchmark comparisons, rollback and the offline build verifier. */
  async positionGames(position: TreePosition, offset: number, limit: number): Promise<PositionGame[]> {
    const count = Math.min(position.total - offset, limit);
    if (count <= 0) return [];
    const start = position.gamesOffset + offset * POSITION_GAME_BYTES;
    const end = start + count * POSITION_GAME_BYTES;
    const bytes = await this.source("position-games.bin", { start, end });
    if (bytes.length !== end - start) throw new Error("xd-database: truncated position games");
    const reader = new ByteReader(bytes);
    const games: PositionGame[] = [];
    while (!reader.done) {
      const id = reader.u32();
      const whiteElo = reader.u16();
      const blackElo = reader.u16();
      const year = reader.u16();
      const result = GAME_RESULTS[reader.u8()];
      const reserved = reader.u8();
      if (!result || reserved !== 0) throw new Error("xd-database: invalid position game");
      games.push({ id, whiteElo, blackElo, year, result });
    }
    return games;
  }

  private async playerPage(index: PlayersIndex, page: number): Promise<PlayerEntry[]> {
    const bytes = await this.source("players.bin", { start: index.offsets[page], end: index.offsets[page + 1] });
    return this.decode(async () => decodePlayersPage(await inflateRaw(bytes)));
  }

  async playerById(id: string): Promise<PlayerEntry | null> {
    if (!/^\d{1,10}-\d{1,10}$/.test(id)) return null;
    const [page, slot] = id.split("-").map(Number);
    const index = await this.players();
    if (page >= index.firstKeys.length) return null;
    return (await this.playerPage(index, page))[slot] ?? null;
  }

  /** Players whose search key starts with `prefix` (lowercase, no accents), most games first. */
  async searchPlayers(prefix: string, limit = 20): Promise<DirectoryPlayer[]> {
    const key = playerSearchKey(prefix);
    if (key === "") {
      return [];
    }
    const found = await this.playersWithPrefix(await this.players(), key);
    return found.sort(comparePlayers).slice(0, limit);
  }

  /** Players with a name word starting with each of the query's first four words, most games first. */
  async searchPlayersByWords(query: string, limit = 20): Promise<DirectoryPlayer[]> {
    const words = playerSearchKey(query).split(/[ ,]+/).filter(Boolean).slice(0, 4);
    if (!words.length) return [];

    const index = await this.players();
    // Any query word may match the first word of the indexed name.
    const candidates = await Promise.all(
      Array.from(new Set(words), (word) => this.playersWithPrefix(index, word)),
    );
    const matches = new Map<string, DirectoryPlayer>();
    for (const entry of candidates.flat()) {
      const nameWords = entry.searchKey.split(/[ ,]+/);
      if (words.every((word) => nameWords.some((nameWord) => nameWord.startsWith(word)))) {
        matches.set(entry.id, entry);
      }
    }
    return [...matches.values()].sort(comparePlayers).slice(0, limit);
  }

  private async playersWithPrefix(index: PlayersIndex, key: string): Promise<DirectoryPlayer[]> {
    let page = pageFor(index, key)?.page ?? 0;
    // Matching records can start in the preceding page when the prefix is a page key.
    while (page > 0 && index.firstKeys[page] === key) page -= 1;
    const found: DirectoryPlayer[] = [];
    const inRange = (at: number) => at < index.firstKeys.length &&
      !(at > 0 && compareUtf8(index.firstKeys[at], key) > 0 && !index.firstKeys[at].startsWith(key));
    // A prefix can span several pages; stop at the first entry past the prefix.
    // The directory tells which pages can match, so read them a few at a time.
    while (inRange(page)) {
      const batch: number[] = [];
      for (; batch.length < PLAYER_PAGE_BATCH && inRange(page); page += 1) batch.push(page);
      const pages = await Promise.all(batch.map(async (at) => ({ at, entries: await this.playerPage(index, at) })));
      for (const { at, entries } of pages) {
        let past = false;
        for (const [slot, entry] of entries.entries()) {
          if (entry.searchKey.startsWith(key)) {
            found.push({ ...entry, id: `${at}-${slot}` });
          } else if (compareUtf8(entry.searchKey, key) > 0) {
            past = true;
            break;
          }
        }
        if (past || found.length >= 2000) return found;
      }
    }
    return found;
  }

  /** One page of a player's games, newest first. */
  async playerGameIds(player: Pick<PlayerEntry, "start" | "count">, offset: number, limit: number): Promise<PlayerGame[]> {
    const from = Math.max(0, Math.min(offset, player.count));
    const to = Math.min(player.count, from + Math.max(0, limit));
    if (to <= from) {
      return [];
    }
    const bytes = await this.source("player-games.bin", { start: (player.start + from) * 4, end: (player.start + to) * 4 });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const games: PlayerGame[] = [];
    if (bytes.length !== (to - from) * 4) throw new Error("xd-database: truncated player games");
    for (let i = 0; i < bytes.length; i += 4) {
      const value = view.getUint32(i, true);
      games.push({ id: value & GAME_ID_MASK, color: value & PLAYER_BLACK_BIT ? "black" : "white" });
    }
    return games;
  }
}
