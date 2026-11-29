// SIG-1341: pure main-openings aggregate for the Library player dossier.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PlayerGame } from "@/src/lib/player-types.ts";
import { dossierOpenings } from "./dossier-openings.ts";

function game(overrides: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id: "g1",
    winner: null,
    whiteName: "Player",
    whiteRating: null,
    blackName: "Other",
    blackRating: null,
    year: null,
    month: null,
    event: null,
    eco: null,
    opening: null,
    color: "white",
    playerResult: null,
    playedAt: null,
    ...overrides,
  };
}

function byKey(rows: ReturnType<typeof dossierOpenings>) {
  return new Map(rows.map((row) => [row.key, row]));
}

describe("dossierOpenings", () => {
  it("groups by name, then ECO, then the first two moves", () => {
    const white: PlayerGame[] = [
      game({ id: "i1", opening: "Italian Game", eco: "C50", year: 2020, playerResult: "win", moves: "e4 e5 Nf3" }),
      game({
        id: "i2",
        opening: "italian game",
        eco: "c50",
        playedAt: Date.UTC(2023, 5, 1),
        playerResult: "draw",
        moves: "e4 e5 Bc4",
      }),
      game({ id: "i3", opening: "Italian Game", year: 2022, playerResult: null, moves: "e4 e5 Nf3 Nc6" }),
      game({ id: "e1", eco: " c65 ", playedAt: Date.UTC(2024, 0, 1), playerResult: "win", moves: "d4 d5 c4" }),
      game({ id: "e2", opening: "   ", eco: "C65", playedAt: Date.UTC(2024, 6, 1), playerResult: "loss", moves: "d4 d5 e3" }),
      game({ id: "m1", year: 2019, playerResult: "loss", moves: "c4 e5 Nf3" }),
      game({ id: "m2", moves: "c4 e5 Nc6", year: 2018, playerResult: "draw" }),
      // No name, no ECO, no moves: skipped, but still counts in the share denominator.
      game({ id: "none" }),
      game({ id: "black1", color: "black", opening: "French Defense", playerResult: "win" }),
    ];

    const rows = dossierOpenings(white, "white");
    assert.deepEqual(
      rows.map((row) => row.key),
      ["italian game", "C65", "c4 e5"],
    );

    const italian = byKey(rows).get("italian game");
    assert.ok(italian);
    assert.equal(italian.opening, "Italian Game");
    assert.equal(italian.eco, "C50");
    assert.equal(italian.games, 3);
    // 3 of 8 white games (the black game and the empty-key game do not inflate it).
    assert.equal(italian.sharePct, 38);
    assert.equal(italian.wins, 1);
    assert.equal(italian.draws, 1);
    assert.equal(italian.losses, 0);
    // (1 + 0.5) / 3 = 50; the null result counts as a game with 0 points.
    assert.equal(italian.scorePct, 50);
    // Latest `year` wins, else the UTC year of `playedAt`.
    assert.equal(italian.lastYear, 2023);
    assert.deepEqual(italian.line, ["e4", "e5", "Nf3"]);

    const eco = byKey(rows).get("C65");
    assert.ok(eco);
    assert.equal(eco.opening, null);
    assert.equal(eco.eco, "C65");
    assert.equal(eco.games, 2);
    assert.equal(eco.sharePct, 25);
    assert.equal(eco.scorePct, 50);
    assert.equal(eco.lastYear, 2024);
    assert.deepEqual(eco.line, ["d4", "d5"]);

    const moves = byKey(rows).get("c4 e5");
    assert.ok(moves);
    assert.equal(moves.opening, null);
    assert.equal(moves.eco, null);
    assert.equal(moves.games, 2);
    assert.equal(moves.sharePct, 25);
    // (0 + 0.5) / 2 = 25.
    assert.equal(moves.scorePct, 25);
    assert.equal(moves.lastYear, 2019);
    assert.deepEqual(moves.line, ["c4", "e5"]);
  });

  it("chooses the most frequent spelling, ties alphabetically", () => {
    const rows = dossierOpenings(
      [
        game({ id: "a", opening: "Sicilian Defense" }),
        game({ id: "b", opening: "sicilian defense" }),
        game({ id: "c", opening: "Sicilian Defense" }),
        game({ id: "d", opening: "Ruy Lopez" }),
        game({ id: "e", opening: "Ruy Lopez" }),
        game({ id: "f", opening: "Dutch Defense" }),
        game({ id: "g", opening: "dutch defense" }),
      ],
      "white",
    );
    assert.equal(byKey(rows).get("sicilian defense")?.opening, "Sicilian Defense");
    assert.equal(byKey(rows).get("ruy lopez")?.opening, "Ruy Lopez");
    assert.equal(byKey(rows).get("dutch defense")?.opening, "Dutch Defense");
  });

  it("keeps the longest prefix shared by 60% of the group and caps it at 12 plies", () => {
    const long = "a b c d e f g h i j k l m n";
    const rows = dossierOpenings(
      [
        game({ id: "l1", opening: "Long", moves: long }),
        game({ id: "l2", opening: "Long", moves: long }),
        game({ id: "s1", opening: "Split", moves: "e4 e5" }),
        game({ id: "s2", opening: "Split", moves: "d4 d5" }),
        game({ id: "s3", opening: "Split", moves: "c4 c5" }),
        game({ id: "h1", opening: "Half", moves: "e4 e5 Nf3" }),
        game({ id: "h2", opening: "Half", moves: "e4 c5 Nc6" }),
        game({ id: "n1", opening: "No Moves" }),
      ],
      "white",
    );
    const map = byKey(rows);
    assert.deepEqual(map.get("long")?.line, long.split(" ").slice(0, 12));
    // 1/3 each is below 60%, but the line keeps its first ply (alphabetical tie-break).
    assert.deepEqual(map.get("split")?.line, ["c4"]);
    // e4 is in both games; the second move is only in one, so the line stops there.
    assert.deepEqual(map.get("half")?.line, ["e4"]);
    assert.deepEqual(map.get("no moves")?.line, []);
  });

  it("drops groups under minGames but keeps the share computed before the filter", () => {
    const games = [
      game({ id: "a1", opening: "Alpha" }),
      game({ id: "a2", opening: "Alpha" }),
      game({ id: "a3", opening: "Alpha" }),
      game({ id: "b1", opening: "Beta" }),
      game({ id: "b2", opening: "Beta" }),
    ];
    assert.deepEqual(
      dossierOpenings(games, "white", { minGames: 3 }).map((row) => [row.key, row.sharePct]),
      [["alpha", 60]],
    );
    assert.deepEqual(
      dossierOpenings(games, "white", { minGames: 1 }).map((row) => row.key),
      ["alpha", "beta"],
    );
    assert.deepEqual(dossierOpenings(games, "black"), []);
  });

  it("sorts by games desc, then key asc", () => {
    const rows = dossierOpenings(
      [
        game({ id: "z1", opening: "Zeta" }),
        game({ id: "z2", opening: "Zeta" }),
        game({ id: "a1", opening: "Alpha" }),
        game({ id: "b1", opening: "Beta" }),
      ],
      "white",
    );
    assert.deepEqual(
      rows.map((row) => row.key),
      ["zeta", "alpha", "beta"],
    );
  });
});

describe("dossier opening signals", () => {
  it("computes actual minus expected for the player's colour using only games with both ratings", () => {
    const games: PlayerGame[] = [
      game({ whiteRating: 2400, blackRating: 2000, playerResult: "win" }),
      game({ whiteRating: 2400, blackRating: 2000, playerResult: "draw" }),
      game({ whiteRating: 1600, blackRating: 2000, playerResult: "loss" }),
      game({ whiteRating: 2000, blackRating: 2000, playerResult: "loss" }),
      game({ whiteRating: null, blackRating: 2000, playerResult: "win" }),
    ].map((entry) => ({ ...entry, opening: "French Defense", color: "black" as const }));
    assert.equal(dossierOpenings(games, "black")[0]?.performancePct, null);

    games.push(game({
      opening: "French Defense", color: "black", whiteRating: 2000, blackRating: 2000, playerResult: "loss",
    }));
    // Actual: 1.5 points. Expected: 1/11 + 1/11 + 10/11 + 1/2 + 1/2.
    const expectedDelta = (1.5 - (12 / 11 + 1)) * 20;
    const performance = dossierOpenings(games, "black")[0]?.performancePct;
    assert.ok(performance != null && Math.abs(performance - expectedDelta) < 1e-10);
  });

  it("uses inclusive UTC recency windows and counts only dated games", () => {
    const now = Date.UTC(2024, 1, 29);
    const recent = Date.UTC(2023, 1, 28);
    const stale = Date.UTC(2022, 1, 28);
    const tag = (...dates: (number | null)[]) =>
      dossierOpenings(dates.map((playedAt) => game({ opening: "Italian", playedAt })), "white", { now })[0]?.recency;

    assert.equal(tag(recent, recent + 1, now, null), "new");
    assert.equal(tag(recent, now, null), "active");
    assert.equal(tag(recent - 1, recent, now), "active");
    assert.equal(tag(recent - 1), null);
    assert.equal(tag(stale - 1, stale - 1, stale - 1, stale - 1, stale), null);
    assert.equal(tag(stale - 1, stale - 1, stale - 1, stale - 1, stale - 1, null), "abandoned");
    assert.equal(tag(stale - 1, stale - 1, stale - 1, stale - 1, null), null);
    assert.equal(tag(null), null);
    assert.equal(tag(now + 1), null);

    const partial = game({ opening: "Italian", year: 2023, month: 3 });
    assert.equal(dossierOpenings([partial], "white", { now })[0]?.recency, "active");
  });

  it("counts only games that reached the exact main line and requires five games", () => {
    const rows = (moves: string[]) => dossierOpenings(
      moves.map((line) => game({ opening: "Sicilian", color: "black", moves: line })),
      "black",
    )[0];
    const reached = ["e4 e5", "e4 e5", "e4 e5", "e4 c5", "e4"];
    const other = ["d4 e5", "d4 e5"];
    assert.deepEqual(rows([...reached, ...other])?.line, ["e4"]);
    assert.deepEqual(rows([...reached, ...other])?.predictability, { move: "1...e5", sharePct: 60 });
    assert.equal(rows([...reached.slice(0, 4), ...other])?.predictability, null);
    assert.equal(rows(Array(5).fill("e4 e5"))?.predictability, null); // White to move.
  });

  it("computes performancePct per game so FIDE and online ratings never mix in one expectation", () => {
    // 3 FIDE games where player (2200) beats 2600 (+0.909 expected diff each)
    // and 2 online games where player (2900) loses to 2500 (-0.909 expected diff each).
    // If ratings were averaged first (mean player 2480 vs mean opp 2560), expected
    // would be ~0.39 and actual 0.60 -> +21. Per-game expectation cancels out:
    // 3 * (1 - 1/(1+10^1)) + 2 * (0 - 1/(1+10^-1)) = 3*0.9091 - 2*0.9091 = +0.9091 -> +18.18%.
    const fideWin = () => game({ opening: "Ruy Lopez", whiteRating: 2200, blackRating: 2600, playerResult: "win" });
    const onlineLoss = () => game({ opening: "Ruy Lopez", whiteRating: 2900, blackRating: 2500, playerResult: "loss" });
    const row = dossierOpenings([fideWin(), fideWin(), fideWin(), onlineLoss(), onlineLoss()], "white")[0];
    assert.ok(row?.performancePct !== null);
    const expectedMean = (100 * (3 * (1 - 1 / 11) + 2 * (0 - 10 / 11))) / 5;
    assert.ok(Math.abs(row.performancePct - expectedMean) < 1e-6);
  });
});
