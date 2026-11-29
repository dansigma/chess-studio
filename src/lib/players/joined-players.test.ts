import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";
import {
  JOINED_PLAYERS_STORAGE_KEY,
  loadJoinedAccounts,
  PRESENCIAL_TIME_CLASS,
  saveJoinedAccounts,
  withDossierTimeClass,
} from "./joined-players.ts";

const XD: PlayerHit = {
  id: "xadrez-digital:10-1",
  source: "xadrez-digital",
  username: "10-1",
  displayName: "GM Exemplo",
  subtitle: "Base Xadrez Digital",
};
const LICHESS: PlayerHit = {
  id: "lichess:gm_exemplo",
  source: "lichess",
  username: "gm_exemplo",
  displayName: "gm_exemplo",
  subtitle: "Lichess",
};
const CHESSCOM: PlayerHit = {
  id: "chesscom:gm_exemplo",
  source: "chesscom",
  username: "gm_exemplo",
  displayName: "gm_exemplo",
  subtitle: "Chess.com",
};

function makeGame(overrides: Partial<PlayerGame> = {}): PlayerGame {
  return {
    id: "g1",
    winner: "white",
    whiteName: "A",
    whiteRating: 2500,
    blackName: "B",
    blackRating: 2450,
    year: 2025,
    month: 5,
    event: "Open",
    eco: "C50",
    opening: "Italian Game",
    color: "white",
    playerResult: "win",
    playedAt: Date.UTC(2025, 4, 1),
    ...overrides,
  };
}

before(() => setupDom());
after(() => teardownDom());
afterEach(() => {
  window.localStorage.clear();
});

test("persists joined accounts and restores the joined dossier from any joined id", () => {
  saveJoinedAccounts(XD, [LICHESS, CHESSCOM]);

  const fromPrimary = loadJoinedAccounts(XD);
  assert.equal(fromPrimary.primary.id, XD.id);
  assert.deepEqual(fromPrimary.joined.map((a) => a.id), [LICHESS.id, CHESSCOM.id]);

  const fromJoined = loadJoinedAccounts(CHESSCOM);
  assert.equal(fromJoined.primary.id, XD.id);
  assert.deepEqual(fromJoined.joined.map((a) => a.id), [LICHESS.id, CHESSCOM.id]);

  saveJoinedAccounts(XD, []);
  const afterClear = loadJoinedAccounts(CHESSCOM);
  assert.equal(afterClear.primary.id, CHESSCOM.id);
  assert.deepEqual(afterClear.joined, []);
});

test("storage failure and corrupted JSON leave a working dossier without throwing", () => {
  window.localStorage.setItem(JOINED_PLAYERS_STORAGE_KEY, "{not-valid-json");
  assert.deepEqual(loadJoinedAccounts(XD), { primary: XD, joined: [] });

  const original = window.localStorage;
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("quota");
      },
      clear() {},
    },
  });
  try {
    assert.doesNotThrow(() => saveJoinedAccounts(XD, [LICHESS]));
    assert.deepEqual(loadJoinedAccounts(LICHESS), { primary: LICHESS, joined: [] });
  } finally {
    Object.defineProperty(window, "localStorage", { configurable: true, value: original });
  }
});

test("withDossierTimeClass maps OTB games without timeClass to presencial", () => {
  const xdGame = withDossierTimeClass(makeGame({ source: "xadrez-digital", timeClass: null }));
  assert.equal(xdGame.timeClass, PRESENCIAL_TIME_CLASS);
  assert.equal(xdGame.source, "xadrez-digital");

  const localWithoutTc = withDossierTimeClass(makeGame({ timeClass: undefined }), "studio");
  assert.equal(localWithoutTc.timeClass, PRESENCIAL_TIME_CLASS);
  assert.equal(localWithoutTc.source, "studio");

  const localWithTc = withDossierTimeClass(makeGame({ timeClass: "blitz" }), "studio");
  assert.equal(localWithTc.timeClass, "blitz");

  const lichessWithoutTc = withDossierTimeClass(makeGame({ timeClass: null }), "lichess");
  assert.equal(lichessWithoutTc.timeClass, null);
});

test("a stored __proto__ key does not touch the map's prototype", () => {
  window.localStorage.setItem(
    JOINED_PLAYERS_STORAGE_KEY,
    `{"__proto__": [${JSON.stringify(XD)}, ${JSON.stringify(LICHESS)}]}`,
  );
  assert.deepEqual(loadJoinedAccounts(XD), { primary: XD, joined: [] });
  assert.equal(({} as Record<string, unknown>).id, undefined);
});
