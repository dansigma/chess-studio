import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import { OPENING_BOOK_MANIFEST } from "@/src/chess/opening-book-manifest";
import type { PositionEval } from "@/src/chess/review-engine";
import { loadCountsBook } from "@/src/lib/opening-book-counts";
import { opponentMaiaBand } from "@/src/lib/prep/opponent-model";
import { loadOpeningPrepTable, OPENING_PREP_TABLE_VERSION, type Wdl } from "@/src/lib/prep/opening-prep-table";
import { searchWeapons, type WeaponEvaluation, type WeaponPosition, type WeaponSearchInput } from "@/src/lib/prep/weapon-search";
import { combinedChances } from "./maia/calibration";
import { MaiaClient } from "./maia/maia-client";
import { MAIA_MODEL_URLS } from "./maia/model-sessions";
import { clampMaiaElo, type MaiaResult } from "./maia/protocol";
import { createReviewPool, reviewPoolSize } from "./review-pool";
import { REVIEW_WORKER_URL, StockfishEngine } from "./stockfish-client";
import type { WeaponSearchMessage } from "./weapon-search";
import { readWeaponCache, weaponCacheKey, writeWeaponCache } from "./weapon-search-cache";

// Bump when search, Stockfish, model calibration or opponent blend semantics change.
const SEARCH_VERSION = "weapon-search-v1-sf19-opponent-v1-ft-calibration-v1";
const post = (message: WeaponSearchMessage) => self.postMessage(message);

async function run(input: WeaponSearchInput) {
  const [table, countsBook] = await Promise.all([loadOpeningPrepTable(), loadCountsBook()]);
  const key = await weaponCacheKey(input, [
    SEARCH_VERSION, table === "unavailable" ? "no-table" : OPENING_PREP_TABLE_VERSION,
    countsBook ? OPENING_BOOK_MANIFEST.countsFile : "no-counts", MAIA_MODEL_URLS.ft,
  ]).catch(() => undefined);
  const cached = key && await readWeaponCache(key).catch(() => undefined);
  if (cached) {
    for (const opening of new Set(input.lines.map(line => line.opening))) {
      post({ progress: { opening, stage: "done", done: 1, total: 1 } });
    }
    return cached;
  }

  const userBand = clampMaiaElo(input.userRating);
  const opponentBand = opponentMaiaBand(input.opponent.rating);
  const userSide = input.userColor === "white" ? "w" : "b";
  const sfCache = new Map<string, Promise<PositionEval | null>>();
  const maiaCache = new Map<string, Promise<MaiaResult>>();
  const newSession = () => ({
    pool: createReviewPool({
      size: reviewPoolSize(),
      createClient: () => new StockfishEngine("lite", {
        workerUrl: REVIEW_WORKER_URL, includePvSan: false, showWdl: true,
      }),
    }),
    maia: new MaiaClient(),
    queue: Promise.resolve(),
  });
  let session = newSession();
  let active: AbortSignal | undefined;
  const dispose = () => {
    session.pool.dispose();
    session.maia.dispose();
  };

  function selectSession(signal: AbortSignal) {
    if (active === signal) return session;
    if (active?.aborted) session = newSession();
    active?.removeEventListener("abort", dispose);
    active = signal;
    active.addEventListener("abort", dispose, { once: true });
    return session;
  }

  function predict(position: WeaponPosition, band: number, current: typeof session) {
    const { fens, signal } = position;
    const cacheKey = `${band}:${fens.map(bookKey).join(",")}`;
    let work = maiaCache.get(cacheKey);
    if (!work) {
      // MaiaClient replaces queued requests. Serialize here so every position
      // gets its own inference while Stockfish can fill the review pool.
      work = current.queue.then(() => {
        signal.throwIfAborted();
        return current.maia.analyze({ fens, elo: band, oppoElo: band, lines: 5, model: "ft" });
      });
      maiaCache.set(cacheKey, work);
      current.queue = work.then(() => undefined, () => { maiaCache.delete(cacheKey); });
    }
    return work;
  }

  async function evaluate(position: WeaponPosition): Promise<WeaponEvaluation | null> {
    const { fen, stage, signal } = position;
    signal.throwIfAborted();
    const board = new Chess(fen);
    const userTurn = board.turn() === userSide;
    const band = userTurn ? userBand : opponentBand;
    const posKey = bookKey(fen);
    // The table has Maia policies at 2000+, and native Stockfish WDL. It
    // contains neither value logits nor centipawns for the combined model.
    const row = table === "unavailable" ? "unknown" :
      table.positionFor(posKey, opponentMaiaBand(band));
    if (row !== "unknown" && row.stockfish.length) return row;

    const current = selectSession(signal);
    const depth = stage === "shortlist" ? 8 : 14;
    const sfKey = `${depth}:${posKey}:${fen.split(" ")[4]}`;
    const legalMoves = board.moves().length;
    let search = sfCache.get(sfKey);
    if (!search) {
      search = current.pool.analyze(fen, {
        depth, lines: 5, timeoutMs: 15_000, fresh: true, legalMoves, requireCompleteDepth: true,
      })
        .then(result => {
          if (!result?.lines.every(line => line.uci && line.wdl) ||
              result.lines.length < Math.min(5, legalMoves) ||
              (result.depth < depth && legalMoves > 1 && !result.lines.some(line => Math.abs(line.whitePawns) >= 900))) {
            return null;
          }
          return result;
        });
      sfCache.set(sfKey, search);
      void search.then(result => { if (!result) sfCache.delete(sfKey); }, () => sfCache.delete(sfKey));
    }
    const settle = await Promise.all([
      search,
      predict(position, band, current),
      position.leaf && userBand !== opponentBand ? predict(position, userTurn ? opponentBand : userBand, current) : null,
    ]).catch(() => null);
    if (!settle) {
      signal.throwIfAborted();
      return null;
    }
    const [evaluation, maia, otherMaia] = settle;
    if (!evaluation) return null;
    const stockfish = evaluation.lines.flatMap(({ uci, wdl }) => uci && wdl ? [{ uci, wdl }] : []);
    const best = evaluation.lines[0];
    const maiaPolicy = maia.moves.map(({ uci, prob }) => [uci, prob] as const);
    if (!position.leaf || !maia.chances || !best) return { stockfish, maia: maiaPolicy };

    const cp = best.whitePawns * 100;
    const moving = combinedChances(maia.chances, cp, fen, band);
    const other = otherMaia?.chances ?
      combinedChances(otherMaia.chances, cp, fen, userTurn ? opponentBand : userBand) : moving;
    // Each side supplies its own calibrated win-vs-draw odds. Normalize the
    // two symmetric predictions to a single WDL distribution.
    const white = board.turn() === "w" ? moving : other;
    const black = board.turn() === "b" ? moving : other;
    const whiteOdds = white.white / white.draw;
    const blackOdds = black.black / black.draw;
    const total = 1 + whiteOdds + blackOdds;
    const wdl: Wdl = [1000 * whiteOdds / total, 1000 / total, 1000 * blackOdds / total];
    const leafWdl: Wdl = board.turn() === "w" ? wdl : [wdl[2], wdl[1], wdl[0]];
    return { stockfish, maia: maiaPolicy, leafWdl };
  }

  try {
    const result = await searchWeapons(input, {
      evaluate, countsBook, now: () => performance.now(), deadline: ms => AbortSignal.timeout(ms),
      onProgress: progress => post({ progress }),
    });
    // Partial results depend on machine speed or transient engine failures.
    if (key && !result.timedOutOpenings.length && !result.skippedBranches) {
      await writeWeaponCache(key, result).catch(() => undefined);
    }
    return result;
  } finally {
    active?.removeEventListener("abort", dispose);
    dispose();
  }
}

self.onmessage = async ({ data }: MessageEvent<WeaponSearchInput>) => {
  try {
    post({ result: await run(data) });
  } catch (error) {
    post({ error: error instanceof Error ? error.message : String(error) });
  }
};
