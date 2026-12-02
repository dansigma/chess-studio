#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import { decodeCountsBook } from "../../src/chess/opening-book-counts-format.ts";
import { parsePgnToPlayerGames } from "../../src/lib/prep-v2/opponent-tree.ts";
import {
  formatPracticalPrepText,
  searchPracticalDeviations,
} from "../../src/lib/prep-v2/practical-search.ts";

const DEFAULT_COUNTS_BOOK = resolve(
  homedir(),
  "data/opening-prep/inputs/opening-book-counts-lumbra-v5.bin.gz",
);

const USAGE = `Usage:
  node --import ./scripts/test-resolve.mjs scripts/prep-v2/prepare.mjs \\
    --games <file.pgn> --color <white|black> --start "<fen|moves>" \\
    [--our-rating 2300] [--opponent-rating 2550] [--player "<name>"] \\
    [--profile pratica|solida|armadilha] [--concession-limit <cp>] \\
    [--counts-book <file.bin.gz>] [--no-counts-book] [--min-his-games 3] [--min-book-games 20] \\
    [--eval-url http://127.0.0.1:8765] [--max-deviations 3] [--max-our-moves 10] \\
    [--max-shortlist 6] [--max-eval-calls 500] [--now YYYY-MM-DD] \\
    [--json] [--out-json <file.json>] [--out-txt <file.txt>]`;

const { values: args } = parseArgs({
  options: {
    games: { type: "string" },
    color: { type: "string" },
    "our-rating": { type: "string", default: "2300" },
    "opponent-rating": { type: "string", default: "2400" },
    player: { type: "string" },
    start: { type: "string", default: "" },
    profile: { type: "string", default: "pratica" },
    "concession-limit": { type: "string" },
    "counts-book": { type: "string" },
    "no-counts-book": { type: "boolean", default: false },
    "min-his-games": { type: "string" },
    "min-book-games": { type: "string" },
    "eval-url": { type: "string", default: "http://127.0.0.1:8765" },
    "max-deviations": { type: "string" },
    "max-our-moves": { type: "string" },
    "max-shortlist": { type: "string" },
    "max-eval-calls": { type: "string" },
    "min-gain": { type: "string" },
    now: { type: "string" },
    json: { type: "boolean", default: false },
    "out-json": { type: "string" },
    "out-txt": { type: "string" },
    help: { type: "boolean", default: false },
  },
});

if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

if (!args.games || (args.color !== "white" && args.color !== "black")) {
  console.error(USAGE);
  process.exit(1);
}

const PROFILES = new Set(["solida", "pratica", "armadilha"]);
if (!PROFILES.has(args.profile)) {
  throw new Error(`--profile must be solida, pratica, or armadilha; got "${args.profile}"`);
}

function intOpt(name, fallback) {
  const raw = args[name];
  if (raw === undefined) return fallback;
  const val = Number(raw);
  if (!Number.isInteger(val) || val < 0) {
    throw new Error(`--${name} must be a non-negative integer, got "${raw}"`);
  }
  return val;
}

const ourRating = intOpt("our-rating", 2300);
const opponentRating = intOpt("opponent-rating", 2400);
const concessionLimitCp = args["concession-limit"] !== undefined
  ? intOpt("concession-limit", 60)
  : undefined;
const maxDeviations = intOpt("max-deviations", 3);
const maxOurMoves = intOpt("max-our-moves", 10);
const maxShortlist = intOpt("max-shortlist", 6);
const maxEvalCalls = intOpt("max-eval-calls", 1500);
const minHisGames = intOpt("min-his-games", 3);
const minBookGames = intOpt("min-book-games", 20);
if (minHisGames < 1 || minBookGames < 1) {
  throw new Error("--min-his-games and --min-book-games must be at least 1");
}
let minPracticalGain;
if (args["min-gain"] !== undefined) {
  minPracticalGain = Number(args["min-gain"]);
  if (!Number.isFinite(minPracticalGain)) {
    throw new Error(`--min-gain must be a number, got "${args["min-gain"]}"`);
  }
}

let now = Date.now();
if (args.now) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.now)) {
    throw new Error(`Invalid --now date "${args.now}", expected YYYY-MM-DD`);
  }
  now = Date.parse(`${args.now}T00:00:00Z`);
}

const opponentColor = args.color === "white" ? "black" : "white";
const gamesPgn = readFileSync(args.games, "utf8");
const games = parsePgnToPlayerGames(gamesPgn, {
  color: opponentColor,
  playerName: args.player,
  source: "pgn",
});
console.error(`Loaded ${games.length} games (opponent=${opponentColor}, ourColor=${args.color})`);
if (games.length === 0) {
  throw new Error(
    `No ${opponentColor} games found in ${args.games}${args.player ? ` for --player "${args.player}"` : ""}`,
  );
}

let countsBook = null;
const bookPath = args["no-counts-book"] ? null : (args["counts-book"] ?? DEFAULT_COUNTS_BOOK);
if (bookPath && existsSync(bookPath)) {
  const gz = readFileSync(bookPath);
  const raw = bookPath.endsWith(".gz") ? gunzipSync(gz) : gz;
  countsBook = decodeCountsBook(new Uint8Array(raw));
  console.error(`Loaded counts book (${countsBook.keyCount} positions) from ${bookPath}`);
}

const evalUrl = args["eval-url"].replace(/\/+$/, "");

function mapServiceResponse(r) {
  return {
    fen: r.fen,
    positionKey: r.position_key,
    budget: r.budget,
    stockfish: {
      depth: r.stockfish.depth,
      nodes: r.stockfish.nodes,
      bestMove: r.stockfish.best_move ?? null,
      lines: (r.stockfish.lines ?? []).map((l) => ({
        move: l.move,
        pv: l.pv ?? [],
        cp: l.cp ?? null,
        mate: l.mate ?? null,
        wdl: l.wdl ?? null,
        depth: l.depth,
        nodes: l.nodes,
      })),
    },
    maia: {
      elo: r.maia.elo,
      oppoElo: r.maia.oppo_elo,
      moves: (r.maia.moves ?? []).map((m) => ({
        uci: m.uci,
        prob: m.prob,
        rawProb: m.raw_prob,
      })),
      rawChances: r.maia.raw_chances ?? null,
      expectedScoreWhite: r.maia.expected_score_white ?? null,
      expectedScoreStm: r.maia.expected_score_stm ?? null,
    },
  };
}

const httpEvaluator = {
  async evaluateBatch(requests) {
    const results = [];
    const chunkSize = requests[0]?.budget === "deep_leaf" ? 6 : 48;
    for (let i = 0; i < requests.length; i += chunkSize) {
      const chunk = requests.slice(i, i + chunkSize);
      const t0 = Date.now();
      const body = JSON.stringify({
        positions: chunk.map((req) => ({
          fen: req.fen,
          history_fens: req.historyFens ?? null,
          elo: req.elo,
          oppo_elo: req.oppoElo ?? null,
          budget: req.budget,
          depth: req.depth ?? null,
          multipv: req.multipv ?? 5,
          previous_uci: req.previousUci ?? null,
          use_cache: true,
        })),
      });

      let data = null;
      let lastErr = null;
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        try {
          const resp = await fetch(`${evalUrl}/eval/batch`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body,
          });
          if (!resp.ok) {
            const text = await resp.text();
            throw new Error(`Eval service error (${resp.status}): ${text}`);
          }
          data = await resp.json();
          break;
        } catch (err) {
          lastErr = err;
          if (attempt < 5) {
            const delayMs = attempt === 1 ? 2000 : 5000;
            console.error(
              `  [eval/batch] attempt ${attempt} failed (${err?.message ?? err}); retrying in ${delayMs}ms...`,
            );
            await new Promise((r) => setTimeout(r, delayMs));
          }
        }
      }
      if (!data) throw lastErr;

      const mapped = data.results.map(mapServiceResponse);
      results.push(...mapped);
      console.error(
        `  [eval/batch] budget=${chunk[0]?.budget} count=${chunk.length} (${((Date.now() - t0) / 1000).toFixed(1)}s)`,
      );
    }
    return results;
  },
};

const result = await searchPracticalDeviations(
  {
    games,
    ourColor: args.color,
    ourRating,
    opponentRating,
    start: args.start ?? "",
    profile: args.profile,
    concessionLimitCp,
    countsBook,
    now,
    maxDeviations,
    maxOurMoves,
    maxShortlist,
    maxEvalCalls,
    minPracticalGain,
    minHisGames,
    minBookGames,
  },
  httpEvaluator,
);

const text = formatPracticalPrepText(result);
if (args["out-json"]) {
  mkdirSync(dirname(args["out-json"]), { recursive: true });
  writeFileSync(args["out-json"], JSON.stringify(result, null, 2));
}
if (args["out-txt"]) {
  mkdirSync(dirname(args["out-txt"]), { recursive: true });
  writeFileSync(args["out-txt"], text + "\n");
}

if (args.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(text);
}
