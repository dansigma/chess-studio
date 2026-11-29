import type { EngineInfo, EngineSearchObserver, StockfishEngine } from "../stockfish-client";
import { resolveMaiaClassicalRerank } from "./classical-rerank";
import type { MaiaResult } from "./protocol";
import { extractSfScores, rerankMoves, type SfScore } from "./rerank";
import { extractRerankV2Features, rerankV2Probs, v2Candidates, type RerankV2Weights } from "./rerank-v2";

type SearchEngine = Pick<StockfishEngine, "analyze" | "subscribe" | "stopSearch">;

function search(
  engine: SearchEngine,
  signal: AbortSignal,
  fen: string,
  depth: number,
  multiPv: number,
  moves?: string[],
  observer?: EngineSearchObserver,
) {
  return new Promise<EngineInfo>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    let unsubscribe: (() => void) | undefined;
    let finished = false;
    const finish = () => {
      finished = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      unsubscribe?.();
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };
    const timeout = setTimeout(() => {
      finish();
      engine.stopSearch();
      reject(new Error("Maia Stockfish search timed out"));
    }, 8000);
    signal.addEventListener("abort", abort, { once: true });
    try {
      engine.analyze(fen, depth, multiPv, 1, moves?.join(" "), !observer, observer);
      unsubscribe = engine.subscribe((info) => {
        if (info.running || info.fen !== fen) return;
        finish();
        if (info.failed) reject(new Error("Maia Stockfish search failed"));
        else resolve(info);
      });
      // subscribe also reports the current state synchronously.
      if (finished) unsubscribe();
    } catch (error) {
      finish();
      reject(error);
    }
  });
}

type ScoredLine = { score: SfScore; depth: number; exact: boolean };
function updateScore(scores: Map<string, ScoredLine>, move: string, line: ScoredLine) {
  const previous = scores.get(move);
  if (!previous || line.depth > previous.depth || (line.depth === previous.depth && line.exact && !previous.exact)) {
    scores.set(move, line);
  }
}

function captureScores(candidates?: string[]) {
  let best: string | undefined;
  let bestD4: string | undefined;
  let bestD6: string | undefined;
  const d4 = new Map<string, ScoredLine>();
  const d6 = new Map<string, ScoredLine>();
  const d10 = new Map<string, ScoredLine>();
  const scores = (lines: Map<string, ScoredLine>) =>
    Object.fromEntries(Array.from(lines, ([uci, line]) => [uci, line.score]));
  const observer: EngineSearchObserver = {
    onStart() {
      best = bestD4 = bestD6 = undefined;
      d4.clear();
      d6.clear();
      d10.clear();
    },
    onLine(line) {
      const uci = line.pvUci[0];
      if (!uci) return;
      if (!candidates) {
        if (line.depth === 4) bestD4 = uci;
        if (line.depth === 6) bestD6 = uci;
        return;
      }
      if (!candidates.includes(uci)) return;
      const score: SfScore | null = line.mate !== null ? { kind: "mate", value: line.mate }
        : line.scoreCp !== null ? { kind: "cp", value: line.scoreCp } : null;
      if (!score) return;
      const entry = { score, depth: line.depth, exact: line.bound === null };
      if (line.depth === 4) updateScore(d4, uci, entry);
      if (line.depth === 6) updateScore(d6, uci, entry);
      updateScore(d10, uci, entry);
    },
    onBestMove(move) { best = move; },
  };
  return {
    observer,
    result: () => ({ best, bestD4, bestD6, scoresD4: scores(d4), scoresD6: scores(d6), scoresD10: scores(d10) }),
  };
}

export async function searchClassicalBest(engine: SearchEngine, signal: AbortSignal, fen: string, depth: number) {
  const capture = captureScores();
  await search(engine, signal, fen, depth, 1, undefined, capture.observer);
  const { best, bestD4, bestD6 } = capture.result();
  if (!best) throw new Error("Missing unconstrained Stockfish best move");
  return { best, bestD4, bestD6 };
}

export async function rerankClassicalPosition(
  engine: SearchEngine,
  signal: AbortSignal,
  fen: string,
  elo: number,
  previousUci: string | undefined,
  { moves, chances, inferenceMs }: MaiaResult,
  bestSearch: Promise<Awaited<ReturnType<typeof searchClassicalBest>> | null>,
  weights: Promise<RerankV2Weights | null>,
) {
  const cfg = resolveMaiaClassicalRerank(elo);
  const dev = process.env.NODE_ENV === "development";
  const timing = { fen, elo, inferenceMs, candidatesMs: 0, rerankMs: 0, fallbackMs: 0 };
  const now = () => dev ? performance.now() : 0;
  let legacyLines: EngineInfo["lines"] | undefined;
  try {
    const best = await bestSearch;
    signal.throwIfAborted();
    if (!best || !chances || !moves.some(({ uci }) => uci === best.best)) throw new Error("Missing Maia v2 inputs");
    const candidates = v2Candidates(moves, best.best).map(({ uci }) => uci);
    const capture = captureScores(candidates);
    const searchStart = now();
    try {
      const info = await search(engine, signal, fen, cfg.depth, candidates.length, candidates, capture.observer);
      if (candidates.length === Math.min(cfg.k, moves.length) && info.lines.length === candidates.length) {
        legacyLines = info.lines;
      }
    } finally {
      timing.candidatesMs = now() - searchStart;
    }
    const scores = capture.result();
    if (candidates.some((move) => !scores.scoresD10[move])) throw new Error("Incomplete Stockfish candidate scores");
    const model = await weights;
    signal.throwIfAborted();
    if (!model) throw new Error("Missing Maia v2 weights");
    const start = now();
    const features = extractRerankV2Features(fen, elo, previousUci, moves, chances, { ...scores, ...best });
    const { candProbs } = rerankV2Probs(model, features);
    // Preserve the raw probability of each non-candidate and redistribute only the candidate mass.
    const candidateMass = features.candidates.reduce((sum, { prob }) => sum + prob, 0);
    const rerankedMass = candProbs.reduce((sum, prob) => sum + prob, 0);
    if (!(rerankedMass > 0)) throw new Error("Missing Maia v2 candidate probability");
    const scale = candidateMass / rerankedMass;
    const reranked = [
      ...features.candidates.map(({ uci }, index) => ({ uci, prob: candProbs[index] * scale })),
      ...moves.filter(({ uci }) => !candidates.includes(uci)),
    ].sort((a, b) => b.prob - a.prob);
    timing.rerankMs = now() - start;
    return reranked;
  } catch {
    signal.throwIfAborted();
    const start = now();
    const top = moves.slice(0, cfg.k).map(({ uci }) => uci);
    try {
      const lines = legacyLines ?? (await search(engine, signal, fen, cfg.depth, top.length, top)).lines;
      timing.fallbackMs = now() - start;
      const scores = extractSfScores(lines);
      const rerankStart = now();
      const result = rerankMoves(moves, scores, cfg, cfg.k);
      timing.rerankMs += now() - rerankStart;
      return result;
    } finally {
      timing.fallbackMs ||= now() - start;
    }
  } finally {
    if (dev && !signal.aborted) console.debug("[Maia timing] Classical re-rank (ms)", timing);
  }
}
