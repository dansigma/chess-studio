import { Chess } from "chess.js";
import { computePositionFacts, computeThreats, computeThreatsToMove } from "@/src/chess/facts/index";
import { HISTORY_LENGTH } from "@/src/engine/maia/encode";
import { MaiaClient } from "@/src/engine/maia/maia-client";
import { acquire } from "@/src/engine/shared-engine";
import { scoreNumber, type EngineBuild, type EngineLine } from "@/src/engine/stockfish-client";
import type { SiteLocale } from "@/src/i18n/locale";
import type { CourseLevel } from "@/src/courses/types";
import type { AskMasterLevel } from "@/src/lib/ask-master/level";
import { loadLineOpeningCharacter } from "@/src/lib/ask-master/opening-character";
import { buildPositionPack } from "@/src/lib/ask-master/position-pack";
import { assessPracticalTrap, resolveTrapConfig } from "@/src/lib/courses/ai-chapter/traps";
import { LEVEL_MAIA_ELO } from "@/src/lib/courses/ai-chapter/types";
import { DEFAULT_EXPLORER_FILTERS, studioFilterQuery } from "@/src/lib/explorer-filters";
import { isExplorerResponse } from "@/src/lib/explorer-types";
import { loadCatalog } from "@/src/lib/openings-catalog";
import { fetchXdGames, fetchXdMoves } from "@/src/lib/xd-database/explorer";

const SOURCE_TIMEOUT_MS = 4000;
/** Past this, the engine answers with the deepest complete set of lines so far. */
const ENGINE_SETTLE_MS = 3500;
const MIN_PARTIAL_DEPTH = 10;
const DEPTH = 18;
const MULTI_PV = 3;
const MAIA_LINES = 3;
/** Budget for checking Maia's moves, counted from when the engine and Maia answer. */
const TRAP_TIMEOUT_MS = 2500;
/** A single trap move is searched shallower than the main lines to fit its budget. */
const TRAP_DEPTH = 14;
const TRAP_SETTLE_MS = 1200;
const COURSE_LEVEL: Readonly<Record<AskMasterLevel, CourseLevel>> = {
  u1600: "beginner",
  "1600-2000": "intermediate",
  "2000+": "advanced",
};

// Keep the model warm across questions, including when its first load outlasts the pack deadline.
const maiaClient = new MaiaClient();

export type PackPosition = {
  fen: string;
  sanLine: readonly string[];
  lineFens: readonly string[];
  engineBuild: EngineBuild;
  engineThreads: number;
  level: AskMasterLevel;
  locale?: SiteLocale;
};

async function withDeadline<T>(
  parent: AbortSignal,
  load: (signal: AbortSignal) => Promise<T>,
  timeoutMs = SOURCE_TIMEOUT_MS,
) {
  if (parent.aborted) return undefined;

  const controller = new AbortController();
  const abort = () => controller.abort();
  parent.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    const cancelled = new Promise<undefined>((resolve) => {
      controller.signal.addEventListener("abort", () => resolve(undefined), { once: true });
    });
    return await Promise.race([cancelled, load(controller.signal)]);
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener("abort", abort);
  }
}

async function collectEngine(
  { fen, engineBuild, engineThreads }: PackPosition,
  signal: AbortSignal,
  acquireEngine: typeof acquire,
  depth = DEPTH,
  multiPv = MULTI_PV,
  settleMs = ENGINE_SETTLE_MS,
) {
  if (signal.aborted) return undefined;
  const chess = new Chess(fen);
  if (chess.isGameOver()) return undefined;
  const expectedLines = Math.min(multiPv, chess.moves().length);
  const lease = acquireEngine("ask", engineBuild);
  let unsubscribe: (() => void) | undefined;
  let abort: (() => void) | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<EngineLine[] | undefined>((resolve, reject) => {
      // Lines from the last complete MultiPV set, used when depth 18 takes too long.
      let partial: EngineLine[] | undefined;
      settle = setTimeout(() => resolve(partial), settleMs);
      abort = () => resolve(undefined);
      signal.addEventListener("abort", abort, { once: true });
      let started = false;
      unsubscribe = lease.subscribe((info) => {
        if (!started || signal.aborted) return;
        if (info.failed) {
          reject(new Error("Engine unavailable"));
          return;
        }
        if (!info.ready || info.fen !== fen) return;
        const lines = info.lines.filter((line) => line.bound === null && line.pvSan.length &&
          (line.scoreCp != null || line.mate != null));
        if (lines.length === expectedLines && lines.every((line) => line.depth >= MIN_PARTIAL_DEPTH)) {
          partial = lines;
        }
        if (lines.length === expectedLines && (
          lines.every((line) => line.depth >= depth) || (!info.running && lines.every((line) => line.mate != null))
        )) resolve(lines);
      });
      started = true;
      lease.analyze(fen, depth, multiPv, engineThreads);
    });
  } finally {
    clearTimeout(settle);
    if (abort) signal.removeEventListener("abort", abort);
    unsubscribe?.();
    lease.release();
  }
}

async function collectMaia(position: PackPosition, maia: Pick<MaiaClient, "analyze">) {
  const { fen, level, lineFens } = position;
  const chess = new Chess(fen);
  if (chess.isGameOver()) return;
  const legal = new Map(chess.moves({ verbose: true }).map((move) => [move.lan, move]));
  const fens = lineFens.at(-1) === fen ? lineFens : [...lineFens, fen];
  const elo = LEVEL_MAIA_ELO[COURSE_LEVEL[level]].elo;
  const result = await maia.analyze({ fens: fens.slice(-HISTORY_LENGTH), elo, oppoElo: elo, lines: MAIA_LINES, model: "ft" });
  const moves = result.moves.flatMap(({ uci, prob }) => {
    const move = legal.get(uci);
    return move && prob >= 0 && prob <= 1 ? [{ move, prob }] : [];
  }).sort((a, b) => b.prob - a.prob).slice(0, MAIA_LINES);
  if (moves.length) return { elo, moves };
}

function trapEval(line: EngineLine, turn: "w" | "b") {
  return { whitePawns: scoreNumber(line, turn), wdl: line.wdl ?? null };
}

async function collectTraps(
  position: PackPosition,
  signal: AbortSignal,
  acquireEngine: typeof acquire,
  lines: EngineLine[],
  maia: NonNullable<Awaited<ReturnType<typeof collectMaia>>>,
  traps: Map<string, EngineLine>,
) {
  const config = resolveTrapConfig("pratica", COURSE_LEVEL[position.level]);
  const turn = new Chess(position.fen).turn();
  const best = lines[0];
  const bestEval = trapEval(best, turn);
  const replyTurn = turn === "w" ? "b" : "w";

  const full = () => traps.size >= config.maxPerPosition;
  // Rare moves cannot be traps, so they never cost an engine search.
  const needsReply = maia.moves.filter(({ move, prob }) => {
    if (prob < config.minMaiaProb) return false;
    const existing = lines.find((line) => line.pvUci[0] === move.lan);
    if (!existing) return true;
    if (!assessPracticalTrap(prob, config, bestEval, turn, trapEval(existing, turn), turn)) return false;
    if (existing.pvSan.length < 2) return true;
    if (!full()) traps.set(move.san, existing);
    return false;
  });

  // Preserve evidence already in MultiPV even if a single-move search times out.
  // Maia's moves are sorted by probability, so the limit keeps the likeliest traps.
  for (const { move, prob } of needsReply) {
    if (signal.aborted || full()) break;
    const replies = await collectEngine(
      { ...position, fen: move.after }, signal, acquireEngine, Math.min(best.depth, TRAP_DEPTH), 1, TRAP_SETTLE_MS,
    );
    const reply = replies?.[0];
    if (!reply || signal.aborted) continue;
    if (assessPracticalTrap(prob, config, bestEval, turn, trapEval(reply, replyTurn), replyTurn)) {
      traps.set(move.san, {
        ...reply,
        wdl: reply.wdl && [reply.wdl[2], reply.wdl[1], reply.wdl[0]],
        scoreCp: reply.scoreCp === null ? null : -reply.scoreCp,
        mate: reply.mate === null ? null : -reply.mate,
        pvUci: [move.lan, ...reply.pvUci.slice(0, config.maxRefutationPlies)],
        pvSan: [move.san, ...reply.pvSan.slice(0, config.maxRefutationPlies)],
      });
    }
  }
}

async function fetchLichess(fen: string, level: AskMasterLevel, signal: AbortSignal) {
  const filters = studioFilterQuery({ ...DEFAULT_EXPLORER_FILTERS, speeds: ["blitz", "rapid", "classical"] });
  const response = await fetch(`/api/explorer?fen=${encodeURIComponent(fen)}&source=lichess&askMasterLevel=${encodeURIComponent(level)}${filters}`, { signal });
  if (!response.ok) return undefined;
  const data: unknown = await response.json();
  if (isExplorerResponse(data) && data.source === "lichess" && !data.notice) return data;
}

export async function collectPositionPack(
  position: PackPosition,
  signal: AbortSignal,
  acquireEngine = acquire,
  maia: Pick<MaiaClient, "analyze"> = maiaClient,
) {
  const { fen, sanLine, lineFens, level, locale } = position;
  const engineSource = withDeadline(signal, (sourceSignal) => collectEngine(position, sourceSignal, acquireEngine));
  const maiaSource = withDeadline(signal, () => collectMaia(position, maia));
  const traps = new Map<string, EngineLine>();
  const [catalogOpening, engineLines, lichess, xd, xdGames, prediction] = await Promise.all([
    withDeadline(signal, async (sourceSignal) => {
      const catalog = await loadCatalog();
      sourceSignal.throwIfAborted();
      return loadLineOpeningCharacter(lineFens, catalog);
    }),
    engineSource,
    withDeadline(signal, (sourceSignal) => fetchLichess(fen, level, sourceSignal)),
    withDeadline(signal, (sourceSignal) => fetchXdMoves(fen, sourceSignal)),
    withDeadline(signal, (sourceSignal) => fetchXdGames(fen, {}, sourceSignal)),
    maiaSource,
    Promise.all([engineSource, maiaSource]).then(([lines, prediction]) => lines?.length && prediction
      ? withDeadline(signal, (sourceSignal) => collectTraps(position, sourceSignal, acquireEngine, lines, prediction, traps), TRAP_TIMEOUT_MS)
      : undefined),
  ]);
  signal.throwIfAborted();
  const pack = buildPositionPack({
    fen, sanLine, level, locale, startFen: lineFens[0], opening: catalogOpening?.opening ?? xd?.opening ?? lichess?.opening,
    character: catalogOpening?.character,
    facts: computePositionFacts(fen),
    threats: [computeThreatsToMove(fen), computeThreats(fen)],
    engineLines, lichess, xd, xdGames: xdGames?.games,
    maia: prediction && {
      elo: prediction.elo,
      floorNote: resolveTrapConfig("pratica", COURSE_LEVEL[level]).maiaFloorNote,
      moves: prediction.moves.map(({ move, prob }) => ({ san: move.san, prob, trapLine: traps.get(move.san) })),
    },
  });
  return { ...pack, xdRelease: xdGames?.xdRelease };
}
