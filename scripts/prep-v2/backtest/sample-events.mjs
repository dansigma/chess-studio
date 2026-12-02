#!/usr/bin/env node
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { Chess } from "chess.js";
import { bookKey } from "../../../src/chess/opening-book.ts";
import { lineCpStm, nodeSfScoreOurPov } from "../../../src/lib/prep-v2/practical-search.ts";
import { createHttpEvaluator } from "./eval-client.mjs";
import { DEFAULT_XD_DIR, exactDate, openXdReader } from "./xd-reader.mjs";

const { values: args } = parseArgs({
  options: {
    xd: { type: "string", default: DEFAULT_XD_DIR },
    out: { type: "string", default: "scripts/prep-v2/backtest/.cache/events-with-evals.jsonl" },
    "compact-out": { type: "string", default: "scripts/prep-v2/backtest/events.jsonl" },
    "eval-url": { type: "string", default: "http://127.0.0.1:8765" },
    "per-cell": { type: "string", default: "120" },
    "min-year": { type: "string", default: "2024" },
    "max-player-events": { type: "string", default: "4" },
    seed: { type: "string", default: "1628" },
  },
});

const PER_CELL = Number(args["per-cell"]);
const MIN_YEAR = Number(args["min-year"]);
const MAX_PLAYER_EVENTS = Number(args["max-player-events"]);
const SEED = args.seed;
const RATING_BANDS = ["2000-2200", "2200-2400", "2400+"];
const CONCESSION_BUCKETS = ["15-30", "30-60", "60-100", "100-150"];

function ratingBandOf(elo) {
  if (elo < 2000) return null;
  if (elo < 2200) return "2000-2200";
  if (elo < 2400) return "2200-2400";
  return "2400+";
}

function concessionBucketOf(cp) {
  if (cp >= 15 && cp < 30) return "15-30";
  if (cp >= 30 && cp < 60) return "30-60";
  if (cp >= 60 && cp < 100) return "60-100";
  if (cp >= 100 && cp <= 150) return "100-150";
  return null;
}

function hashU32(str) {
  return createHash("sha256").update(str).digest().readUInt32LE(0);
}

const outPath = resolve(args.out);
const compactOutPath = args["compact-out"] ? resolve(args["compact-out"]) : null;
mkdirSync(dirname(outPath), { recursive: true });
if (compactOutPath) mkdirSync(dirname(compactOutPath), { recursive: true });

// Load existing events if resuming
const cellCounts = new Map();
for (const b of RATING_BANDS) {
  for (const c of CONCESSION_BUCKETS) {
    cellCounts.set(`${b}:${c}`, 0);
  }
}
const seenGameIds = new Set();
const playerCounts = new Map();

if (existsSync(outPath)) {
  const lines = readFileSync(outPath, "utf8").trim().split("\n").filter(Boolean);
  for (const line of lines) {
    const ev = JSON.parse(line);
    const cell = `${ev.ratingBand}:${ev.concessionBucket}`;
    cellCounts.set(cell, (cellCounts.get(cell) ?? 0) + 1);
    seenGameIds.add(ev.gameId);
    playerCounts.set(ev.concedingFideId, (playerCounts.get(ev.concedingFideId) ?? 0) + 1);
  }
  console.error(`Resuming from ${lines.length} existing events in ${outPath}`);
}

function allCellsFull() {
  for (const count of cellCounts.values()) {
    if (count < PER_CELL) return false;
  }
  return true;
}

function bandNeedsAny(band) {
  return CONCESSION_BUCKETS.some((c) => (cellCounts.get(`${band}:${c}`) ?? 0) < PER_CELL);
}

if (allCellsFull()) {
  console.error("All cells already full!");
  process.exit(0);
}

const xd = openXdReader(args.xd);
xd.ensurePlayerIndex();
const cut2000 = xd.getRatingCut(2000);

console.error(`Scanning XD v5 metadata up to cut2000=${cut2000} (minYear=${MIN_YEAR})...`);
const candidatesByBand = { "2000-2200": [], "2200-2400": [], "2400+": [] };
for (let id = 0; id < cut2000; id += 1) {
  const m = xd.getMeta(id);
  if (m.whiteElo < 2000 || m.blackElo < 2000) continue;
  if (Math.abs(m.whiteElo - m.blackElo) > 200) continue;
  if (m.year < MIN_YEAR) continue;
  if (m.result > 2) continue;
  const avg = (m.whiteElo + m.blackElo) / 2;
  const band = ratingBandOf(avg);
  if (band) {
    candidatesByBand[band].push({ id, rank: hashU32(`${SEED}:${id}`) });
  }
}

for (const band of RATING_BANDS) {
  candidatesByBand[band].sort((a, b) => a.rank - b.rank);
  console.error(`  ${band}: ${candidatesByBand[band].length} candidate games`);
}

const evalScreen = createHttpEvaluator(args["eval-url"], { defaultSearchDepth: 8, chunkSize: 48 });
const evalSearch = createHttpEvaluator(args["eval-url"], { defaultSearchDepth: null, chunkSize: 48 });

const cursors = { "2000-2200": 0, "2200-2400": 0, "2400+": 0 };
let totalScreened = 0;
let totalConfirmed = 0;
const t0 = Date.now();

function extractCandidatePlies(gameId, band) {
  const g = xd.getGame(gameId);
  const date = exactDate(g.date);
  if (!date || Number(date.slice(0, 4)) < MIN_YEAR) return [];
  if (!g.whiteFideId || !g.blackFideId) return [];
  if (!xd.hasPlayer(g.whiteFideId) || !xd.hasPlayer(g.blackFideId)) return [];
  if (g.result !== "1-0" && g.result !== "1/2-1/2" && g.result !== "0-1") return [];

  const tokens = g.moves.split(" ").filter(Boolean);
  if (tokens.length < 16) return [];

  const board = new Chess();
  const fens = [board.fen()];
  const plies = [];
  const maxPly = Math.min(30, tokens.length);
  for (let ply = 1; ply <= maxPly; ply += 1) {
    const preFen = board.fen();
    const turn = board.turn();
    let move;
    try {
      move = board.move(tokens[ply - 1]);
    } catch {
      return [];
    }
    const postFen = board.fen();
    fens.push(postFen);
    if (ply >= 8) {
      const ourColor = turn === "w" ? "white" : "black";
      const ourRating = turn === "w" ? g.whiteElo : g.blackElo;
      const opponentRating = turn === "w" ? g.blackElo : g.whiteElo;
      const oppBand = ratingBandOf(opponentRating);
      if (oppBand === band) {
        const concedingFideId = turn === "w" ? g.whiteFideId : g.blackFideId;
        const opponentFideId = turn === "w" ? g.blackFideId : g.whiteFideId;
        const outcome =
          g.result === "1/2-1/2"
            ? 0.5
            : (g.result === "1-0") === (turn === "w")
              ? 1.0
              : 0.0;
        plies.push({
          gameId,
          date,
          ply,
          ourColor,
          ourRating,
          opponentRating,
          ratingBand: band,
          concedingFideId,
          opponentFideId,
          concedingName: turn === "w" ? g.white : g.black,
          opponentName: turn === "w" ? g.black : g.white,
          result: g.result,
          outcome,
          preFen,
          postFen,
          playedUci: move.lan,
          playedSan: move.san,
          preHistoryFens: fens.slice(-9, -1),
          postHistoryFens: fens.slice(-8),
        });
      }
    }
  }
  if (plies.length === 0) return [];
  // Pick up to 2 spaced plies per game
  const idx1 = hashU32(`${SEED}:p1:${gameId}`) % plies.length;
  const chosen = [plies[idx1]];
  if (plies.length >= 6) {
    const idx2 = (idx1 + Math.floor(plies.length / 2)) % plies.length;
    if (idx2 !== idx1) chosen.push(plies[idx2]);
  }
  return chosen;
}

while (!allCellsFull()) {
  const batchCandidates = [];
  let progressed = false;

  for (const band of RATING_BANDS) {
    if (!bandNeedsAny(band)) continue;
    const list = candidatesByBand[band];
    let addedForBand = 0;
    while (addedForBand < 48 && cursors[band] < list.length) {
      const { id } = list[cursors[band]];
      cursors[band] += 1;
      progressed = true;
      if (seenGameIds.has(id)) continue;
      const plies = extractCandidatePlies(id, band);
      for (const p of plies) {
        if ((playerCounts.get(p.concedingFideId) ?? 0) >= MAX_PLAYER_EVENTS) continue;
        batchCandidates.push(p);
        addedForBand += 1;
      }
    }
  }

  if (!progressed || batchCandidates.length === 0) break;

  // Stage 1: cheap depth-8 screening
  totalScreened += batchCandidates.length;
  const screenEvals = await evalScreen.evaluateBatch(
    batchCandidates.map((c) => ({
      fen: c.preFen,
      historyFens: c.preHistoryFens,
      elo: c.ourRating,
      oppoElo: c.opponentRating,
      budget: "search",
      depth: 8,
      multipv: 5,
    })),
  );

  const promoted = [];
  for (let i = 0; i < batchCandidates.length; i += 1) {
    const cand = batchCandidates[i];
    const ev = screenEvals[i];
    const lines = ev.stockfish.lines;
    if (lines.length === 0) continue;
    const bestLine = lines[0];
    if (bestLine.move === cand.playedUci) continue;
    const bestCp = lineCpStm(bestLine);
    if (Math.abs(bestCp) > 500) continue;

    // Determine min/max needed concession cp for this band
    const neededMin = (cellCounts.get(`${cand.ratingBand}:15-30`) ?? 0) < PER_CELL
      ? 5
      : (cellCounts.get(`${cand.ratingBand}:30-60`) ?? 0) < PER_CELL
        ? 15
        : (cellCounts.get(`${cand.ratingBand}:60-100`) ?? 0) < PER_CELL
          ? 35
          : 65;

    const playedLine = lines.find((l) => l.move === cand.playedUci);
    if (playedLine) {
      const loss = bestCp - lineCpStm(playedLine);
      if (loss < neededMin || loss > 200) continue;
    } else if (lines.length >= 5 && bestCp - lineCpStm(lines[4]) > 200) {
      continue;
    }
    promoted.push(cand);
  }

  if (promoted.length === 0) continue;

  // Stage 2: exact depth-20 search eval of preFen and postFen
  const preEvals = await evalSearch.evaluateBatch(
    promoted.map((c) => ({
      fen: c.preFen,
      historyFens: c.preHistoryFens,
      elo: c.ourRating,
      oppoElo: c.opponentRating,
      budget: "search",
      multipv: 5,
    })),
  );
  const postEvals = await evalSearch.evaluateBatch(
    promoted.map((c) => ({
      fen: c.postFen,
      historyFens: c.postHistoryFens,
      elo: c.opponentRating,
      oppoElo: c.ourRating,
      budget: "search",
      multipv: 5,
      previousUci: c.playedUci,
    })),
  );

  for (let i = 0; i < promoted.length; i += 1) {
    const cand = promoted[i];
    if (seenGameIds.has(cand.gameId)) continue;
    if ((playerCounts.get(cand.concedingFideId) ?? 0) >= MAX_PLAYER_EVENTS) continue;

    const preEv = preEvals[i];
    const postEv = postEvals[i];
    const preBest = preEv.stockfish.lines[0];
    const postBest = postEv.stockfish.lines[0];
    if (!preBest || !postBest) continue;
    if (preBest.mate !== null || postBest.mate !== null) continue;
    if (preBest.move === cand.playedUci) continue;

    const preBestCp = lineCpStm(preBest);
    if (Math.abs(preBestCp) > 500) continue;
    const postCpOur = -lineCpStm(postBest);
    const concessionCp = preBestCp - postCpOur;
    const bucket = concessionBucketOf(concessionCp);
    if (!bucket) continue;

    const cellKey = `${cand.ratingBand}:${bucket}`;
    if ((cellCounts.get(cellKey) ?? 0) >= PER_CELL) continue;

    const avgBand = Math.round((cand.ourRating + cand.opponentRating) / 2);
    const mainLineSfEs = nodeSfScoreOurPov(preEv, cand.ourColor, avgBand).es;
    const postSfEs = nodeSfScoreOurPov(postEv, cand.ourColor, avgBand).es;

    const record = {
      ...cand,
      preKey: bookKey(cand.preFen).toString(16).padStart(16, "0"),
      postKey: bookKey(cand.postFen).toString(16).padStart(16, "0"),
      bestUci: preBest.move,
      concessionCp,
      concessionBucket: bucket,
      mainLineSfExpectedScore: mainLineSfEs,
      sfExpectedScore: postSfEs,
      preEval: preEv,
      postEval: postEv,
    };

    appendFileSync(outPath, JSON.stringify(record) + "\n");
    if (compactOutPath) {
      const compact = { ...record };
      delete compact.preEval;
      delete compact.postEval;
      delete compact.preHistoryFens;
      delete compact.postHistoryFens;
      appendFileSync(compactOutPath, JSON.stringify(compact) + "\n");
    }
    cellCounts.set(cellKey, (cellCounts.get(cellKey) ?? 0) + 1);
    seenGameIds.add(cand.gameId);
    playerCounts.set(cand.concedingFideId, (playerCounts.get(cand.concedingFideId) ?? 0) + 1);
    totalConfirmed += 1;
  }

  const elapsed = ((Date.now() - t0) / 1000).toFixed(0);
  const summary = [...cellCounts.entries()].map(([k, v]) => `${k}=${v}`).join(" ");
  console.error(`[${elapsed}s] screened=${totalScreened} confirmed=${totalConfirmed} | ${summary}`);
}

console.error(`Done. Wrote ${outPath}`);
