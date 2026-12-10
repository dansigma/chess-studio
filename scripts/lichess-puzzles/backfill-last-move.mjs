// scripts/lichess-puzzles/backfill-last-move.mjs
// SIG-1759: derive `initial_fen`/`last_move` for puzzles already loaded in
// `public.puzzles`, without rebuilding or resampling the subset (production
// keeps the same 60,000 puzzle ids — `puzzle_seen` history and ratings
// reference them).
//
//   node scripts/lichess-puzzles/backfill-last-move.mjs <lichess.csv> <id-fen.csv> <output.csv>
//
// <lichess.csv> is the Lichess puzzle dump (lichess_db_puzzle.csv.zst
// decompressed; ~5M rows / ~1 GB, streamed line by line). <id-fen.csv> is
// an `id,fen` export of the stored rows, e.g. from psql:
//
//   \copy (select id, fen from public.puzzles) to 'prod-puzzles.csv' csv header
//
// For each stored id found in the Lichess CSV, the first UCI move is applied
// to the Lichess FEN (the position before the opponent's move) and accepted
// only when the result equals the stored FEN under the same identity
// `compilePuzzle` uses — board, side to move, castling, en passant; move
// clocks are ignored. Accepted rows are written as `id,initial_fen,last_move`
// for loading with e.g.:
//
//   create temp table staging (id text, initial_fen text, last_move text);
//   \copy staging from 'backfill.csv' csv header
//   update public.puzzles p set initial_fen = s.initial_fen,
//     last_move = s.last_move from staging s where s.id = p.id;
//
// Counts are printed at the end: matched (written), mismatched (found in
// Lichess but the first move does not land on the stored FEN — left null),
// missing (stored ids absent from the Lichess CSV — left null).

import { createReadStream, createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { Chess } from "chess.js";
import { splitCsvLine } from "./build-subset.mjs";

export const OUTPUT_HEADER = "id,initial_fen,last_move";

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

function usage() {
  return "usage: node scripts/lichess-puzzles/backfill-last-move.mjs <lichess.csv> <id-fen.csv> <output.csv>";
}

export function parseArgs(argv) {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    throw new Error(usage());
  }
  if (argv.length !== 3) {
    throw new Error(usage());
  }
  return { lichess: argv[0], idFen: argv[1], output: argv[2] };
}

// Same identity as `compilePuzzle`/`positionIdentity` in src/puzzles/engine.ts:
// board/turn/castling/en-passant, move clocks deliberately excluded.
function positionIdentity(fen) {
  return fen.split(" ").slice(0, 4).join(" ");
}

// Mirrors csvField in build-subset.mjs.
function csvField(value) {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function toOutputRow(id, initialFen, lastMove) {
  return [id, initialFen, lastMove].map(csvField).join(",");
}

/**
 * Check one Lichess row against the stored solver FEN for the same id.
 * Returns `{ kind: "matched", initialFen, lastMove }` when applying the
 * first UCI move to the Lichess FEN lands on the stored position, otherwise
 * `{ kind: "mismatched", reason }`. Throws nothing.
 */
export function matchIntro(record, storedFen) {
  if (!storedFen) {
    return { kind: "mismatched", reason: "empty stored FEN in the id,fen export" };
  }
  const lastMove = (record.Moves ?? "").split(" ").filter(Boolean)[0] ?? "";
  if (!UCI_RE.test(lastMove)) {
    return { kind: "mismatched", reason: `bad first move ${lastMove}` };
  }
  let chess;
  try {
    chess = new Chess(record.FEN);
  } catch {
    return { kind: "mismatched", reason: "bad Lichess FEN" };
  }
  try {
    // chess.js v1 throws on illegal moves.
    chess.move({
      from: lastMove.slice(0, 2),
      to: lastMove.slice(2, 4),
      promotion: lastMove.slice(4) || undefined,
    });
  } catch {
    return { kind: "mismatched", reason: `illegal first move ${lastMove}` };
  }
  if (positionIdentity(chess.fen()) !== positionIdentity(storedFen)) {
    return { kind: "mismatched", reason: `first move ${lastMove} does not land on the stored FEN` };
  }
  return { kind: "matched", initialFen: record.FEN, lastMove };
}

async function readCsvRecords(path, onRecord, onHeader) {
  const reader = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  let header = null;
  for await (const line of reader) {
    if (line === "") {
      continue;
    }
    const fields = splitCsvLine(line);
    if (header === null) {
      header = fields;
      onHeader?.(header);
      continue;
    }
    await onRecord(Object.fromEntries(header.map((name, i) => [name, fields[i] ?? ""])));
  }
  return header;
}

function requireColumns(header, names, label) {
  for (const name of names) {
    if (!header.includes(name)) {
      throw new Error(`${label} is missing column ${name}`);
    }
  }
}

/** Load the stored `id,fen` pairs into a Map (last row wins on duplicate ids). */
export async function readIdFen(path) {
  const stored = new Map();
  const header = await readCsvRecords(
    path,
    (record) => {
      if (record.id) {
        stored.set(record.id, record.fen ?? "");
      }
    },
    (head) => requireColumns(head, ["id", "fen"], "id,fen CSV"),
  );
  if (header === null) {
    throw new Error("empty id,fen CSV");
  }
  return stored;
}

export async function backfillLastMove(lichessPath, idFenPath, outputPath) {
  const stored = await readIdFen(idFenPath);
  const remaining = new Set(stored.keys());
  let matched = 0;
  let mismatched = 0;

  const writer = createWriteStream(outputPath, "utf8");
  // Surface write errors (disk full, bad path) as soon as they happen, not
  // after the whole dump has been read.
  let writeError = null;
  writer.on("error", (err) => {
    writeError = err;
  });
  const write = async (text) => {
    if (writeError) {
      throw writeError;
    }
    if (!writer.write(text)) {
      await new Promise((resolve, reject) => {
        writer.once("drain", resolve);
        writer.once("error", reject);
      });
    }
  };
  await write(`${OUTPUT_HEADER}\n`);
  let header;
  try {
    header = await readCsvRecords(
      lichessPath,
      async (record) => {
        const id = record.PuzzleId;
        if (!id || !remaining.has(id)) {
          return;
        }
        remaining.delete(id);
        const outcome = matchIntro(record, stored.get(id) ?? "");
        if (outcome.kind === "matched") {
          matched += 1;
          await write(`${toOutputRow(id, outcome.initialFen, outcome.lastMove)}\n`);
        } else {
          mismatched += 1;
        }
      },
      (head) => requireColumns(head, ["PuzzleId", "FEN", "Moves"], "Lichess CSV"),
    );
  } catch (err) {
    writer.destroy();
    throw err;
  }
  await new Promise((resolve, reject) => {
    if (writeError) {
      reject(writeError);
      return;
    }
    writer.once("finish", resolve);
    writer.once("error", reject);
    writer.end();
  });
  if (header === null) {
    throw new Error("empty Lichess CSV");
  }
  return { matched, mismatched, missing: remaining.size, total: stored.size };
}

function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    console.error(String(err.message || err));
    process.exit(2);
  }
  backfillLastMove(args.lichess, args.idFen, args.output).then(
    ({ matched, mismatched, missing, total }) => {
      console.log(
        `matched ${matched}, mismatched ${mismatched}, missing ${missing} (of ${total} stored ids); wrote ${matched} rows to ${args.output}`,
      );
    },
    (err) => {
      console.error(`backfill-last-move: ${err.message}`);
      process.exit(1);
    },
  );
}

const invokedAsScript =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedAsScript) {
  main(process.argv.slice(2));
}
