import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";
import { sanMovesForGame } from "./game-sans";

export type XdIdentity = {
  id: string;
  name: string;
};

export type HeadToHeadIdentity = {
  player: Pick<PlayerHit, "source" | "username" | "displayName">;
  xdIdentity?: XdIdentity | null;
};

export type HeadToHeadScore = {
  wins: number;
  draws: number;
  losses: number;
};

export type HeadToHeadGame = {
  game: PlayerGame;
  userColor: "white" | "black";
  userResult: "win" | "draw" | "loss" | null;
};

export type HeadToHeadResult = {
  games: HeadToHeadGame[];
  score: HeadToHeadScore;
};

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function resultFromWinner(
  winner: PlayerGame["winner"],
  userColor: "white" | "black",
): "win" | "draw" | "loss" | null {
  if (winner === "draw") {
    return "draw";
  }
  if (winner === "white" || winner === "black") {
    return winner === userColor ? "win" : "loss";
  }
  return null;
}

function invertResult(result: PlayerGame["playerResult"]): "win" | "draw" | "loss" | null {
  if (result === "win") return "loss";
  if (result === "loss") return "win";
  if (result === "draw") return "draw";
  return null;
}

function dateKey(game: PlayerGame): string {
  if (game.playedAt !== null) {
    return new Date(game.playedAt).toISOString().slice(0, 10);
  }
  return `${game.year ?? ""}-${game.month ?? ""}`;
}

function dedupeKey(game: PlayerGame): string {
  const moves = sanMovesForGame(game).join(" ");
  const base = `${dateKey(game)}|${normalizeName(game.whiteName)}|${normalizeName(game.blackName)}`;
  return moves ? `${base}|m:${moves}` : `${base}|id:${game.id}`;
}

function compareNewestFirst(a: HeadToHeadGame, b: HeadToHeadGame): number {
  if (a.game.playedAt !== b.game.playedAt) {
    if (a.game.playedAt === null) {
      return 1;
    }
    if (b.game.playedAt === null) {
      return -1;
    }
    return b.game.playedAt - a.game.playedAt;
  }
  return a.game.id.localeCompare(b.game.id);
}

/**
 * Computes head-to-head games and score from the user's perspective.
 *
 * - Online players (`lichess` / `chesscom`): filters `myGames` for the same
 *   source and a case-insensitive match on `player.username`.
 * - Base Xadrez Digital (`xadrez-digital`): filters `opponentGames` for the
 *   user's chosen `xdIdentity.name` as the other side.
 * - De-duplicates games appearing in both lists (same date, players, moves)
 *   and returns games sorted newest first.
 */
export function headToHead(
  myGames: readonly PlayerGame[],
  opponentGames: readonly PlayerGame[],
  identity: HeadToHeadIdentity,
): HeadToHeadResult {
  const matches: HeadToHeadGame[] = [];
  const { player, xdIdentity } = identity;

  if (player.source === "lichess" || player.source === "chesscom") {
    const target = normalizeName(player.username);
    if (target) {
      for (const game of myGames) {
        if (game.source !== player.source) {
          continue;
        }
        const opponent = game.color === "white" ? game.blackName : game.whiteName;
        if (normalizeName(opponent) !== target) {
          continue;
        }
        const userColor = game.color;
        const userResult = game.playerResult ?? resultFromWinner(game.winner, userColor);
        matches.push({ game, userColor, userResult });
      }
    }
  } else if (player.source === "xadrez-digital" && xdIdentity) {
    const myXdName = normalizeName(xdIdentity.name);
    if (myXdName) {
      for (const game of opponentGames) {
        const otherSide = game.color === "white" ? game.blackName : game.whiteName;
        if (normalizeName(otherSide) !== myXdName) {
          continue;
        }
        const userColor: "white" | "black" = game.color === "white" ? "black" : "white";
        const userResult = resultFromWinner(game.winner, userColor) ?? invertResult(game.playerResult);
        matches.push({
          game: { ...game, color: userColor, playerResult: userResult },
          userColor,
          userResult,
        });
      }
    }
  }

  const seen = new Set<string>();
  const deduped: HeadToHeadGame[] = [];
  for (const item of matches) {
    const key = dedupeKey(item.game);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(item);
  }

  deduped.sort(compareNewestFirst);

  const score: HeadToHeadScore = { wins: 0, draws: 0, losses: 0 };
  for (const item of deduped) {
    if (item.userResult === "win") score.wins += 1;
    else if (item.userResult === "draw") score.draws += 1;
    else if (item.userResult === "loss") score.losses += 1;
  }

  return { games: deduped, score };
}
