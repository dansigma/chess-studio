import { formatClockMs } from "@/src/chess/clock";
import { buildCompactPgn, sanLineFromPgn } from "@/src/chess/pgn-clean";
import type { PlayerGame } from "@/src/lib/player-types";
import { playerResult } from "./shared";

export type LichessGameJson = {
  id?: string;
  winner?: string;
  status?: string;
  // SIG-1048: `rated` feeds the opening-tree `ratedOnly` filter (via
  // PlayerGame); `speed` feeds `timeClass` (the Lichess path never set it).
  rated?: boolean;
  speed?: string;
  createdAt?: number;
  moves?: string;
  /** SIG-1218: time left after each ply, in centiseconds (when `clocks=true`). */
  clocks?: number[];
  /** SIG-1218: seconds; absent for correspondence games. */
  clock?: { initial?: number; increment?: number };
  pgn?: string;
  opening?: { eco?: string; name?: string };
  players?: {
    white?: { user?: { name?: string; id?: string }; rating?: number };
    black?: { user?: { name?: string; id?: string }; rating?: number };
  };
};

export function lichessWinner(game: LichessGameJson): PlayerGame["winner"] {
  if (game.winner === "white" || game.winner === "black") {
    return game.winner;
  }
  if (game.status === "draw" || game.status === "stalemate") {
    return "draw";
  }
  return null;
}

function lichessTimeControl(clock: LichessGameJson["clock"]): string {
  if (typeof clock?.initial !== "number" || !Number.isFinite(clock.initial)) {
    return "";
  }
  return `${clock.initial}+${typeof clock.increment === "number" ? clock.increment : 0}`;
}

function lichessClockTexts(clocks: number[] | undefined): (string | undefined)[] | undefined {
  if (!Array.isArray(clocks) || clocks.length === 0) {
    return undefined;
  }
  return clocks.map((cs) => (typeof cs === "number" ? formatClockMs(cs * 10) : undefined));
}

export function mapLichessGame(raw: LichessGameJson, username: string, index: number): PlayerGame {
  const whiteName = raw.players?.white?.user?.name ?? raw.players?.white?.user?.id ?? "White";
  const blackName = raw.players?.black?.user?.name ?? raw.players?.black?.user?.id ?? "Black";
  const target = username.toLowerCase();
  const color: "white" | "black" =
    whiteName.toLowerCase() === target || (raw.players?.white?.user?.id ?? "").toLowerCase() === target
      ? "white"
      : "black";
  const winner = lichessWinner(raw);
  const created = typeof raw.createdAt === "number" ? raw.createdAt : null;
  const moves = raw.moves?.trim() || (raw.pgn ? sanLineFromPgn(raw.pgn) : "");
  const result =
    winner === "white" ? "1-0" : winner === "black" ? "0-1" : winner === "draw" ? "1/2-1/2" : "*";
  const date = created
    ? `${new Date(created).getUTCFullYear()}.${String(new Date(created).getUTCMonth() + 1).padStart(2, "0")}.${String(new Date(created).getUTCDate()).padStart(2, "0")}`
    : undefined;
  return {
    id: raw.id ?? `${whiteName}-${blackName}-${created ?? index}`,
    winner,
    whiteName,
    whiteRating: raw.players?.white?.rating ?? null,
    blackName,
    blackRating: raw.players?.black?.rating ?? null,
    year: created ? new Date(created).getUTCFullYear() : null,
    month: created ? new Date(created).getUTCMonth() + 1 : null,
    event: raw.opening?.name ?? null,
    eco: raw.opening?.eco ?? null,
    opening: raw.opening?.name ?? null,
    moves: moves || undefined,
    pgn: moves
      ? buildCompactPgn(
          {
            Event: raw.opening?.name ?? "Lichess",
            Site: "https://lichess.org",
            Date: date ?? "????.??.??",
            White: whiteName,
            Black: blackName,
            Result: result,
            WhiteElo: raw.players?.white?.rating ? String(raw.players.white.rating) : "",
            BlackElo: raw.players?.black?.rating ? String(raw.players.black.rating) : "",
            ECO: raw.opening?.eco ?? "",
            Opening: raw.opening?.name ?? "",
            TimeControl: lichessTimeControl(raw.clock),
          },
          moves,
          lichessClockTexts(raw.clocks),
        )
      : undefined,
    color,
    playerResult: playerResult(winner, color),
    playedAt: created,
    // SIG-1048: `rated` may be absent on old payloads (null = unknown);
    // `timeClass` comes from the Lichess `speed` field.
    timeClass: raw.speed ?? null,
    rated: raw.rated ?? null,
  };
}
