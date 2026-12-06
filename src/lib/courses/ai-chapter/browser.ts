// SIG-1667: browser wiring of the chapter tree builder: Base XD over
// `fetchXdMoves`, Stockfish 19 lite through the Game Review's own engine pool
// (outside the shared analysis engine, so a chapter build never preempts the
// panel) and a dedicated Maia worker.
import { MaiaClient } from "@/src/engine/maia/maia-client";
import { ReviewEnginePool } from "@/src/engine/review-pool";
import { REVIEW_WORKER_URL, StockfishEngine } from "@/src/engine/stockfish-client";
import { fetchXdGames, fetchXdMoves } from "@/src/lib/xd-database/explorer";
import { buildChapterTree } from "./chapter-tree";
import type { BuildChapterTreeInput, ChapterTree, ChapterTreeDeps, ChapterXdPosition } from "./types";
import { withPersistentEvalCache } from "./workspace";

const STOCKFISH_TIMEOUT_MS = 20_000;

/** Base XD moves source (the unfiltered XD tree; no Lichess). */
export function createXdSource(fetchImpl?: typeof fetch): ChapterTreeDeps["xd"] {
  return async (fen, signal): Promise<ChapterXdPosition> => {
    const response = await fetchXdMoves(fen, signal, fetchImpl);
    const moves = response.moves.map(({ uci, san, games, white, draws, black }) => ({
      uci, san, games, white, draws, black,
    }));
    return {
      total: response.total ?? moves.reduce((sum, m) => sum + m.games, 0),
      white: response.white,
      draws: response.draws,
      black: response.black,
      moves,
    };
  };
}

/** Real browser dependencies. The caller disposes them (or aborts the signal). */
export function createBrowserChapterTreeDeps(
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): { deps: ChapterTreeDeps; dispose: () => void } {
  // `showWdl` is off by default in `StockfishEngine`; traps need native WDL for
  // expected score (otherwise they fall back to `whiteWinChance`).
  const pool = new ReviewEnginePool({
    size: 1,
    isCancelled: () => options.signal?.aborted ?? false,
    createClient: () => new StockfishEngine("lite", { workerUrl: REVIEW_WORKER_URL, showWdl: true }),
  });
  const maia = new MaiaClient();
  const dispose = () => {
    pool.dispose();
    maia.dispose();
  };
  return {
    deps: {
      xd: createXdSource(options.fetchImpl),
      xdGames: async (fen, signal) => (await fetchXdGames(fen, {}, signal, options.fetchImpl)).games,
      stockfish: (fen, request) =>
        pool.analyze(fen, {
          depth: request.depth,
          lines: request.multiPv,
          timeoutMs: STOCKFISH_TIMEOUT_MS,
          fresh: true,
          legalMoves: request.legalMoves,
          requireCompleteDepth: true,
        }),
      maia: (fens, request) =>
        maia.analyze({ fens, elo: request.elo, oppoElo: request.oppoElo, lines: request.lines, model: "ft" }),
    },
    dispose,
  };
}

/** Builds one chapter tree with dedicated workers, disposed when it ends. */
export async function buildBrowserChapterTree(
  input: BuildChapterTreeInput,
  options: { fetchImpl?: typeof fetch; usePersistentCache?: boolean } = {},
): Promise<ChapterTree> {
  const { deps, dispose } = createBrowserChapterTreeDeps({ signal: input.signal, fetchImpl: options.fetchImpl });
  const activeDeps = options.usePersistentCache === false ? deps : withPersistentEvalCache(deps);
  input.signal?.addEventListener("abort", dispose, { once: true });
  try {
    return await buildChapterTree(input, activeDeps);
  } finally {
    input.signal?.removeEventListener("abort", dispose);
    dispose();
  }
}
