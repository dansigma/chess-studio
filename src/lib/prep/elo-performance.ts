import type { PlayerGame } from "@/src/lib/player-types";

export function gamePoints(result: PlayerGame["playerResult"]): number {
  return result === "win" ? 1 : result === "draw" ? 0.5 : 0;
}

export function ratedGameDelta(
  points: number,
  playerRating: number | null,
  opponentRating: number | null,
): number | null {
  if (playerRating === null || opponentRating === null ||
    !Number.isFinite(playerRating) || !Number.isFinite(opponentRating)) {
    return null;
  }
  return points - 1 / (1 + 10 ** ((opponentRating - playerRating) / 400));
}

export function performancePct(sum: number, ratedGames: number, minRatedGames: number): number | null {
  return ratedGames < minRatedGames ? null : (100 * sum) / ratedGames;
}
