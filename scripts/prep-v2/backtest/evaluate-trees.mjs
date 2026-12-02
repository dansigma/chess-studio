#!/usr/bin/env node
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  difficulty,
  expectedScore,
} from "../../../src/lib/prep/opponent-model.ts";
import { buildOpponentTree } from "../../../src/lib/prep-v2/opponent-tree.ts";
import {
  CachedEvaluator,
  computeOpponentPolicy,
  computeTreeSummaryMetrics,
  developMiniRepertoire,
} from "../../../src/lib/prep-v2/practical-search.ts";
import { createHttpEvaluator } from "./eval-client.mjs";
import { DEFAULT_XD_DIR, openXdReader } from "./xd-reader.mjs";

const { values: args } = parseArgs({
  options: {
    xd: { type: "string", default: DEFAULT_XD_DIR },
    events: { type: "string", default: "scripts/prep-v2/backtest/events.jsonl" },
    out: { type: "string", default: "scripts/prep-v2/backtest/results.jsonl" },
    "eval-url": { type: "string", default: "http://127.0.0.1:8765" },
    "tree-depth": { type: "string", default: "16" },
    "max-our-moves": { type: "string", default: "4" },
    "policy-coverage": { type: "string", default: "0.85" },
    "min-reach-prob": { type: "string", default: "0.03" },
    "max-replies": { type: "string", default: "3" },
    "max-eval-calls": { type: "string", default: "80" },
    concurrency: { type: "string", default: "12" },
  },
});

const TREE_DEPTH = Number(args["tree-depth"]);
const MAX_OUR_MOVES = Number(args["max-our-moves"]);
const POLICY_COVERAGE = Number(args["policy-coverage"]);
const MIN_REACH_PROB = Number(args["min-reach-prob"]);
const MAX_REPLIES = Number(args["max-replies"]);
const MAX_EVAL_CALLS = Number(args["max-eval-calls"]);
const CONCURRENCY = Number(args.concurrency);

const eventsPath = resolve(args.events);
const outPath = resolve(args.out);
mkdirSync(dirname(outPath), { recursive: true });

const events = readFileSync(eventsPath, "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .map(JSON.parse);

const doneKeys = new Set();
if (existsSync(outPath)) {
  const existing = readFileSync(outPath, "utf8").trim().split("\n").filter(Boolean);
  for (const line of existing) {
    const r = JSON.parse(line);
    doneKeys.add(`${r.gameId}:${r.ply}`);
  }
  console.error(`Resuming: ${doneKeys.size}/${events.length} events already evaluated`);
}

const xd = openXdReader(args.xd);
xd.ensurePlayerIndex();
const baseHttpEval = createHttpEvaluator(args["eval-url"], {
  defaultSearchDepth: TREE_DEPTH,
  chunkSize: 48,
});

// Micro-batching queue so concurrent trees saturate all 24 Stockfish workers
let totalHttpCalls = 0;
let pendingQueue = [];
let flushTimer = null;
let inflightFlush = Promise.resolve();

function enqueueEvalRequests(reqs) {
  return new Promise((resolveReq, rejectReq) => {
    pendingQueue.push({ reqs, resolveReq, rejectReq });
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        const batch = pendingQueue;
        pendingQueue = [];
        inflightFlush = inflightFlush.then(async () => {
          const allReqs = [];
          for (const item of batch) allReqs.push(...item.reqs);
          if (allReqs.length === 0) return;
          try {
            totalHttpCalls += allReqs.length;
            const results = await baseHttpEval.evaluateBatch(allReqs);
            let offset = 0;
            for (const item of batch) {
              const slice = results.slice(offset, offset + item.reqs.length);
              offset += item.reqs.length;
              item.resolveReq(slice);
            }
          } catch (err) {
            for (const item of batch) item.rejectReq(err);
          }
        });
      }, 25);
    }
  });
}

function computeWeaponSearchBaseline(ev, opponentTree) {
  const lines = ev.postEval.stockfish.lines;
  if (!lines || lines.length === 0) return null;
  const wdlMoves = lines
    .filter((l) => Array.isArray(l.wdl) && l.wdl.length === 3)
    .map((l) => ({ uci: l.move, wdl: l.wdl }));
  if (wdlMoves.length === 0) return null;
  const bestWdlScoreOurPov = 1 - expectedScore(wdlMoves[0].wdl, "balanced");
  const policy = computeOpponentPolicy(
    ev.postFen,
    ev.postEval,
    opponentTree.nodes[ev.postKey],
  );
  const diff = difficulty(wdlMoves, policy, "balanced");
  if (typeof diff === "string") return bestWdlScoreOurPov;
  return Math.max(0, Math.min(1, bestWdlScoreOurPov + diff.errorChance));
}

const pendingEvents = events.filter((ev) => !doneKeys.has(`${ev.gameId}:${ev.ply}`));
const t0 = Date.now();
let completedCount = doneKeys.size;
let nextIndex = 0;

async function processOne(ev) {
  const oppColor = ev.ourColor === "white" ? "black" : "white";
  const priorGames = xd.getOpponentPriorGames(ev.opponentFideId, oppColor, ev.date, 200);
  const nowMs = Date.parse(`${ev.date}T00:00:00Z`);
  const opponentTree = buildOpponentTree(priorGames, {
    color: oppColor,
    start: ev.preFen,
    now: nowMs,
    maxPly: 40,
  });

  const localSeeds = new Map([
    [ev.preFen, ev.preEval],
    [ev.postFen, ev.postEval],
  ]);

  const seededEvaluator = {
    async evaluateBatch(requests) {
      const missingIdx = [];
      const missingReqs = [];
      const results = new Array(requests.length);
      for (let i = 0; i < requests.length; i += 1) {
        const hit = localSeeds.get(requests[i].fen);
        if (hit) {
          results[i] = hit;
        } else {
          missingIdx.push(i);
          missingReqs.push(requests[i]);
        }
      }
      if (missingReqs.length > 0) {
        const fetched = await enqueueEvalRequests(missingReqs);
        for (let k = 0; k < missingIdx.length; k += 1) {
          results[missingIdx[k]] = fetched[k];
        }
      }
      return results;
    },
  };

  const cachedEval = new CachedEvaluator(
    seededEvaluator,
    ev.ourColor,
    ev.ourRating,
    ev.opponentRating,
    MAX_EVAL_CALLS,
  );

  const avgBand = Math.round((ev.ourRating + ev.opponentRating) / 2);
  const cfg = {
    ourColor: ev.ourColor,
    band: avgBand,
    opponentTree,
    countsBook: null,
    concessionLimitCp: 1000,
    maxOurMoves: MAX_OUR_MOVES,
    minHisMovesBeforeSettle: 3,
    policyCoverage: POLICY_COVERAGE,
    minReachProb: MIN_REACH_PROB,
    maxRepliesPerNode: MAX_REPLIES,
    skipDeepLeaf: true,
  };

  const { tree, naturalMoveLossEs, naturalMoveLossCp } = await developMiniRepertoire(
    ev.preFen,
    ev.preHistoryFens,
    ev.playedUci,
    ev.playedSan,
    undefined,
    cachedEval,
    cfg,
  );

  const summary = computeTreeSummaryMetrics(tree, cachedEval, opponentTree);
  const weaponSearchScore = computeWeaponSearchBaseline(ev, opponentTree);

  const row = {
    gameId: ev.gameId,
    date: ev.date,
    ply: ev.ply,
    ourColor: ev.ourColor,
    ourRating: ev.ourRating,
    opponentRating: ev.opponentRating,
    ratingBand: ev.ratingBand,
    concedingFideId: ev.concedingFideId,
    opponentFideId: ev.opponentFideId,
    opponentPriorGames: priorGames.length,
    opponentNodeGames: opponentTree.nodes[ev.postKey]?.games ?? 0,
    concessionCp: ev.concessionCp,
    concessionBucket: ev.concessionBucket,
    outcome: ev.outcome,
    sfExpectedScore: ev.sfExpectedScore,
    mainLineSfExpectedScore: ev.mainLineSfExpectedScore,
    practicalValue: tree.practicalValue,
    practicalGainVsMainLine: tree.practicalValue - ev.mainLineSfExpectedScore,
    practicalLiftOverSf: tree.practicalValue - ev.sfExpectedScore,
    findPathChance: summary.findPathChance,
    expectedOpponentError: summary.expectedOpponentError,
    opponentOnlyMoves: summary.opponentOnlyMoves,
    worstCaseEs: summary.worstCaseEs,
    worstCaseCp: summary.worstCaseCp,
    branchesToMemorize: summary.branchesToMemorize,
    naturalMoveLossEs,
    naturalMoveLossCp,
    weaponSearchScore,
    evalCallsUsed: cachedEval.stats.totalPositionsEvaluated,
  };

  appendFileSync(outPath, JSON.stringify(row) + "\n");
  completedCount += 1;
  if (completedCount % 20 === 0 || completedCount === events.length) {
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    console.error(
      `[${elapsed}s] ${completedCount}/${events.length} evaluated (httpEvalCalls=${totalHttpCalls})`,
    );
  }
}

async function worker() {
  while (nextIndex < pendingEvents.length) {
    const idx = nextIndex;
    nextIndex += 1;
    await processOne(pendingEvents[idx]);
  }
}

await Promise.all(Array.from({ length: Math.min(CONCURRENCY, pendingEvents.length) }, () => worker()));
console.error(`Done. Wrote ${outPath}`);
