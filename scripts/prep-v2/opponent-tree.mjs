#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  buildOpponentTree,
  formatCommonPositionsText,
  formatOpponentTreeText,
  parsePgnToPlayerGames,
  suggestCommonPositions,
} from "../../src/lib/prep-v2/opponent-tree.ts";

const USAGE = `Usage:
  node --import ./scripts/test-resolve.mjs scripts/prep-v2/opponent-tree.mjs \\
    --games <file.pgn> --color <white|black> --start "<fen|moves>" \\
    [--repertoire <mine.pgn>] [--player "<name>"] [--now YYYY-MM-DD] \\
    [--max-ply 40] [--max-depth 10] [--min-count 1] [--source pgn] [--json]`;

const { values: args } = parseArgs({
  options: {
    games: { type: "string" },
    color: { type: "string" },
    start: { type: "string", default: "" },
    repertoire: { type: "string" },
    player: { type: "string" },
    now: { type: "string" },
    "max-ply": { type: "string" },
    "max-depth": { type: "string" },
    "min-count": { type: "string" },
    source: { type: "string" },
    json: { type: "boolean", default: false },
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

let now = Date.now();
if (args.now) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.now)) {
    throw new Error(`Invalid --now date "${args.now}", expected YYYY-MM-DD`);
  }
  now = Date.parse(`${args.now}T00:00:00Z`);
  if (!Number.isFinite(now) || new Date(now).toISOString().slice(0, 10) !== args.now) {
    throw new Error(`Invalid --now date "${args.now}"`);
  }
}

function positiveInt(name) {
  const raw = args[name];
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} must be a positive integer, got "${raw}"`);
  return value;
}

const SOURCES = new Set(["lichess", "chesscom", "studio", "xadrez-digital", "pgn"]);
if (args.source !== undefined && !SOURCES.has(args.source)) {
  throw new Error(`--source must be one of ${[...SOURCES].join(", ")}, got "${args.source}"`);
}

const maxPly = positiveInt("max-ply");
const maxDepth = positiveInt("max-depth");
const minCount = positiveInt("min-count");

const gamesPgn = readFileSync(args.games, "utf8");
const games = parsePgnToPlayerGames(gamesPgn, {
  color: args.color,
  playerName: args.player,
  source: args.source,
});

const tree = buildOpponentTree(games, {
  color: args.color,
  start: args.start ?? "",
  now,
  maxPly,
});

const commonPositions = args.repertoire
  ? suggestCommonPositions(games, readFileSync(args.repertoire, "utf8"), {
      color: args.color,
      now,
      maxPly,
      includeRoot: false,
    })
  : null;

if (args.json) {
  console.log(JSON.stringify({ tree, commonPositions }, null, 2));
} else {
  console.log(formatOpponentTreeText(tree, { maxDepth, minCount }));
  if (commonPositions) {
    console.log("");
    console.log(formatCommonPositionsText(commonPositions));
  }
}
