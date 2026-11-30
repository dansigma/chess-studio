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
};

type JsonRow = {
  key: string;
  stockfish: EvaluatedMove[];
  maia: Record<MaiaBand, { policy: [string, number][] }>;
};

const PROBABILITY_SCALE = 100_000_000; // JSONL probabilities have eight decimal places.

// Per row: line count, (move code, wins, draws) triples, then one block per
// Maia band containing a move count and (move code, probability) pairs.
function packRow(row: JsonRow): Uint32Array | null {
  if (!Array.isArray(row.stockfish) || row.stockfish.length > 5) return null;
  const packed = [row.stockfish.length];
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
  let offset = 1;
  for (let i = 0; i < packed[0]; i += 1) {
    const uci = decodeMove(packed[offset++]);
    const win = packed[offset++];
    const draw = packed[offset++];
    stockfish.push({ uci, wdl: [win, draw, 1000 - win - draw] });
  }
  for (let i = 0; i < MAIA_BANDS.indexOf(band); i += 1) {
    offset += 1 + 2 * packed[offset];
  }
  const count = packed[offset++];
  const maia: [string, number][] = [];
  for (let i = 0; i < count; i += 1) {
    maia.push([decodeMove(packed[offset++]), packed[offset++] / PROBABILITY_SCALE]);
  }
  return { stockfish, maia };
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
