import { parseGame } from "@mliebelt/pgn-parser";
import { Chess } from "chess.js";
import { parseClockMs } from "@/src/chess/clock";
import { bookKey } from "@/src/chess/opening-book";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import { pgnForImport } from "@/src/chess/pgn-clean";
import { parseTimeControl, timeSpentPerMove } from "@/src/chess/review-time";
import type { PlayerGame } from "@/src/lib/player-types";
import { sanMovesForGame } from "./game-sans";

type PlayerMove = { key: bigint; uci: string; number: number };

type PreparationDepth = {
  theoryMove: number | null;
  consistencyPct: number | null;
  firstLongThinkMove: number | null;
};

function medianMove(numbers: number[]): number | null {
  if (numbers.length === 0) {
    return null;
  }
  numbers.sort((a, b) => a - b);
  return Math.round((numbers[Math.floor((numbers.length - 1) / 2)] + numbers[Math.floor(numbers.length / 2)]) / 2);
}

function playerMoves(game: PlayerGame, side: "w" | "b", maxPly: number): PlayerMove[] {
  const moves: PlayerMove[] = [];
  const fen = game.pgn?.match(/^\s*\[FEN\s+"([^"]+)"\]/m)?.[1];
  try {
    const board = new Chess(fen);
    for (const san of sanMovesForGame(game).slice(0, maxPly)) {
      const number = board.moveNumber();
      const move = board.move(san);
      if (move.color === side) {
        moves.push({ key: bookKey(move.before), uci: move.lan, number });
      }
    }
  } catch {
    // Keep the legal prefix of a truncated or malformed game.
  }
  return moves;
}

function clockSignal(game: PlayerGame, side: "w" | "b"): { firstLongThink: number | null } | null {
  const pgn = game.pgn;
  if ((game.timeClass !== "rapid" && game.timeClass !== "classical") || !pgn || !/\[%clk\s/i.test(pgn)) {
    return null;
  }
  const control = parseTimeControl(pgn.match(/^\s*\[TimeControl\s+"([^"]+)"\]/im)?.[1]);
  if (!control) {
    return null;
  }

  try {
    const { moves } = parseGame(pgnForImport(pgn, { keepClocks: true }));
    const timed = moves.map((move) => ({ side: move.turn, clockMs: parseClockMs(move.commentDiag?.clk) }));
    const spent = timeSpentPerMove(timed, control);
    let number = 1;
    let hasTiming = false;
    for (const [index, move] of moves.entries()) {
      number = move.moveNumber ?? number;
      const ms = spent[index];
      if (move.turn === side && ms !== null) {
        hasTiming = true;
        if (ms * 20 >= control.baseMs) {
          return { firstLongThink: number };
        }
      }
    }
    return hasTiming ? { firstLongThink: null } : null;
  } catch {
    return null;
  }
}

function consistency(lines: readonly PlayerMove[][], depth: number): number {
  let candidates = lines;
  const firstMove = lines.reduce((first, line) => Math.min(first, line[0]?.number ?? Infinity), Infinity);
  for (let number = firstMove; number <= depth && candidates.length > 0; number += 1) {
    const byMove = new Map<string, PlayerMove[][]>();
    for (const line of candidates) {
      const move = line.find((move) => move.number === number);
      if (move) {
        const matching = byMove.get(move.uci);
        if (matching) {
          matching.push(line);
        } else {
          byMove.set(move.uci, [line]);
        }
      }
    }

    // Follow the most common continuation of the player's own sequence.
    // Break ties by UCI so the result is independent of game order.
    let best = "";
    candidates = [];
    for (const [uci, matching] of byMove) {
      if (matching.length > candidates.length || (matching.length === candidates.length && uci < best)) {
        best = uci;
        candidates = matching;
      }
    }
  }
  return Math.round((100 * candidates.length) / lines.length);
}

export function preparationDepth(
  games: readonly PlayerGame[],
  book: CountsBook | null,
  color: PlayerGame["color"],
): PreparationDepth | null {
  if (!book || games.length === 0) {
    return null;
  }

  const side = color === "white" ? "w" : "b";
  const lines = games.map((game) => playerMoves(game, side, Math.min(book.maxPly, 40)));
  const departures: number[] = [];
  for (const line of lines) {
    const departure = line.find(({ key, uci }) => {
      const position = book.positionFor(key);
      const games = position?.moves.find((move) => move.uci === uci)?.games ?? 0;
      return !position || games === 0 || games * 20 < position.total;
    });
    if (departure) {
      departures.push(departure.number);
    }
  }

  // A game ending in book or running past the book's coverage has no observed exit.
  const theoryMove = medianMove(departures);
  const timedGames = games.map((game) => clockSignal(game, side)).filter((signal) => signal !== null);
  const firstLongThinkMove = timedGames.length < 5 ? null : medianMove(timedGames.flatMap(({ firstLongThink }) =>
    firstLongThink === null ? [] : [firstLongThink],
  ));
  if (theoryMove === null && firstLongThinkMove === null) {
    return null;
  }
  return {
    theoryMove,
    consistencyPct: theoryMove === null ? null : consistency(lines, theoryMove),
    firstLongThinkMove,
  };
}
