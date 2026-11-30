import type { GameTree } from "@/src/chess/tree";
import { buildPreparationBoard, type PreparationInput } from "@/src/lib/prep/preparation-board";
import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { PositionEval } from "@/src/chess/review-engine";
import { loadCountsBook } from "@/src/lib/opening-book-counts";
import { opponentMaiaBand } from "@/src/lib/prep/opponent-model";
import { loadOpeningPrepTable, type Wdl } from "@/src/lib/prep/opening-prep-table";
import { PREP_TABLE_UNAVAILABLE, searchWeapons, type WeaponEvaluation, type WeaponPosition, type WeaponProgress, type WeaponSearchInput, type WeaponSearchResult } from "@/src/lib/prep/weapon-search";
import { combinedChances } from "./maia/calibration";
import { MaiaClient } from "./maia/maia-client";
import { clampMaiaElo, type MaiaChances, type MaiaResult } from "./maia/protocol";
import { createReviewPool, reviewPoolSize } from "./review-pool";
import { REVIEW_WORKER_URL, StockfishEngine } from "./stockfish-client";
import type { WeaponWorkerMessage } from "./weapon-search";
import { readWeaponCache, weaponCacheKey, weaponSearchVersions, writeWeaponCache } from "./weapon-search-cache";

const post = (message: WeaponWorkerMessage<WeaponSearchResult | GameTree, WeaponProgress | number>) => self.postMessage(message);

async function run(input: WeaponSearchInput, preparation?: PreparationInput) {
  const countsBook = await loadCountsBook();
  const versions = weaponSearchVersions(Boolean(countsBook));
  const key = preparation ? undefined : await weaponCacheKey(input, versions).catch(() => undefined);
  const cached = key ? await readWeaponCache(key).catch(() => undefined) : undefined;
  if (cached) {
    for (const opening of new Set(input.lines.map(line => line.opening))) {
      post({ progress: { opening, stage: "done", done: 1, total: 1 } });
    }
    return cached;
  }

  const loadedTable = await loadOpeningPrepTable();
  if (loadedTable === "unavailable") throw new Error(PREP_TABLE_UNAVAILABLE);
  const table = loadedTable;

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
    // The table has Maia policies and value heads at 2000+, Stockfish lines and
    // the best line's centipawns. Leaves use the same human-calibrated WDL as
    // live positions, so in-table and off-table lines compare on one scale.
    const row = table.positionFor(posKey, opponentMaiaBand(band));
    if (row !== "unknown" && row.stockfish.length) {
      if (!position.leaf) return row;
      const otherBand = userTurn ? opponentBand : userBand;
      const otherRow = otherBand === band ? row :
        table.positionFor(posKey, opponentMaiaBand(otherBand));
      const leafWdl = row.cp !== undefined && row.maiaWdl && otherRow !== "unknown" && otherRow.maiaWdl ?
        calibratedLeafWdl(board, fen, row.cp, row.maiaWdl, band, otherRow.maiaWdl, otherBand) : undefined;
      if (leafWdl) return { ...row, leafWdl };
      // Without the table's value data, fall through to the live evaluation.
    }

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
    return { stockfish, maia: maiaPolicy, leafWdl: mergeSides(board, moving, other) };
  }

  // Each side supplies its own calibrated win-vs-draw odds. Normalize the
  // two symmetric predictions to a single side-to-move WDL distribution.
  function mergeSides(board: Chess, moving: MaiaChances, other: MaiaChances): Wdl {
    const white = board.turn() === "w" ? moving : other;
    const black = board.turn() === "b" ? moving : other;
    const whiteOdds = white.white / white.draw;
    const blackOdds = black.black / black.draw;
    const total = 1 + whiteOdds + blackOdds;
    const wdl: Wdl = [1000 * whiteOdds / total, 1000 / total, 1000 * blackOdds / total];
    return board.turn() === "w" ? wdl : [wdl[2], wdl[1], wdl[0]];
  }

  /** Table values are side-to-move; the combined calibration takes White's view. */
  function calibratedLeafWdl(
    board: Chess, fen: string, cpToMove: number,
    movingWdl: Wdl, movingBand: number, otherWdl: Wdl, otherBand: number,
  ): Wdl {
    const white = board.turn() === "w";
    const chances = ([w, d, l]: Wdl): MaiaChances => white ?
      { white: w, draw: d, black: l } : { white: l, draw: d, black: w };
    const cpWhite = white ? cpToMove : -cpToMove;
    const moving = combinedChances(chances(movingWdl), cpWhite, fen, movingBand);
    const other = otherBand === movingBand ? moving : combinedChances(chances(otherWdl), cpWhite, fen, otherBand);
    return mergeSides(board, moving, other);
  }

  try {
    if (preparation) {
      return await buildPreparationBoard(preparation, {
        evaluate, countsBook, versions, signal: new AbortController().signal,
        onProgress: progress => post({ progress }),
      });
    }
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

self.onmessage = async ({ data }: MessageEvent<WeaponSearchInput | { preparation: PreparationInput }>) => {
  try {
    post({ result: "preparation" in data ? await run(data.preparation.search, data.preparation) : await run(data) });
  } catch (error) {
    post({ error: error instanceof Error ? error.message : String(error) });
  }
};
