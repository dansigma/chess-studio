import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import { buildRepertoireIndex } from "@/src/chess/repertoire-deviation";
import { fenKey, type GameTree } from "@/src/chess/tree";
import {
  difficulty, DRAW_WEIGHTS, ERROR_REGRET_THRESHOLD, expectedScore, familiarFromOtherSide,
  opponentPolicy, outOfPreparation, type GameGoal, type Opponent,
} from "./opponent-model";
import type { OpeningPrepRow, Wdl } from "./opening-prep-table";

export const PREP_TABLE_UNAVAILABLE = "opening-prep-table-unavailable";
export const DEFAULT_OPENING_BUDGET_MS = 180_000;
const MAX_PLY = 40;
/** A position search looks ahead from its own ply, but never past this ply. */
const MAX_POSITION_PLY = MAX_PLY + 20;

/** Ply horizon for a search; `endPly` is the position reached by a `searchAtEnd` line. */
export function searchHorizon(endPly?: number): number {
  return endPly === undefined ? MAX_PLY : Math.max(MAX_PLY, Math.min(endPly + MAX_PLY, MAX_POSITION_PLY));
}
const PREP_PLIES = 6;
const SHORTLIST_SIZE = 5;
const FAMILIARITY_DISCOUNT = 0.8;
const EPSILON = 1e-9;

export type WeaponLine = {
  opening: string;
  /** SAN or UCI, from the standard start position or startFen. */
  moves: readonly string[];
  startFen?: string;
  /** Ply at which the opening is entered (zero for a matching start FEN).
   * Opening-line searches default to ply four or the end of a shorter line. */
  openingPly?: number;
  /** Evaluate candidate moves only at the position reached by the entire line. */
  searchAtEnd?: boolean;
};

export type WeaponSearchInput = {
  lines: readonly WeaponLine[];
  opponent: Opponent;
  userColor: "white" | "black";
  userRating: number;
  repertoire?: GameTree;
  goal?: GameGoal;
  soundMargin?: number;
  maxNewMoves?: number;
  avoidOpening?: boolean;
  openingBudgetMs?: number;
};

export type WeaponPosition = {
  fen: string;
  /** Chronological positions, including the current one. */
  fens: readonly string[];
  stage: "shortlist" | "deep";
  leaf: boolean;
  signal: AbortSignal;
};

/** Stockfish and leaf WDL are in side-to-move order, per thousand. */
export type WeaponEvaluation = OpeningPrepRow & { leafWdl?: Wdl };
export type WeaponProgress = {
  opening: string;
  stage: "shortlist" | "deep" | "done" | "timed-out";
  done: number;
  total: number;
};
export type WeaponResult = {
  opening: string;
  ply: number;
  fen: string;
  move: string;
  mainMove: string;
  label: "evita a abertura dele" | "dentro da variante";
  /** Illustrative continuation in UCI, starting with the deviation. */
  line: string[];
  /** Stockfish expected scores at the deviation, with half a point for a draw. */
  soundScore: number;
  mainSoundScore: number | null;
  expectedScore: number;
  mainExpectedScore: number;
  gain: number;
  newMoves: number;
  /** Zero-move lines are ranked using gain with a denominator of one. */
  gainPerNewMove: number;
  /** Along the displayed line: gap ≥ 0.10 E and opponent policy below 50%. */
  hardOnlyMoves: number;
  /** Product of the conditional policy probabilities along that line. */
  findAllChance: number;
  opponentErrorChance: number;
  outOfPreparation: boolean;
  familiarFromOtherSide: boolean;
};
export type WeaponSearchResult = { results: WeaponResult[]; timedOutOpenings: string[]; skippedBranches: number };

export type WeaponSearchOptions = {
  evaluate(position: WeaponPosition): Promise<WeaponEvaluation | null>;
  countsBook?: CountsBook | null;
  signal?: AbortSignal;
  now?: () => number;
  deadline?: (ms: number) => AbortSignal;
  onProgress?: (progress: WeaponProgress) => void;
};

type Position = { board: Chess; fens: readonly string[]; keys: readonly bigint[]; ply: number };
type Point = { pos: Position; mainMove?: string; inRepertoire: boolean; entered: boolean };
type Move = { uci: string; score: number };
type Reply = { stockfish: OpeningPrepRow["stockfish"]; moves: Move[]; policy: ReadonlyMap<string, number>; leafScore: number };
type Rollout = {
  score: number;
  line: string[];
  learn: Set<string>;
  hard: number;
  findAll: number;
  errorChance: number;
  familiar: boolean;
};
type Candidate = { point: Point; mainMove: string; move: string; score: number; familiar: boolean };

const EXPIRED = Symbol("opening budget");
const MISSING = Symbol("missing evaluation");
const NARROW = Symbol("narrow continuation");

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function advance(pos: Position, move: string): Position {
  const board = new Chess(pos.board.fen());
  board.move(move);
  const fen = board.fen();
  return { board, fens: [...pos.fens.slice(-7), fen], keys: [...pos.keys, bookKey(fen)], ply: pos.ply + 1 };
}

function collectPoints(lines: readonly WeaponLine[], side: "w" | "b", known: (fen: string, move: string) => boolean) {
  const openings = new Map<string, { points: Point[]; anchors: Set<bigint>; seen: Set<string> }>();
  for (const line of lines) {
    const opening = openings.get(line.opening) ?? { points: [], anchors: new Set<bigint>(), seen: new Set<string>() };
    openings.set(line.opening, opening);
    const board = new Chess(line.startFen);
    let pos: Position = { board, fens: [board.fen()], keys: [bookKey(board.fen())], ply: 0 };
    const moves = line.searchAtEnd ? line.moves : line.moves.slice(0, MAX_PLY);
    // Without a catalog anchor, both modes treat ply four (or a shorter line's end) as entering the opening.
    const anchorPly = line.searchAtEnd ? line.openingPly ?? Math.min(4, moves.length) : Math.min(line.openingPly ?? 4, moves.length);
    for (const token of moves) {
      const child = advance(pos, token);
      const move = child.board.history({ verbose: true })[0].lan;
      if (!line.searchAtEnd && pos.board.turn() === side) {
        const key = `${bookKey(pos.board.fen())}:${move}:${pos.ply}`;
        if (!opening.seen.has(key)) {
          opening.seen.add(key);
          opening.points.push({
            pos, mainMove: move, entered: pos.ply >= anchorPly,
            inRepertoire: known(pos.board.fen(), move),
          });
        }
      }
      if (child.ply >= anchorPly) opening.anchors.add(bookKey(child.board.fen()));
      pos = child;
    }
    if (line.searchAtEnd && pos.board.turn() === side) {
      opening.points.push({ pos, entered: pos.ply >= anchorPly, inRepertoire: false });
    }
  }
  return openings;
}

function staticRollout(score: number): Rollout {
  return { score, line: [], learn: new Set(), hard: 0, findAll: 1, errorChance: 0, familiar: false };
}

/** Race an evaluator against cancellation even when it ignores the supplied signal. */
async function untilWeaponAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort!: () => void;
  const interrupted = new Promise<never>((_, reject) => {
    abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([interrupted, work]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

/**
 * Search six plies of preparation, followed by two human plies and up to two
 * more for checks, captures or promotions on the engine line. The human
 * backup starts with the full policy's static regret. It replaces the static
 * estimate for selected replies with their continuation values.
 */
export async function searchWeapons(input: WeaponSearchInput, options: WeaponSearchOptions): Promise<WeaponSearchResult> {
  options.signal?.throwIfAborted();
  const side = input.userColor === "white" ? "w" : "b";
  const goal = input.goal ?? "balanced";
  const margin = input.soundMargin ?? 0.03;
  const repertoire = input.repertoire && buildRepertoireIndex(input.repertoire);
  const known = (fen: string, move: string) => repertoire?.get(fenKey(fen))?.some(option => option.uci === move) ?? false;
  const openings = collectPoints(input.lines, side, known);
  const results: WeaponResult[] = [];
  const timedOutOpenings: string[] = [];
  let skippedBranches = 0;
  const cache = new Map<string, Promise<WeaponEvaluation | null>>();

  for (const [opening, { points, anchors }] of openings) {
    const horizon = Math.max(MAX_PLY, ...points.filter(point => !point.mainMove).map(point => searchHorizon(point.pos.ply)));
    const budget = input.openingBudgetMs ?? DEFAULT_OPENING_BUDGET_MS;
    const start = options.now?.() ?? 0;
    const deadline = options.deadline?.(budget);
    const signal = AbortSignal.any([options.signal, deadline].filter(s => s !== undefined));
    const report = (stage: WeaponProgress["stage"], done: number, total: number) =>
      options.onProgress?.({ opening, stage, done, total });
    const checkBudget = () => {
      options.signal?.throwIfAborted();
      if (deadline?.aborted || (options.now?.() ?? start) - start >= budget) throw EXPIRED;
    };

    async function read(pos: Position, stage: WeaponPosition["stage"], leaf: boolean): Promise<Reply> {
      checkBudget();
      const fen = pos.board.fen();
      const userTurn = pos.board.turn() === side;
      const currentKey = pos.keys[pos.ply];
      const threefold = pos.keys.filter(key => key === currentKey).length >= 3;
      if (threefold || pos.board.isGameOver()) {
        const score = pos.board.isCheckmate() ? Number(!userTurn) : DRAW_WEIGHTS[goal];
        return { stockfish: [], moves: [], policy: new Map(), leafScore: score };
      }
      // Maia conditions on its last eight positions. Keep that history in the
      // cache key, while using position keys to merge equivalent histories.
      const key = `${stage}:${leaf}:${fen.split(" ")[4]}:${pos.keys.slice(-8).join(",")}`;
      let pending = cache.get(key);
      if (!pending) {
        pending = options.evaluate({ fen, fens: pos.fens, stage, leaf, signal });
        cache.set(key, pending);
        const forget = () => { if (cache.get(key) === pending) cache.delete(key); };
        void pending.then(row => { if (!row) forget(); }, forget);
      }
      let row: WeaponEvaluation | null;
      try {
        row = await untilWeaponAbort(pending, signal);
      } catch (error) {
        if (signal.aborted && cache.get(key) === pending) cache.delete(key);
        checkBudget();
        throw error;
      }
      checkBudget();
      if (!row?.stockfish.length) throw MISSING;

      // Keep Stockfish's ordering for prepared replies. Screen soundness in
      // ordinary chess score so the game goal cannot relax the engine margin.
      const moves = row.stockfish.map(move => ({ uci: move.uci, score: expectedScore(move.wdl) }));
      const best = row.stockfish[0].wdl;
      const [w, d, l] = row.leafWdl ?? best;
      const policy = opponentPolicy(fen, userTurn ? { rating: input.userRating, history: new Map() } : input.opponent,
        { size: 1, positionFor: () => row }, userTurn ? null : options.countsBook);
      return { stockfish: row.stockfish, moves, policy: typeof policy === "string" ? new Map() : policy,
        leafScore: expectedScore(userTurn ? [w, d, l] : [l, d, w], goal) };
    }

    async function rollout(pos: Position, stage: WeaponPosition["stage"], remaining: number, humanPly: number,
      rejectNarrow: boolean): Promise<Rollout> {
      const human = remaining <= 0;
      const atHorizon = pos.ply >= horizon || (human && humanPly >= 2);
      const node = await read(pos, stage, atHorizon || stage === "shortlist");
      const { moves, policy, leafScore } = node;
      if (!moves.length || pos.ply >= horizon) return staticRollout(leafScore);
      const best = moves[0];
      const userTurn = pos.board.turn() === side;
      const fen = pos.board.fen();
      if (atHorizon) {
        const next = advance(pos, best.uci).board.history({ verbose: true })[0];
        if (humanPly >= 4 || !(pos.board.isCheck() || next.isCapture() || next.isEnPassant() || next.isPromotion())) {
          return staticRollout(leafScore);
        }
      }
      if (userTurn && !human) {
        const viable = moves.filter(move => best.score - move.score <= margin + EPSILON);
        if (rejectNarrow && moves.length > 1 && viable.length < 2) throw NARROW;
        const child = await rollout(advance(pos, best.uci), stage, remaining - 1, 0, rejectNarrow);
        if (!known(fen, best.uci)) child.learn.add(`${bookKey(fen)}:${best.uci}`);
        return { ...child, line: [best.uci, ...child.line] };
      }

      // At human nodes each mover pursues their own goal. Invert the draw
      // weight for the opponent so local regret and our value share a scale.
      const moverGoal = userTurn ? DRAW_WEIGHTS[goal] : 1 - DRAW_WEIGHTS[goal];
      const model = difficulty(node.stockfish, policy, moverGoal);
      if (typeof model === "string") throw MISSING;
      const values = new Map(node.stockfish.map(move => [move.uci, expectedScore(move.wdl, moverGoal)]));
      const bestValue = Math.max(...values.values());
      const engineValue = expectedScore(node.stockfish[0].wdl, moverGoal);
      const hardMove = moves.find(move => values.get(move.uci) === bestValue) ?? best;
      const hard = !userTurn && model.onlyMoveGap >= ERROR_REGRET_THRESHOLD && model.rightMoveProbability < 0.5;
      const direction = userTurn ? -1 : 1;
      const estimate = leafScore + direction * (model.lambda - (bestValue - engineValue));
      if (stage === "shortlist") {
        return { ...staticRollout(estimate), errorChance: userTurn ? 0 : model.errorChance,
          familiar: !userTurn && familiarFromOtherSide(fen, input.opponent) };
      }

      const ordered = [...moves].sort((a, b) => (policy.get(b.uci) ?? 0) - (policy.get(a.uci) ?? 0) || compare(a.uci, b.uci));
      // Follow likely replies and the engine's best defence near the root.
      // Deeper replies use a one-move beam, with remaining mass backed up statically.
      const primary = hard ? hardMove : ordered[0];
      const replies = new Map([[primary.uci, primary]]);
      if (remaining >= PREP_PLIES - 3) replies.set(best.uci, best).set(ordered[0].uci, ordered[0]);
      let score = estimate;
      let sample = staticRollout(leafScore);
      const learn = new Set<string>();
      let familiar = !userTurn && familiarFromOtherSide(fen, input.opponent);
      for (const move of replies.values()) {
        const child = await rollout(advance(pos, move.uci), stage, remaining - 1, human ? humanPly + 1 : 0, rejectNarrow);
        const probability = policy.get(move.uci) ?? 0;
        const staticScore = leafScore + direction * (engineValue - (values.get(move.uci) ?? engineValue));
        score += probability * (child.score - staticScore);
        if (move === primary) sample = child;
        for (const learned of child.learn) learn.add(learned);
        familiar ||= child.familiar;
      }
      return {
        score: Math.max(0, Math.min(1, score)), line: [primary.uci, ...sample.line], learn, familiar,
        hard: sample.hard + Number(hard), findAll: sample.findAll * (hard ? model.rightMoveProbability : 1),
        errorChance: 1 - (1 - sample.errorChance) * (userTurn ? 1 : 1 - model.errorChance),
      };
    }

    async function branch<T>(work: () => Promise<T>): Promise<T | undefined> {
      try {
        return await work();
      } catch (error) {
        if (error === NARROW) return;
        if (error !== MISSING) throw error;
        skippedBranches += 1;
      }
    }

    try {
      const candidates: Candidate[] = [];
      const seen = new Set<string>();
      points.sort((a, b) => Number(b.inRepertoire) - Number(a.inRepertoire) || a.pos.ply - b.pos.ply);
      report("shortlist", 0, points.length);
      for (const [index, point] of points.entries()) {
        await branch(async () => {
          if (input.avoidOpening && point.entered) return;
          const root = await read(point.pos, "shortlist", false);
          const mainMove = point.mainMove ?? root.moves[0]?.uci;
          if (!mainMove) return;
          const alternatives = root.moves.filter(move => move.uci !== mainMove &&
            root.moves[0].score - move.score <= margin + EPSILON);
          if (!alternatives.length) return;
          const main = await rollout(advance(point.pos, mainMove), "shortlist", 0, 0, false);
          const fresh = alternatives.filter(move => {
            const id = `${bookKey(point.pos.board.fen())}:${move.uci}`;
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
          });
          const trials = await Promise.all(fresh.map(move => branch(async () => {
            const trial = await rollout(advance(point.pos, move.uci), "shortlist", 0, 0, false);
            return { point, mainMove, move: move.uci, score: trial.score - main.score, familiar: trial.familiar };
          })));
          for (const trial of trials) if (trial) candidates.push(trial);
        });
        report("shortlist", index + 1, points.length);
      }

      const adjusted = (gain: number, familiar: boolean) => gain - (familiar ? Math.abs(gain) * (1 - FAMILIARITY_DISCOUNT) : 0);
      const shortlist = candidates.sort((a, b) => adjusted(b.score, b.familiar) - adjusted(a.score, a.familiar)
        || Number(b.point.inRepertoire) - Number(a.point.inRepertoire)
        || a.point.pos.ply - b.point.pos.ply || compare(a.move, b.move)).slice(0, SHORTLIST_SIZE);
      report("deep", 0, shortlist.length);
      for (const [index, { point, move, mainMove }] of shortlist.entries()) {
        await branch(async () => {
          const root = await read(point.pos, "deep", false);
          const alternative = root.moves.find(line => line.uci === move);
          if (!alternative || root.moves[0].score - alternative.score > margin + EPSILON) return;
          const next = advance(point.pos, move);
          const trial = await rollout(next, "deep", PREP_PLIES - 1, 0, true);
          const fen = point.pos.board.fen();
          if (!known(fen, move)) trial.learn.add(`${bookKey(fen)}:${move}`);
          if (trial.learn.size > (input.maxNewMoves ?? Infinity)) return;
          let entered = point.entered || anchors.has(bookKey(next.board.fen()));
          let replay = next;
          for (const reply of trial.line) {
            replay = advance(replay, reply);
            entered ||= anchors.has(bookKey(replay.board.fen()));
          }
          if (input.avoidOpening && entered) return;
          const mainPosition = advance(point.pos, mainMove);
          const main = await rollout(mainPosition, "deep", PREP_PLIES - 1, 0, false);
          const gain = trial.score - main.score;
          const mainEvaluation = root.moves.find(line => line.uci === mainMove);
          // The dossier move may fall outside MultiPV. Reuse the analyzed
          // reply position to estimate its score from the user's perspective.
          const reply = mainEvaluation ? undefined : (await read(mainPosition, "deep", false)).moves[0];
          const mainSoundScore = mainEvaluation?.score ?? (reply ? 1 - reply.score : null);
          results.push({
            opening, ply: point.pos.ply + 1, fen, move, mainMove,
            label: entered ? "dentro da variante" : "evita a abertura dele",
            soundScore: alternative.score, mainSoundScore,
            line: [move, ...trial.line], expectedScore: trial.score, mainExpectedScore: main.score, gain,
            newMoves: trial.learn.size, gainPerNewMove: gain / Math.max(1, trial.learn.size),
            hardOnlyMoves: trial.hard, findAllChance: trial.findAll, opponentErrorChance: trial.errorChance,
            outOfPreparation: outOfPreparation(next.board.fen(), input.opponent),
            familiarFromOtherSide: trial.familiar,
          });
        });
        report("deep", index + 1, shortlist.length);
      }
      // Every shortlisted candidate finished; running over the budget on the
      // last one does not make the opening's results partial.
      report("done", shortlist.length, shortlist.length);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error !== EXPIRED && !deadline?.aborted) throw error;
      timedOutOpenings.push(opening);
      report("timed-out", 0, 0);
    }
  }
  options.signal?.throwIfAborted();
  const rank = (result: WeaponResult) => result.gainPerNewMove -
    (result.familiarFromOtherSide ? Math.abs(result.gainPerNewMove) * (1 - FAMILIARITY_DISCOUNT) : 0);
  results.sort((a, b) => rank(b) - rank(a) || b.gain - a.gain ||
    compare(a.opening, b.opening) || a.ply - b.ply || compare(a.move, b.move) || compare(a.fen, b.fen));
  return { results, timedOutOpenings, skippedBranches };
}
