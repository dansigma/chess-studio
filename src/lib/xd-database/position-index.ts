import { Chess, DEFAULT_POSITION } from "chess.js";
import { encodeMove } from "../../chess/opening-book-format.ts";
import { bookKey } from "../../chess/opening-book.ts";
import { averageGameRating, ByteReader, dateNumber, GAME_RESULTS, pageFor, type GameRecord, type TreePosition } from "./format.ts";
import type { XdDatabaseReader, XdRangeSource } from "./reader.ts";

const BLOCK = 256;
const GROUP = 2048 * BLOCK;
const ENTRY = 13;
const PREVIEW = 20;
const INLINE = 512;
const PAGE_CACHE_SIZE = 32;
const SCAN_BUDGET = 8 * BLOCK;
const PLAYER_BATCH = 64;
const PLAYER_BUDGET = 1024;
const START_KEY = bookKey(DEFAULT_POSITION);
const LEAF_BUDGET = 8;
const MAX_READ = 65536;
// A list starts with its zone table, followed by blocks: read them together.
const LARGE_HEAD = MAX_READ;
const LARGE_AHEAD = 16384;

type Posting = { id: number; meta?: number };
type WarmRecord = { count: number; inline: Posting[]; base: number; length: number };
type Zone = { first: number; offset: number; min: number; max: number; mask: number };
export type PositionCursor = { offset: number; id: number };
export type PositionFilters = {
  cursor: PositionCursor;
  limit: number;
  minRating: number;
  maxRating: number;
  minYear: number;
  maxYear: number;
  result: string | null;
  /** A promise lets the position lookup run while the player's games load. */
  playerIds?: ReadonlySet<number> | Promise<ReadonlySet<number>>;
};

function zoneForId(zones: Zone[], id: number): number {
  let lo = 0;
  let hi = zones.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (zones[mid].first <= id) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}

function postings(input: ByteReader, count: number, meta: boolean): Posting[] {
  const rows: Posting[] = [];
  let id = 0;
  for (let i = 0; i < count; i++) {
    id += input.varint();
    rows.push({ id, meta: meta ? input.u16() : undefined });
  }
  return rows;
}

function decodeWarmPage(bytes: Uint8Array, key: bigint, meta: boolean) {
  const input = new ByteReader(bytes);
  const records = new Map<bigint, WarmRecord>();
  while (!input.done) {
    key += input.keyDelta();
    const count = input.varint();
    const large = count > INLINE;
    const inline = postings(input, large ? PREVIEW : count, meta);
    const base = large ? input.offset64() : 0;
    const length = large ? input.u32() : 0;
    records.set(key, { count, inline, base, length });
  }
  return records;
}

/** First occurrence of the position, including a terminal position. */
function continuation(moves: string, key: bigint, readNext: boolean) {
  if (key === START_KEY && !readNext) return { code: 0 };
  const board = new Chess();
  const sans = moves.split(" ");
  let reached = key === START_KEY;
  for (const san of sans) {
    if (!san) break;
    try {
      const move = board.move(san);
      if (reached) return { code: encodeMove(move.from + move.to + (move.promotion ?? "")) };
    } catch {
      break;
    }
    reached = bookKey(board.fen()) === key;
    if (reached && !readNext) return { code: 0 };
  }
  return reached ? { code: 0 } : null;
}

function reaches(moves: string, key: bigint): boolean {
  return continuation(moves, key, false) !== null;
}

export class PositionIndex {
  private warm?: { firstKeys: bigint[]; offsets: number[] };
  private cold?: { offsets: number[]; width: number };
  private cuts?: Uint32Array;
  // Retain raw pages to bound isolate memory even when many postings are inline.
  private readonly warmPages = new Map<number, Uint8Array>();

  private readonly source: XdRangeSource;
  private readonly reader: XdDatabaseReader;
  private readonly warmBytes: number;
  private readonly warmMeta: boolean;

  constructor(source: XdRangeSource, reader: XdDatabaseReader, warmBytes: number, warmMeta: boolean) {
    this.source = source;
    this.reader = reader;
    this.warmBytes = warmBytes;
    this.warmMeta = warmMeta;
  }

  private async warmDirectory() {
    if (this.warm) return this.warm;
    const input = new ByteReader(await this.source("warm.idx"));
    const firstKeys: bigint[] = [];
    const offsets: number[] = [];
    while (!input.done) {
      firstKeys.push(input.u64());
      offsets.push(input.offset64());
    }
    offsets.push(this.warmBytes);
    return this.warm = { firstKeys, offsets };
  }

  private async coldDirectory() {
    if (this.cold) return this.cold;
    const input = new ByteReader(await this.source("cold.idx"));
    const width = 3 + input.u8();
    const offsets: number[] = [];
    while (!input.done) offsets.push(input.offset64());
    return this.cold = { offsets, width };
  }

  private async coldCandidates(key: bigint) {
    const { offsets, width } = await this.coldDirectory();
    const bucket = Number(key >> 48n);
    const sub = Number((key >> 40n) & 255n);
    const suffix = Number((key >> 16n) & 0xffffffn);
    const start = offsets[bucket];
    const end = offsets[bucket + 1];
    if (start === end) return [];
    // Read a typical bucket in one request. The count header takes at most 1,280 bytes.
    const headEnd = end - start <= 65536 ? end : start + 1280;
    const head = await this.source("cold.bin", { start, end: headEnd });
    const input = new ByteReader(head);
    let skip = 0;
    let count = 0;
    for (let i = 0; i < 256; i++) {
      const n = input.varint();
      if (i < sub) skip += n;
      if (i === sub) count = n;
    }
    const from = input.offset + skip * width;
    const ids = new Set<number>();
    // Read only the chosen sub-bucket if the bucket itself does not fit.
    for (let i = 0; i < count;) {
      const size = Math.min(count - i, Math.floor(65536 / width));
      const offset = from + i * width;
      const length = size * width;
      const records = new ByteReader(offset + length <= head.length
        ? head.subarray(offset, offset + length)
        : await this.source("cold.bin", { start: start + offset, end: start + offset + length }));
      while (!records.done) {
        const prefix = records.u16() + records.u8() * 65536;
        const id = records.u16() + records.u8() * 65536 + (width === 7 ? records.u8() * 16777216 : 0);
        if (prefix > suffix) return [...ids].sort((a, b) => a - b);
        if (prefix === suffix) ids.add(id);
      }
      i += size;
    }
    return [...ids].sort((a, b) => a - b);
  }

  async singletonTree(key: bigint): Promise<TreePosition | null> {
    const ids = await this.coldCandidates(key);
    for (const { game } of await this.reader.gamesById(ids)) {
      const next = continuation(game.moves, key, true);
      if (!next) continue;
      const moves = next.code ? [{
        code: next.code,
        white: Number(game.result === "1-0"),
        draws: Number(game.result === "1/2-1/2"),
        black: Number(game.result === "0-1"),
        averageRating: averageGameRating(game.whiteElo ?? 0, game.blackElo ?? 0),
        lastYear: 0,
      }] : [];
      return { key, total: 1, moves, gamesOffset: 0, gameIds: [] };
    }
    return null;
  }

  private async lookup(key: bigint) {
    const directory = await this.warmDirectory();
    const range = pageFor(directory, key);
    if (!range) return { cold: await this.coldCandidates(key) };
    const cached = this.warmPages.get(range.page);
    if (cached) {
      this.warmPages.delete(range.page);
      this.warmPages.set(range.page, cached);
      const warm = await this.reader.decode(() => decodeWarmPage(cached, directory.firstKeys[range.page], this.warmMeta).get(key));
      return warm ? { warm } : { cold: await this.coldCandidates(key) };
    }
    // Observe speculative errors immediately. Only a cold lookup depends on its result.
    const cold = this.coldCandidates(key).then((ids) => ({ ids }), (error: unknown) => ({ error }));
    const bytes = await this.source("warm.bin", { start: range.start, end: range.end });
    this.warmPages.set(range.page, bytes);
    if (this.warmPages.size > PAGE_CACHE_SIZE) this.warmPages.delete(this.warmPages.keys().next().value!);
    const warm = await this.reader.decode(() => decodeWarmPage(bytes, directory.firstKeys[range.page], this.warmMeta).get(key));
    if (warm) return { warm };
    const result = await cold;
    if ("error" in result) throw result.error;
    return { cold: result.ids };
  }

  private async ratingCuts() {
    if (!this.cuts) {
      const input = new ByteReader(await this.source("rating-cuts.bin"));
      this.cuts = Uint32Array.from({ length: 3001 }, () => input.u32());
    }
    return this.cuts;
  }

  private async ratingCut(cuts: Uint32Array, threshold: number) {
    if (threshold <= 3000) return cuts[threshold];
    // The last cut includes every rating >= 3000. Resolve higher thresholds
    // against the strength-sorted metadata within that prefix.
    if (cuts[3000] * 8 <= MAX_READ) {
      // The prefix is tiny: one read instead of a binary search over the file.
      const rows = await this.reader.gameMeta(Array.from({ length: cuts[3000] }, (_, id) => id));
      const below = rows.findIndex(({ whiteElo, blackElo }) => averageGameRating(whiteElo, blackElo) < threshold);
      return below < 0 ? rows.length : below;
    }
    let lo = 0;
    let hi = cuts[3000];
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const { whiteElo, blackElo } = (await this.reader.gameMeta([mid]))[0];
      if (averageGameRating(whiteElo, blackElo) >= threshold) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Reads of one large list, relative to its start. Neighbouring ranges come from the bytes already read. */
  private largeList(base: number, length: number) {
    let from = 0;
    let buffer = new Uint8Array();
    const range = async (start: number, end: number) => {
      if (end <= start || end - start > MAX_READ || end > length) throw new Error("xd-database: invalid large posting range");
      if (start < from || end > from + buffer.length) {
        const to = Math.min(length, Math.max(end, start + (start === 0 ? LARGE_HEAD : LARGE_AHEAD)));
        const bytes = await this.source("warm-large.bin", { start: base + start, end: base + to });
        if (bytes.length !== to - start) throw new Error("xd-database: truncated large posting list");
        from = start;
        buffer = new Uint8Array(bytes);
      }
      return new ByteReader(buffer.subarray(start - from, end - from));
    };
    const zones = async (start: number, count: number): Promise<Zone[]> => {
      const input = await range(start, start + count * ENTRY);
      return Array.from({ length: count }, () => ({
        first: input.u32(), offset: input.u32(), min: input.u16(), max: input.u16(), mask: input.u8(),
      }));
    };
    return { range, zones };
  }

  async warmCount(key: bigint): Promise<number> {
    return (await this.lookup(key)).warm?.count ?? 0;
  }

  async positionPostings(key: bigint, filter: PositionFilters): Promise<{ ids: number[]; nextCursor: PositionCursor | null; verified?: { id: number; game: GameRecord }[] }> {
    const ids: number[] = [];
    if (filter.playerIds instanceof Set && filter.playerIds.size === 0) return { ids, nextCursor: null };
    const { cursor, limit, minYear, maxYear, result } = filter;
    // SIG-1582: every index directory in one round, kept for the isolate.
    const directories = Promise.all([
      filter.minRating > 0 || filter.maxRating < 65535 ? this.ratingCuts() : null,
      this.warmDirectory(),
      this.coldDirectory(),
      this.reader.games(),
    ]);
    const [{ warm, cold }, [minId, maxId], playerIds] = await Promise.all([
      directories.then(() => this.lookup(key)),
      directories.then(([cuts]) => Promise.all([
        cuts && filter.maxRating < 65535 ? this.ratingCut(cuts, filter.maxRating + 1) : 0,
        cuts && filter.minRating > 0 ? this.ratingCut(cuts, filter.minRating) : Infinity,
      ])),
      filter.playerIds,
    ]);
    if (playerIds?.size === 0) return { ids, nextCursor: null };
    const startId = Math.max(minId, cursor.id + 1);
    const mask = result ? 1 << GAME_RESULTS.findIndex((value) => value === result) : 7;
    const yearFilter = minYear > 0 || maxYear < 9999;
    const needsMeta = yearFilter || result !== null;
    // Year codes at either end may represent clamped years. Verify those
    // against game-meta when a year filter is active.
    const yearCode = (year: number) => year === 0 ? 0 : Math.max(1, Math.min(1023, year - 1400));
    const fromYear = yearCode(minYear);
    const toYear = yearCode(maxYear);
    const acceptsId = (id: number) => id >= startId && id < maxId && (!playerIds || playerIds.has(id));
    const needsExact = (meta?: number) => meta === undefined ||
      (yearFilter && ((meta & 1023) === 1 || (meta & 1023) === 1023));

    if (startId >= maxId) return { ids, nextCursor: null };
    if (cold) {
      // Filter before loading game blocks, then verify every matching 48-bit candidate.
      const eligible = cold.filter(acceptsId);
      const candidates = eligible.slice(0, limit);
      // Cold candidates are few: read their games with the metadata, not after it.
      const [meta, loaded] = await Promise.all([
        needsMeta ? this.reader.gameMeta(candidates) : null,
        this.reader.gamesById(candidates),
      ]);
      const matching = meta && new Set(meta
        .filter((row) => row.year >= minYear && row.year <= maxYear && (!result || result === row.result))
        .map((row) => row.id));
      const verified = loaded.filter(({ id, game }) => (!matching || matching.has(id)) && reaches(game.moves, key));
      const last = eligible.length > limit ? candidates.at(-1)! : null;
      return { ids: verified.map(({ id }) => id), verified, nextCursor: last === null ? null : { id: last, offset: 0 } };
    }
    if (!warm || cursor.offset >= warm.count) return { ids, nextCursor: null };

    // Replay costs more per game than checking a posting. Use it only for
    // large lists with sparse player ids, using the same ratio on every page.
    if (playerIds && warm.count > INLINE && playerIds.size * 8 < warm.count) {
      const eligible = [...playerIds].filter(acceptsId).sort((a, b) => a - b);
      const verified: { id: number; game: GameRecord }[] = [];
      const page = (last: number | undefined) => ({
        ids: verified.map(({ id }) => id),
        verified,
        nextCursor: last !== undefined && last < eligible.at(-1)! ? { offset: 0, id: last } : null,
      });
      const end = Math.min(eligible.length, PLAYER_BUDGET);
      for (let i = 0; i < end; i += PLAYER_BATCH) {
        const batch = eligible.slice(i, Math.min(i + PLAYER_BATCH, end));
        for (const entry of await this.reader.gamesById(batch)) {
          const { id, game } = entry;
          // The full date preserves exact years at both clamped posting bounds.
          const year = Math.floor(dateNumber(game.date) / 10000);
          if (year < minYear || year > maxYear || (result && game.result !== result) || !reaches(game.moves, key)) continue;
          verified.push(entry);
          if (verified.length === limit) return page(id);
        }
      }
      return page(eligible[end - 1]);
    }

    let examined = 0;
    let next: PositionCursor = cursor;
    const visit = async (rows: Posting[], offset: number) => {
      const resumeOffset = next.offset;
      const exactIds = needsMeta ? rows.filter(({ id, meta }, i) =>
        offset + i >= resumeOffset && acceptsId(id) && needsExact(meta)).map(({ id }) => id) : [];
      const exact = new Map((await this.reader.gameMeta(exactIds)).map((row) => [row.id, row]));
      for (const [i, { id, meta }] of rows.entries()) {
        if (offset + i < resumeOffset) continue;
        if (id >= maxId) {
          next = { id, offset: warm.count };
          return true;
        }
        next = { id, offset: offset + i + 1 };
        if (!acceptsId(id)) continue;
        const row = exact.get(id);
        const year = (meta ?? 0) & 1023;
        if (needsMeta && (row
          ? row.year < minYear || row.year > maxYear || (result && result !== row.result)
          : year < fromYear || year > toYear || !(mask & (1 << ((meta ?? 0) >> 10))))) continue;
        ids.push(id);
        if (ids.length === limit) return true;
      }
      examined += rows.length;
      return false;
    };
    const page = () => ({
      ids,
      nextCursor: next.offset < warm.count && next.id + 1 < maxId ? next : null,
    });
    if (cursor.offset < warm.inline.length && await visit(warm.inline, 0)) return page();
    if (!warm.length) return { ids, nextCursor: null };

    const { base, count, length } = warm;
    const groups = Math.ceil(count / GROUP);
    const list = this.largeList(base, length);
    const root = groups > 1 ? await list.zones(0, groups) : [];
    const zoneMatches = (zone: Zone | undefined) => !zone ||
      (zone.first < maxId && (!this.warmMeta || (zone.min <= toYear && zone.max >= fromYear && (zone.mask & mask) !== 0)));
    const firstGroup = Math.max(Math.floor(next.offset / GROUP), zoneForId(root, startId));
    let leavesRead = 0;
    for (let group = firstGroup; group < groups; group++) {
      const zone = root[group];
      if (!zoneMatches(zone) || (root[group + 1]?.first ?? Infinity) <= startId) continue;
      const offset = group * GROUP;
      if (leavesRead++ === LEAF_BUDGET) {
        // A skipped leaf can still have a matching root zone. Keep the next
        // group's ordinal so the caller resumes without reopening those leaves.
        next = { ...next, offset };
        return page();
      }
      const groupCount = Math.min(GROUP, count - offset);
      const end = root[group + 1]?.offset ?? length;
      const leaf = await list.zones(zone?.offset ?? 0, Math.ceil(groupCount / BLOCK));
      const firstBlock = Math.max(Math.floor(Math.max(0, next.offset - offset) / BLOCK), zoneForId(leaf, startId));
      for (let block = firstBlock; block < leaf.length; block++) {
        const entry = leaf[block];
        const following = leaf[block + 1];
        if (entry.first >= maxId) return { ids, nextCursor: null };
        if (!zoneMatches(entry) || (following?.first ?? root[group + 1]?.first ?? Infinity) <= startId) continue;
        if (examined >= SCAN_BUDGET) return page();
        const input = await list.range(entry.offset, following?.offset ?? end);
        const rows = postings(input, Math.min(BLOCK, groupCount - block * BLOCK), this.warmMeta);
        if (await visit(rows, offset + block * BLOCK)) return page();
      }
    }
    return { ids, nextCursor: null };
  }
}
