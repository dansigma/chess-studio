import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { BroadcastManagerDeps } from "@/src/lib/live/broadcast-manager";
import { MAX_LIVE_BOARDS } from "./live-board-model";
import { LIVE_CONNECTION_LABEL_KEYS } from "./live-connection";
import { tLive } from "@/src/i18n/live-strings";
import { deriveLiveRounds, liveSearch, parseLiveUrlState, setLiveManagerDeps, toLiveUrlState, useLiveStore } from "./live-store";

const a1 = { roundId: "A", gameId: "1" };
const a2 = { roundId: "A", gameId: "2" };
const b1 = { roundId: "B", gameId: "1" };

let streams: string[];
let fetches: string[];

function fakeDeps(): BroadcastManagerDeps {
  return {
    fetchRound: async (roundId) => {
      fetches.push(roundId);
      return null;
    },
    streamRound: (roundId, _on, signal) =>
      new Promise<void>((resolve) => {
        streams.push(roundId);
        signal.addEventListener("abort", () => resolve());
      }),
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    now: () => 0,
    visibility: { isHidden: () => false, subscribe: () => () => undefined },
  };
}

beforeEach(() => {
  streams = [];
  fetches = [];
  setLiveManagerDeps(fakeDeps());
  useLiveStore.getState().leaveLive();
});
afterEach(() => {
  useLiveStore.getState().leaveLive();
  setLiveManagerDeps(null);
});

describe("hot rounds", () => {
  it("table round + rounds of open boards; stream follows the focus", () => {
    assert.deepEqual(deriveLiveRounds({ tableRoundId: "T", openBoards: [a1, b1], focusedGame: b1 }), {
      followedRounds: ["T", "A", "B"],
      streamRoundId: "B",
    });
    assert.deepEqual(deriveLiveRounds({ tableRoundId: "T", openBoards: [], focusedGame: null }).streamRoundId, "T");
    assert.deepEqual(deriveLiveRounds({ tableRoundId: null, openBoards: [], focusedGame: null }), { followedRounds: [], streamRoundId: null });
  });

  it("a round is unfollowed once it is neither in the table nor has boards", () => {
    const s = useLiveStore.getState();
    s.setTableRound("T");
    s.openBoard(a1);
    assert.deepEqual(useLiveStore.getState().followedRounds, ["T", "A"]);
    useLiveStore.getState().setTableRound("A");
    assert.deepEqual(useLiveStore.getState().followedRounds, ["A"]);
    useLiveStore.getState().closeBoard(a1);
    assert.deepEqual(useLiveStore.getState().followedRounds, ["A"], "still open in the table");
    useLiveStore.getState().setTableRound(null);
    assert.deepEqual(useLiveStore.getState().followedRounds, []);
  });
});

describe("board set", () => {
  it("open, focus and close keep focusedGame inside openBoards", () => {
    const s = useLiveStore.getState();
    s.openBoard(a1);
    useLiveStore.getState().openBoard(a2, { focus: false });
    assert.deepEqual(useLiveStore.getState().openBoards, [a1, a2]);
    assert.deepEqual(useLiveStore.getState().focusedGame, a1);
    useLiveStore.getState().openBoard(a1); // duplicate
    assert.equal(useLiveStore.getState().openBoards.length, 2);
    useLiveStore.getState().focusBoard(b1); // focusing a closed board opens it
    assert.deepEqual(useLiveStore.getState().openBoards, [a1, a2, b1]);
    useLiveStore.getState().closeBoard(b1);
    assert.deepEqual(useLiveStore.getState().focusedGame, a2);
    useLiveStore.getState().focusBoard(null);
    assert.equal(useLiveStore.getState().focusedGame, null);
  });

  it("one stream for boards of the same round; focus change reopens it for the other round", async () => {
    const s = useLiveStore.getState();
    s.openBoard(a1);
    useLiveStore.getState().openBoard(a2);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(streams, ["A"]);
    useLiveStore.getState().openBoard(b1);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(streams, ["A", "B"]);
  });

  it("leaveLive clears everything", () => {
    useLiveStore.getState().openBoard(a1);
    useLiveStore.getState().leaveLive();
    const s = useLiveStore.getState();
    assert.deepEqual([s.openBoards, s.followedRounds, s.focusedGame, s.connection], [[], [], null, "idle"]);
  });
});

describe("SIG-1313: reorder and clear", () => {
  const a3 = { roundId: "A", gameId: "3" };
  const ids = () => useLiveStore.getState().openBoards.map((b) => b.gameId);
  const openThree = () => {
    for (const ref of [a1, a2, a3]) {
      useLiveStore.getState().openBoard(ref, { focus: false });
    }
  };

  it("moveBoard moves a board to another index; the order is the URL games= order", () => {
    useLiveStore.getState().setTableRound("A");
    openThree();
    useLiveStore.getState().focusBoard(a2);
    useLiveStore.getState().moveBoard(0, 2);
    assert.deepEqual(ids(), ["2", "3", "1"]);
    assert.deepEqual(useLiveStore.getState().focusedGame, a2, "reordering keeps the focus");
    const s = useLiveStore.getState();
    assert.deepEqual(toLiveUrlState(s).games, [a2, a3, a1]);
    assert.equal(liveSearch("?view=live", s), "?view=live&live=A&games=A%3A2%2CA%3A3%2CA%3A1&focus=A%3A2");
    useLiveStore.getState().moveBoard(2, 0);
    assert.deepEqual(ids(), ["1", "2", "3"]);
  });

  it("moveBoard ignores the same index and indexes outside the boards", () => {
    openThree();
    const before = useLiveStore.getState().openBoards;
    for (const [from, to] of [[1, 1], [-1, 0], [0, 3], [5, 0], [0, 1.5]] as const) {
      useLiveStore.getState().moveBoard(from, to);
      assert.equal(useLiveStore.getState().openBoards, before, `${from} -> ${to}`);
    }
  });

  it("a reordered URL round-trips: the new order is what a reload restores", () => {
    useLiveStore.getState().setTableRound("A");
    openThree();
    useLiveStore.getState().moveBoard(2, 0);
    const search = liveSearch("?view=live", useLiveStore.getState());
    useLiveStore.getState().leaveLive();
    useLiveStore.getState().applyLiveUrlState(parseLiveUrlState(search));
    assert.deepEqual(ids(), ["3", "1", "2"]);
  });

  it("closeAllBoards closes everything and resets the focus and the limit notice", () => {
    useLiveStore.getState().setTableRound("A");
    for (let n = 1; n <= MAX_LIVE_BOARDS; n += 1) {
      useLiveStore.getState().openBoard({ roundId: "A", gameId: String(n) });
    }
    useLiveStore.getState().openBoard({ roundId: "A", gameId: "99" });
    assert.equal(useLiveStore.getState().boardLimitReached, true);
    useLiveStore.getState().closeAllBoards();
    const s = useLiveStore.getState();
    assert.deepEqual([s.openBoards, s.focusedGame, s.boardLimitReached], [[], null, false]);
    assert.deepEqual(s.followedRounds, ["A"], "goes through applySelection: the table round is still followed");
    assert.equal(s.streamRoundId, "A");
    assert.equal(liveSearch("?view=live", s), "?view=live&live=A");
  });

  it("closing all boards of other rounds stops following them", () => {
    useLiveStore.getState().setTableRound("A");
    useLiveStore.getState().openBoard(b1);
    assert.deepEqual(useLiveStore.getState().followedRounds, ["A", "B"]);
    useLiveStore.getState().closeAllBoards();
    assert.deepEqual(useLiveStore.getState().followedRounds, ["A"]);
  });
});

describe("board cap", () => {
  const ref = (n: number) => ({ roundId: "A", gameId: String(n) });
  it("refuses a 7th board, keeps focus and sets the notice; closing clears it", () => {
    for (let n = 1; n <= 6; n += 1) {
      useLiveStore.getState().openBoard(ref(n));
    }
    useLiveStore.getState().openBoard(ref(7));
    let s = useLiveStore.getState();
    assert.equal(s.openBoards.length, MAX_LIVE_BOARDS);
    assert.deepEqual(s.focusedGame, ref(6));
    assert.equal(s.boardLimitReached, true);
    useLiveStore.getState().focusBoard(ref(8));
    assert.equal(useLiveStore.getState().openBoards.length, MAX_LIVE_BOARDS);
    useLiveStore.getState().focusBoard(ref(2)); // an open board can still be focused
    assert.deepEqual(useLiveStore.getState().focusedGame, ref(2));
    useLiveStore.getState().closeBoard(ref(1));
    s = useLiveStore.getState();
    assert.equal(s.boardLimitReached, false);
    useLiveStore.getState().openBoard(ref(7));
    assert.equal(useLiveStore.getState().openBoards.length, MAX_LIVE_BOARDS);
  });

  it("a URL with more boards is cut to the cap and keeps the focused one", () => {
    const games = Array.from({ length: 9 }, (_, i) => ref(i + 1));
    useLiveStore.getState().applyLiveUrlState({ round: null, games, focus: ref(9) });
    const s = useLiveStore.getState();
    assert.equal(s.openBoards.length, MAX_LIVE_BOARDS);
    assert.deepEqual(s.focusedGame, ref(9));
    assert.ok(s.openBoards.some((b) => b.gameId === "9"));
  });
});

describe("URL sync", () => {
  it("applyLiveUrlState(parseLiveUrlState(url)) round-trips through withLiveUrlState", () => {
    const search = "?view=live&live=T&games=A:1,A:2,B:1&focus=A:2";
    useLiveStore.getState().applyLiveUrlState(parseLiveUrlState(search));
    const s = useLiveStore.getState();
    assert.equal(s.tableRoundId, "T");
    assert.deepEqual(s.openBoards, [a1, a2, b1]);
    assert.deepEqual(s.focusedGame, a2);
    assert.deepEqual(parseLiveUrlState(liveSearch("", s)), toLiveUrlState(s));
    assert.deepEqual(parseLiveUrlState(liveSearch("", s)), parseLiveUrlState(search));
  });

  it("a focus missing from games is added to the boards", () => {
    useLiveStore.getState().applyLiveUrlState({ round: null, games: [a1], focus: b1 });
    assert.deepEqual(useLiveStore.getState().openBoards, [a1, b1]);
  });
});

describe("ingest", () => {
  it("stream update then older snapshot keeps the stream's board and the snapshot's federation", () => {
    const p = { name: "A", title: null, rating: null, fideId: null };
    const fen = (m: number) => `8/8/8/8/8/8/8/8 w - - 0 ${m}`;
    useLiveStore.getState().ingestUpdate({ id: "g", roundId: "r", pgn: "p", fen: fen(20), lastMoveUci: null, result: "*", white: p, black: p, whiteClockMs: null, blackClockMs: null });
    const lp = { name: "A", title: "GM", rating: 2700, fed: "FRA", fideId: 1, clockMs: null };
    useLiveStore.getState().ingestSnapshot({
      tour: {} as never,
      round: { id: "r" } as never,
      group: null,
      defaultRoundId: null,
      games: [{ id: "g", roundId: "r", white: lp, black: lp, fen: fen(19), lastMoveUci: null, result: "*", thinkTimeSec: 3, pgn: null, updatedAt: 0 }],
    });
    const g = useLiveStore.getState().gamesByRound.r.g;
    assert.equal(g.fen, fen(20));
    assert.equal(g.white.fed, "FRA");
  });
});

describe("indicator labels", () => {
  it("every connection state has an en and pt-BR label (no literals)", () => {
    for (const key of Object.values(LIVE_CONNECTION_LABEL_KEYS)) {
      assert.ok(tLive("en", key).length > 0);
      assert.notEqual(tLive("pt-br", key), "");
    }
    assert.equal(tLive("pt-br", "live.connection.live"), "Ao vivo");
    assert.equal(tLive("pt-br", "live.connection.rate-limited"), "Limite do Lichess, aguarde");
  });
});

describe("SIG-1658: Studio follow rounds", () => {
  it("joins followedRounds and streamRoundId when Live has no selection, and is ref-counted", () => {
    const store = useLiveStore.getState();
    store.followStudioRound("R1");
    assert.deepEqual(useLiveStore.getState().followedRounds, ["R1"]);
    assert.equal(useLiveStore.getState().streamRoundId, "R1");

    // Second board in the same round increments ref count.
    store.followStudioRound("R1");
    store.unfollowStudioRound("R1");
    assert.deepEqual(useLiveStore.getState().followedRounds, ["R1"]);

    // Last board unfollowing removes the round.
    store.unfollowStudioRound("R1");
    assert.deepEqual(useLiveStore.getState().followedRounds, []);
    assert.equal(useLiveStore.getState().streamRoundId, null);
  });

  it("applyLiveUrlState(empty) does not wipe Studio follow rounds", () => {
    const store = useLiveStore.getState();
    store.followStudioRound("R1");
    store.applyLiveUrlState({ round: null, games: [], focus: null });
    assert.deepEqual(useLiveStore.getState().followedRounds, ["R1"]);
    assert.equal(useLiveStore.getState().streamRoundId, "R1");
  });
});
