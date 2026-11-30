import { decodeMove, encodeMove } from "@/src/chess/opening-book-format";

export const MAIA_BANDS = [2000, 2200, 2400, 2600] as const;
export type MaiaBand = typeof MAIA_BANDS[number];
export type Wdl = readonly [win: number, draw: number, loss: number];
export type EvaluatedMove = { uci: string; wdl: Wdl };
export type OpeningPrepTable = {
  size: number;
  positionFor(key: bigint, band: MaiaBand): OpeningPrepRow | "unknown";
};

export type OpeningPrepRow = {
  stockfish: readonly EvaluatedMove[];
  maia: readonly (readonly [uci: string, probability: number])[];
  /** Best line's score in centipawns from the side to move, clamped to ±1000 (mate = ±1000). */
  cp?: number;
  /** Raw Maia value head at this band, side-to-move [win, draw, loss] probabilities. */
  maiaWdl?: Wdl;
};

type JsonScore = { cp?: number; mate?: number };
type JsonRow = {
  key: string;
  stockfish: (EvaluatedMove & { score?: JsonScore })[];
  maia: Record<MaiaBand, { policy: [string, number][]; wdl?: number[] }>;
};

const PROBABILITY_SCALE = 100_000_000; // JSONL probabilities have eight decimal places.
const CP_LIMIT = 1000; // Matches the combined-calibration clamp; mate counts as ±1000.

function clampedCp(score: JsonScore | undefined): number | null {
  if (score?.mate !== undefined && Number.isFinite(score.mate) && score.mate !== 0) {
    return Math.sign(score.mate) * CP_LIMIT;
  }
  if (score?.cp !== undefined && Number.isFinite(score.cp)) {
    return Math.max(-CP_LIMIT, Math.min(CP_LIMIT, Math.round(score.cp)));
  }
  return null;
}

// Per row: line count, best-line cp + CP_LIMIT + 1 (0 = absent), (move code,
// wins, draws) triples, then one block per Maia band: a move count, the value
// head's three scaled probabilities (all 0 = absent), and (move code,
// probability) pairs.
function packRow(row: JsonRow): Uint32Array | null {
  if (!Array.isArray(row.stockfish) || row.stockfish.length > 5) return null;
  const cp = clampedCp(row.stockfish[0]?.score);
  const packed = [row.stockfish.length, cp === null ? 0 : cp + CP_LIMIT + 1];
  for (const { uci, wdl } of row.stockfish) {
    const code = encodeMove(uci);
    if (code < 0 || wdl?.length !== 3 ||
        !wdl.every(value => Number.isInteger(value) && value >= 0) ||
        wdl[0] + wdl[1] + wdl[2] !== 1000) return null;
    packed.push(code, wdl[0], wdl[1]);
  }
  for (const band of MAIA_BANDS) {
    const policy = row.maia?.[band]?.policy;
    if (!Array.isArray(policy) || policy.length > 12) return null;
    packed.push(policy.length);
    const wdl = row.maia[band].wdl;
    if (Array.isArray(wdl) && wdl.length === 3 && wdl.every(value => Number.isFinite(value) && value >= 0 && value <= 1)) {
      packed.push(...wdl.map(value => Math.round(value * PROBABILITY_SCALE)));
    } else {
      packed.push(0, 0, 0);
    }
    for (const [uci, probability] of policy) {
      const code = encodeMove(uci);
      if (code < 0 || !Number.isFinite(probability) || probability < 0 || probability > 1) return null;
      packed.push(code, Math.round(probability * PROBABILITY_SCALE));
    }
  }
  return Uint32Array.from(packed);
}

function unpackRow(packed: Uint32Array, band: MaiaBand): OpeningPrepRow {
  const stockfish: EvaluatedMove[] = [];
  const cp = packed[1] ? packed[1] - CP_LIMIT - 1 : undefined;
  let offset = 2;
  for (let i = 0; i < packed[0]; i += 1) {
    const uci = decodeMove(packed[offset++]);
    const win = packed[offset++];
    const draw = packed[offset++];
    stockfish.push({ uci, wdl: [win, draw, 1000 - win - draw] });
  }
  for (let i = 0; i < MAIA_BANDS.indexOf(band); i += 1) {
    offset += 4 + 2 * packed[offset];
  }
  const count = packed[offset++];
  const value = [packed[offset++], packed[offset++], packed[offset++]] as const;
  const maiaWdl: Wdl | undefined = value[0] + value[1] + value[2] > 0 ?
    [value[0] / PROBABILITY_SCALE, value[1] / PROBABILITY_SCALE, value[2] / PROBABILITY_SCALE] : undefined;
  const maia: [string, number][] = [];
  for (let i = 0; i < count; i += 1) {
    maia.push([decodeMove(packed[offset++]), packed[offset++] / PROBABILITY_SCALE]);
  }
  return { stockfish, maia, ...(cp === undefined ? {} : { cp }), ...(maiaWdl ? { maiaWdl } : {}) };
}

/** Inflate and parse one line at a time. A failed or incomplete table is unavailable. */
export async function parseOpeningPrepTable(gzip: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<OpeningPrepTable | "unavailable"> {
  const rows = new Map<bigint, Uint32Array>();
  let expectedRows: number | undefined;

  function readLine(line: string): boolean {
    if (expectedRows === undefined) {
      const header = JSON.parse(line);
      if (header?.format !== "opening-prep-v1" ||
          !Number.isSafeInteger(header.records) || header.records < 0) return false;
      expectedRows = header.records;
      return true;
    }
    const row: JsonRow = JSON.parse(line);
    if (!/^[0-9a-f]{16}$/.test(row?.key)) return false;
    const key = BigInt(`0x${row.key}`);
    const packed = packRow(row);
    if (!packed || rows.has(key) || rows.size >= expectedRows) return false;
    rows.set(key, packed);
    return true;
  }

  try {
    const reader = gzip.pipeThrough(new DecompressionStream("gzip"))
      .pipeThrough(new TextDecoderStream("utf-8", { fatal: true })).getReader();
    try {
      let pending = "";
      let parsedLines = 0;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const chunk = pending + value;
        let start = 0;
        for (let end = chunk.indexOf("\n"); end >= 0; end = chunk.indexOf("\n", start)) {
          if (!readLine(chunk.slice(start, end))) return "unavailable";
          start = end + 1;
          // Parsing ~71k rows takes seconds; yield so the page stays responsive.
          if (++parsedLines % YIELD_EVERY_LINES === 0) await yieldToEventLoop();
        }
        pending = chunk.slice(start);
      }
      if (pending && !readLine(pending)) return "unavailable";
    } finally {
      await reader.cancel();
    }
  } catch {
    return "unavailable";
  }

  if (rows.size !== expectedRows) return "unavailable";
  return {
    size: rows.size,
    positionFor(key, band) {
      const packed = rows.get(key);
      return packed ? unpackRow(packed, band) : "unknown";
    },
  };
}

const YIELD_EVERY_LINES = 2_000;
function yieldToEventLoop(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

export const OPENING_PREP_TABLE_VERSION = "opening-prep-v1-d18-2000";
const TABLE_URL = `/engine/opening-prep/${OPENING_PREP_TABLE_VERSION}.jsonl.gz`;
const RETRY_MS = 5 * 60_000;
let loaded: OpeningPrepTable | undefined;
let loading: Promise<OpeningPrepTable | "unavailable"> | undefined;
let failedAt: number | undefined;

async function download(): Promise<OpeningPrepTable | "unavailable"> {
  try {
    const response = await fetch(TABLE_URL);
    return response.ok && response.body ? await parseOpeningPrepTable(response.body) : "unavailable";
  } catch {
    return "unavailable";
  }
}

/** Share the session's download and retry failures after five minutes or on request. */
export function loadOpeningPrepTable({ retry = false } = {}): Promise<OpeningPrepTable | "unavailable"> {
  if (loaded) return Promise.resolve(loaded);
  if (loading) return loading;
  if (!retry && failedAt !== undefined && Date.now() - failedAt < RETRY_MS) {
    return Promise.resolve("unavailable");
  }
  loading = download()
    .catch((): "unavailable" => "unavailable")
    .then(result => {
      if (result === "unavailable") failedAt = Date.now();
      else loaded = result;
      return result;
    })
    .finally(() => {
      loading = undefined;
    });
  return loading;
}
