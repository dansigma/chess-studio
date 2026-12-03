import { Chess } from "chess.js";
import type { AnalyzeOptions, PositionEval } from "@/src/chess/review-engine";
import { newNodeId } from "@/src/chess/tree";
import { createSearchEngine, type SearchEngine } from "@/src/engine/search-engine";
import { MAX_LINES, REVIEW_WORKER_URL, StockfishEngine } from "@/src/engine/stockfish-client";
import { lineStudentColor } from "./student-side";
import type { CourseChapter, CourseColor } from "./types";
import {
  canRewriteQualityLine, finishQualityChange, mainPositions, parseQualityLines,
  qualityChange, studentTurn, type QualityChange,
} from "./quality";

type Evaluate = SearchEngine["analyze"];
const MATE_SCORE_PAWNS = 900;

export async function previewEngineAlternatives(
  chapters: readonly CourseChapter[],
  color: CourseColor,
  { depth, centipawns, signal, onProgress, evaluate }: {
    depth: number;
    centipawns: number;
    signal: AbortSignal;
    onProgress: (done: number, total: number) => void;
    evaluate: Evaluate;
  },
): Promise<QualityChange[]> {
  const changes: QualityChange[] = [];
  const work = parseQualityLines(chapters).flatMap((line) => {
    if (!line.pgn.trim()) return [];
    if (!canRewriteQualityLine(line)) {
      changes.push(qualityChange(line, { skipped: true }));
      return [];
    }
    const positions = mainPositions(line.game.tree).filter(({ fen, move }) => studentTurn(fen, lineStudentColor(color, line.game.tree)) && move.from && move.to);
    return [{ line, positions }];
  });
  const total = work.reduce((count, item) => count + item.positions.length, 0);
  let done = 0;
  onProgress(done, total);
  const cache = new Map<string, PositionEval>();
  for (const { line, positions } of work) {
    const result = qualityChange(line);
    for (const { fen, move, siblings } of positions) {
      signal.throwIfAborted();
      const board = new Chess(fen);
      const legalMoves = board.moves({ verbose: true });
      const candidates = legalMoves.filter((candidate) => candidate.lan !== move.uci);
      if (candidates.length === legalMoves.length) throw new Error("Course move is missing from legal moves");
      const existing = new Set(siblings.map((node) => node.uci));
      // Compare the course move to every legal candidate at the same root and
      // depth. MultiPV is capped, so keep the course move in each batch.
      for (let index = 0; index < candidates.length; index += MAX_LINES - 1) {
        const batch = candidates.slice(index, index + MAX_LINES - 1);
        if (batch.every((candidate) => existing.has(candidate.lan))) continue;
        const searchMoves = [move.uci, ...batch.map((candidate) => candidate.lan)].join(" ");
        const key = `${fen} | ${searchMoves}`;
        const count = batch.length + 1;
        const options: AnalyzeOptions = { depth, lines: count, legalMoves: count, timeoutMs: 25_000, fresh: true, requireCompleteDepth: true };
        const evaluation = cache.get(key) ?? await evaluate(fen, options, searchMoves);
        signal.throwIfAborted();
        const scores = new Map(evaluation?.lines.map(({ uci, whitePawns }) => [uci, whitePawns]));
        const baseline = scores.get(move.uci);
        if (!evaluation || evaluation.depth < depth || baseline === undefined ||
            batch.some((candidate) => !scores.has(candidate.lan))) {
          throw new Error("Stockfish did not finish scoring the position");
        }
        cache.set(key, evaluation);

        for (const candidate of batch) {
          const score = scores.get(candidate.lan)!;
          const bothCentipawns = Math.abs(baseline) < MATE_SCORE_PAWNS && Math.abs(score) < MATE_SCORE_PAWNS;
          const equivalent = bothCentipawns
            ? Math.round(Math.abs(baseline - score) * 100) <= centipawns
            : baseline === score;
          if (!equivalent || existing.has(candidate.lan)) continue;
          siblings.push({
            id: newNodeId(), san: candidate.san, uci: candidate.lan, fen: candidate.after,
            from: candidate.from, to: candidate.to, children: [],
          });
          result.changes++;
          result.details.push(`${move.san} → ${candidate.san}`);
        }
      }
      onProgress(++done, total);
    }
    if (result.changes) changes.push(finishQualityChange(line, result));
  }
  return changes;
}

export async function runQualityEngine(
  chapters: readonly CourseChapter[],
  color: CourseColor,
  options: Omit<Parameters<typeof previewEngineAlternatives>[2], "evaluate">,
) {
  const client = new StockfishEngine("lite", { workerUrl: REVIEW_WORKER_URL });
  const engine = createSearchEngine(client, 1, () => options.signal.aborted);
  const dispose = () => {
    engine.abort();
    client.dispose();
  };
  options.signal.addEventListener("abort", dispose, { once: true });
  try {
    return await previewEngineAlternatives(chapters, color, { ...options, evaluate: engine.analyze });
  } finally {
    options.signal.removeEventListener("abort", dispose);
    dispose();
  }
}
