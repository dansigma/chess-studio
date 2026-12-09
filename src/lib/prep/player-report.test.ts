import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PlayerGame } from "@/src/lib/player-types.ts";
import { buildPlayerReport } from "./player-report.ts";

const now = Date.UTC(2026, 0, 1);

function game(overrides: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id: "g1",
    winner: null,
    whiteName: "White",
    whiteRating: 1800,
    blackName: "Black",
    blackRating: 1800,
    year: null,
    month: null,
    event: null,
    eco: null,
    opening: null,
    color: "white",
    playerResult: "draw",
    playedAt: null,
    ...overrides,
  };
}

describe("buildPlayerReport", () => {
  it("counts one colour at a time and groups both colours by White's first SAN", () => {
    const games = [
      game({ moves: "e4 e5", playerResult: "win", year: 2020 }),
      game({ pgn: "1. e4 c5 1/2-1/2", playedAt: Date.UTC(2023, 5, 1) }),
      game({ moves: "e4 c5", playerResult: "loss", year: 2023 }),
      game({ moves: "d4 d5", playerResult: "loss", color: "black", year: 2021 }),
    ];
    const white = buildPlayerReport(games, "white", now);
    assert.deepEqual(white.summary, {
      games: 3,
      scorePct: 50,
      performanceRating: 1800,
      drawPct: 100 / 3,
      averageOpponentElo: 1800,
      firstYear: 2020,
      lastYear: 2023,
    });
    assert.deepEqual(white.firstMoves, [{
      san: "e4",
      games: 3,
      wins: 1,
      draws: 1,
      losses: 1,
      performancePct: 0,
      replies: [{ san: "c5", sharePct: 200 / 3 }, { san: "e5", sharePct: 100 / 3 }],
      firstYear: 2020,
      lastYear: 2023,
      trend: [{ year: 2020, games: 1 }, { year: 2023, games: 2 }],
    }]);
    const black = buildPlayerReport(games, "black", now);
    assert.equal(black.summary.games, 1);
    assert.equal(black.summary.scorePct, 0);
    assert.equal(black.firstMoves[0].san, "d4");
    assert.equal(black.firstMoves[0].losses, 1);
    assert.deepEqual(black.firstMoves[0].replies, [{ san: "d5", sharePct: 100 }]);
  });

  it("calculates Black's delta from actual minus expected and gates on three games with both ratings", () => {
    const win = game({
      moves: "e4 c5", color: "black", playerResult: "win", whiteRating: 2200,
    });
    const missing = { ...win, whiteRating: null, playerResult: "loss" } as const;
    const twoRated = buildPlayerReport([win, win, missing], "black", now);
    assert.equal(twoRated.firstMoves[0].performancePct, null);
    assert.deepEqual(twoRated.bestLines, []);
    assert.deepEqual(twoRated.worstLines, []);

    const threeRated = buildPlayerReport([win, win, { ...win, playerResult: "loss" }, missing], "black", now);
    const expected = 100 * (2 / 3 - 1 / 11);
    assert.ok(Math.abs(threeRated.firstMoves[0].performancePct! - expected) < 1e-10);
    assert.ok(Math.abs(threeRated.bestLines[0].performancePct - expected) < 1e-10);
    assert.equal(threeRated.bestLines[0].scorePct, 50);
    assert.equal(threeRated.summary.performanceRating, 2320);
  });

  it("keeps the better-supported prefix and ranks independent lines by delta", () => {
    const sicilian = game({ moves: "e4 c5 Nf3 d6", playerResult: "win", opening: "Sicilian Defense", year: 2020 });
    const french = game({ moves: "e4 e6 d4 d5", playerResult: "loss", opening: "French Defense", year: 2021 });
    const queenPawn = game({ moves: "d4 d5" });
    const report = buildPlayerReport([
      sicilian, sicilian, sicilian,
      { ...sicilian, moves: "e4 c5 Nc3", playerResult: "loss", year: 2024 },
      french, french, french,
      queenPawn, queenPawn, queenPawn,
    ], "white", now);
    // SIG-1755: "best" holds only positive deltas and "worst" only negative
    // ones, so the zero-delta queenPawn line is in neither list.
    assert.deepEqual(report.bestLines.map((row) => row.line), [
      ["e4", "c5"],
    ]);
    assert.deepEqual(report.worstLines.map((row) => row.line), [
      ["e4", "e6", "d4", "d5"],
    ]);
    assert.deepEqual(report.bestLines[0], {
      line: ["e4", "c5"], opening: "Sicilian Defense", games: 4, scorePct: 75,
      performancePct: 25, lastYear: 2024,
    });
  });

  it("caps both lists at five lines and each line at twenty plies", () => {
    const wins = ["a3", "b3", "c3", "d3", "e3", "f3"].flatMap((san) => {
      const fixture = game({ moves: `${san} ${"Nf6 Nf3 Ng8 Ng1 ".repeat(6)}`, playerResult: "win" });
      return [fixture, fixture, fixture];
    });
    const losses = ["g3", "h3", "a4", "b4", "c4", "d4"].flatMap((san) => {
      const fixture = game({ moves: `${san} ${"Nf6 Nf3 Ng8 Ng1 ".repeat(6)}`, playerResult: "loss" });
      return [fixture, fixture, fixture];
    });
    const { bestLines, worstLines } = buildPlayerReport([...wins, ...losses], "white", now);
    assert.equal(bestLines.length, 5);
    assert.equal(worstLines.length, 5);
    assert.ok(bestLines.every(({ line, performancePct }) => line.length === 20 && performancePct > 0));
    assert.ok(worstLines.every(({ line, performancePct }) => line.length === 20 && performancePct < 0));
  });

  it("keeps the best and worst lists disjoint by sign, with zero-delta lines in neither", () => {
    const line = (moves: string, playerResult: PlayerGame["playerResult"]) =>
      [1, 2, 3].map((index) => game({ id: `${moves}-${index}`, moves, playerResult }));
    const report = buildPlayerReport([
      ...line("e4 e5", "win"),
      ...line("d4 d5", "loss"),
      ...line("c4 e6", "draw"),
    ], "white", now);
    assert.deepEqual(report.bestLines.map((row) => row.line), [["e4", "e5"]]);
    assert.deepEqual(report.worstLines.map((row) => row.line), [["d4", "d5"]]);
    assert.ok(report.bestLines.every((row) => row.performancePct > 0));
    assert.ok(report.worstLines.every((row) => row.performancePct < 0));
    const bestKeys = new Set(report.bestLines.map((row) => row.line.join(" ")));
    assert.ok(report.worstLines.every((row) => !bestKeys.has(row.line.join(" "))));
    const listed = [...report.bestLines, ...report.worstLines].map((row) => row.line.join(" "));
    assert.ok(!listed.some((key) => key.startsWith("c4")));
  });

  it("omits future dates from year metadata while retaining the games", () => {
    const report = buildPlayerReport([game({ year: 2026, month: 2, moves: "e4 c5" })], "white", now);
    assert.equal(report.summary.games, 1);
    assert.equal(report.summary.lastYear, null);
    assert.deepEqual(report.firstMoves[0].trend, []);
  });

  it("returns an empty report for empty input", () => {
    assert.deepEqual(buildPlayerReport([], "white", now), {
      summary: {
        games: 0, scorePct: 0, performanceRating: null, drawPct: 0,
        averageOpponentElo: null, firstYear: null, lastYear: null,
      },
      firstMoves: [],
      bestLines: [],
      worstLines: [],
    });
  });
});
