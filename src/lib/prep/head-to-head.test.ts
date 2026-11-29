import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { PlayerGame } from "@/src/lib/player-types";
import { headToHead } from "./head-to-head.ts";

function makeGame(id: string, overrides: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id,
    source: "lichess",
    winner: "white",
    whiteName: "Me",
    whiteRating: 2000,
    blackName: "Opponent",
    blackRating: 2100,
    year: 2026,
    month: 10,
    event: null,
    eco: "C50",
    opening: "Italian Game",
    pgn: '[White "Me"]\n[Black "Opponent"]\n\n1. e4 e5 2. Nf3 Nc6 *',
    color: "white",
    playerResult: "win",
    playedAt: Date.UTC(2026, 9, 20),
    ...overrides,
  };
}

describe("headToHead", () => {
  it("matches opponent username case-insensitively on the same site only", () => {
    const myGames: PlayerGame[] = [
      makeGame("l1", { source: "lichess", blackName: "Magnus" }),
      makeGame("c1", { source: "chesscom", blackName: "Magnus" }),
      makeGame("l2", { source: "lichess", blackName: "OtherPlayer" }),
    ];

    const lichessResult = headToHead(myGames, [], {
      player: { source: "lichess", username: "magnus", displayName: "Magnus" },
    });
    assert.deepEqual(lichessResult.games.map((g) => g.game.id), ["l1"]);
    assert.deepEqual(lichessResult.score, { wins: 1, draws: 0, losses: 0 });

    const chesscomResult = headToHead(myGames, [], {
      player: { source: "chesscom", username: "MAGNUS", displayName: "Magnus" },
    });
    assert.deepEqual(chesscomResult.games.map((g) => g.game.id), ["c1"]);
    assert.deepEqual(chesscomResult.score, { wins: 1, draws: 0, losses: 0 });
  });

  it("computes score from the user's side for both colours", () => {
    const myGames: PlayerGame[] = [
      makeGame("g1", {
        color: "white",
        whiteName: "Me",
        blackName: "Rival",
        winner: "white",
        playerResult: "win",
        playedAt: Date.UTC(2026, 9, 10),
      }),
      makeGame("g2", {
        color: "black",
        whiteName: "Rival",
        blackName: "Me",
        winner: "black",
        playerResult: "win",
        playedAt: Date.UTC(2026, 9, 12),
      }),
      makeGame("g3", {
        color: "black",
        whiteName: "Rival",
        blackName: "Me",
        winner: "draw",
        playerResult: "draw",
        playedAt: Date.UTC(2026, 9, 14),
      }),
      makeGame("g4", {
        color: "white",
        whiteName: "Me",
        blackName: "Rival",
        winner: "black",
        playerResult: "loss",
        playedAt: Date.UTC(2026, 9, 16),
      }),
    ];

    const result = headToHead(myGames, [], {
      player: { source: "lichess", username: "rival", displayName: "Rival" },
    });
    assert.deepEqual(result.score, { wins: 2, draws: 1, losses: 1 });
    assert.deepEqual(result.games.map((g) => g.game.id), ["g4", "g3", "g2", "g1"]);
    assert.deepEqual(
      result.games.map((g) => [g.userColor, g.userResult]),
      [
        ["white", "loss"],
        ["black", "draw"],
        ["black", "win"],
        ["white", "win"],
      ],
    );
  });

  it("filters Base Xadrez Digital opponent games by the user's XD identity", () => {
    const opponentGames: PlayerGame[] = [
      makeGame("xd-1", {
        source: "xadrez-digital",
        xdId: 101,
        whiteName: "Leitao, Rafael",
        blackName: "Silva, Danilo",
        color: "white",
        winner: "black",
        playerResult: "loss",
        playedAt: Date.UTC(2024, 4, 10),
      }),
      makeGame("xd-2", {
        source: "xadrez-digital",
        xdId: 102,
        whiteName: "Silva, Danilo",
        blackName: "Leitao, Rafael",
        color: "black",
        winner: "black",
        playerResult: "win",
        playedAt: Date.UTC(2025, 1, 20),
      }),
      makeGame("xd-3", {
        source: "xadrez-digital",
        xdId: 103,
        whiteName: "Leitao, Rafael",
        blackName: "Vescovi, Giovanni",
        color: "white",
        winner: "draw",
        playerResult: "draw",
        playedAt: Date.UTC(2025, 2, 1),
      }),
    ];

    const withoutIdentity = headToHead([], opponentGames, {
      player: { source: "xadrez-digital", username: "1", displayName: "Leitao, Rafael" },
      xdIdentity: null,
    });
    assert.equal(withoutIdentity.games.length, 0);

    const withIdentity = headToHead([], opponentGames, {
      player: { source: "xadrez-digital", username: "1", displayName: "Leitao, Rafael" },
      xdIdentity: { id: "42", name: "silva, danilo" },
    });
    assert.deepEqual(withIdentity.games.map((g) => g.game.id), ["xd-2", "xd-1"]);
    assert.deepEqual(withIdentity.score, { wins: 1, draws: 0, losses: 1 });
    assert.equal(withIdentity.games[0].userColor, "white");
    assert.equal(withIdentity.games[0].userResult, "loss");
    assert.equal(withIdentity.games[0].game.color, "white");
    assert.equal(withIdentity.games[1].userColor, "black");
    assert.equal(withIdentity.games[1].userResult, "win");
    assert.equal(withIdentity.games[1].game.color, "black");
  });

  it("de-duplicates games with the same date, players, and moves", () => {
    const myGames: PlayerGame[] = [
      makeGame("my-1", {
        source: "lichess",
        whiteName: "Me",
        blackName: "Magnus",
        pgn: undefined,
        moves: "e4 e5 Nf3 Nc6",
        playedAt: Date.UTC(2026, 5, 1, 10, 0),
      }),
      makeGame("my-1-dup", {
        source: "lichess",
        whiteName: "me",
        blackName: "magnus",
        pgn: '[White "me"]\n\n1. e4 e5 2. Nf3 Nc6 *',
        moves: undefined,
        playedAt: Date.UTC(2026, 5, 1, 10, 0),
      }),
      makeGame("my-2", {
        source: "lichess",
        whiteName: "Me",
        blackName: "Magnus",
        pgn: undefined,
        moves: "d4 d5",
        playedAt: Date.UTC(2026, 5, 1, 11, 0),
      }),
    ];

    const result = headToHead(myGames, [], {
      player: { source: "lichess", username: "Magnus", displayName: "Magnus" },
    });
    assert.deepEqual(result.games.map((g) => g.game.id), ["my-2", "my-1"]);
    assert.deepEqual(result.score, { wins: 2, draws: 0, losses: 0 });
  });
});
