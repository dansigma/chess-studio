import assert from "node:assert/strict";
import { test } from "node:test";
import { Chess } from "chess.js";
import { importPgn } from "../chess/pgn.ts";
import { mainlinePathForFen } from "../chess/tree.ts";
import { compilePuzzle } from "./engine";
import {
  buildPuzzlePgn,
  buildPuzzleStudioImport,
  lichessPuzzleUrl,
  openPuzzleInStudio,
} from "./studio-handoff";

const WHITE = compilePuzzle({
  id: "00sHx",
  fen: "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1",
  moves: ["Re8#"],
  rating: 800,
  themes: ["mate"],
});
// Black to move, three plies: solver, reply, solver.
const BLACK = compilePuzzle({
  id: "mx-h-6162",
  fen: "r3k3/8/8/8/8/8/6PP/R5K1 b - - 3 17",
  moves: ["Rxa1+", "Kf2", "Ra2+"],
  rating: 1500,
  themes: [],
});

test("lichessPuzzleUrl links only 5-char Lichess ids", () => {
  assert.equal(lichessPuzzleUrl("00sHx"), "https://lichess.org/training/00sHx");
  assert.equal(lichessPuzzleUrl("queen-corridor"), null);
  assert.equal(lichessPuzzleUrl("mx-h-6162"), null);
  assert.equal(lichessPuzzleUrl("abcd"), null);
  assert.equal(lichessPuzzleUrl(""), null);
});

test("buildPuzzlePgn carries SetUp/FEN headers and the whole line", () => {
  const pgn = buildPuzzlePgn(WHITE, "Puzzle 00sHx");
  assert.ok(pgn);
  assert.match(pgn, /\[SetUp "1"\]/);
  assert.match(pgn, new RegExp(`\\[FEN "${WHITE.fen.replace(/[/]/g, "\\/")}"\\]`));
  assert.match(pgn, /1\. Re8# \*$/);
});

test("buildPuzzlePgn numbers a black-to-move line from the stored move number", () => {
  const pgn = buildPuzzlePgn(BLACK, "x");
  assert.ok(pgn);
  assert.match(pgn, /17\.\.\. Rxa1\+ 18\. Kf2 Ra2\+ \*$/);
});

test("the PGN opens in the Studio at the start FEN with the line as main line", () => {
  const payload = buildPuzzleStudioImport(BLACK, "rated", "en");
  assert.ok(payload);
  const imported = importPgn(payload.pgn);
  assert.equal(imported.tree.startFen, new Chess(BLACK.fen).fen());
  assert.deepEqual(mainlinePathForFen(imported.tree, payload.atFen), []);
  const line: string[] = [];
  let node = imported.tree.children[0];
  while (node) {
    line.push(node.uci);
    node = node.children[0];
  }
  assert.deepEqual(line, BLACK.uci);
});

test("titles are localized and mistakes get their own title", () => {
  assert.equal(buildPuzzleStudioImport(WHITE, "rated", "en")?.title, "Puzzle 00sHx");
  assert.equal(buildPuzzleStudioImport(WHITE, "rated", "pt-br")?.title, "Exercício 00sHx");
  assert.equal(buildPuzzleStudioImport(BLACK, "mistakes", "en")?.title, "My mistake");
  assert.equal(buildPuzzleStudioImport(BLACK, "mistakes", "pt-br")?.title, "Meu erro");
});

// SIG-1759: with a valid intro the PGN starts one move earlier (opponent
// move included) while the import still opens at the solver position.
test("buildPuzzlePgn includes a valid opponent intro move and still opens at the solver FEN", () => {
  const withIntro = compilePuzzle({
    id: "00sHx",
    fen: "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1",
    initialFen: "7k/5ppp/8/8/8/8/5PPP/4R1K1 b - - 0 1",
    lastMove: "h8g8",
    moves: ["Re8#"],
    rating: 800,
    themes: ["mate"],
  });
  const pgn = buildPuzzlePgn(withIntro, "Puzzle 00sHx");
  assert.ok(pgn);
  assert.match(pgn, /\[FEN "7k\/5ppp\/8\/8\/8\/8\/5PPP\/4R1K1 b - - 0 1"\]/);
  assert.match(pgn, /1\.\.\. Kg8 2\. Re8# \*$/);

  const payload = buildPuzzleStudioImport(withIntro, "rated", "en");
  assert.ok(payload);
  assert.equal(payload.atFen, withIntro.fen);
  const imported = importPgn(payload.pgn);
  assert.equal(imported.tree.startFen, new Chess(withIntro.initialFen ?? "").fen());
  assert.deepEqual(mainlinePathForFen(imported.tree, payload.atFen), [0]);
  const line: string[] = [];
  let node = imported.tree.children[0];
  while (node) {
    line.push(node.uci);
    node = node.children[0];
  }
  assert.deepEqual(line, ["h8g8", ...withIntro.uci]);

  // A pair that does not land on fen is ignored: PGN starts at fen as before.
  const badIntro = buildPuzzlePgn(
    { ...WHITE, initialFen: WHITE.fen, lastMove: { uci: "e1e2" } },
    "x",
  );
  assert.ok(badIntro);
  assert.match(badIntro, /1\. Re8# \*$/);
});

test("an illegal line yields no PGN", () => {
  assert.equal(buildPuzzlePgn({ id: "x", fen: WHITE.fen, sans: ["Qh5"] }, "t"), null);
});

function stubWindow(storage: Map<string, string> | null) {
  Object.defineProperty(globalThis, "window", {
    value: storage
      ? {
          sessionStorage: {
            getItem: (key: string) => storage.get(key) ?? null,
            setItem: (key: string, value: string) => void storage.set(key, value),
            removeItem: (key: string) => void storage.delete(key),
          },
        }
      : {},
    configurable: true,
    writable: true,
  });
  return () => {
    // @ts-expect-error cleanup the node:test DOM stub
    delete globalThis.window;
  };
}

test("openPuzzleInStudio writes the handoff and goes to /studio", () => {
  const store = new Map<string, string>();
  const restore = stubWindow(store);
  try {
    const pushed: string[] = [];
    openPuzzleInStudio(WHITE, "rated", "en", (href) => pushed.push(href), "https://app.test");
    assert.deepEqual(pushed, ["/studio"]);
    const saved = JSON.parse(store.get("chess-studio:course-import") ?? "null");
    assert.equal(saved.title, "Puzzle 00sHx");
    assert.equal(saved.atFen, WHITE.fen);
    assert.equal(saved.kind, "puzzle");
    assert.match(saved.pgn, /1\. Re8#/);
  } finally {
    restore();
  }
});

test("openPuzzleInStudio falls back to the shared position without storage", () => {
  const restore = stubWindow(null);
  try {
    const pushed: string[] = [];
    openPuzzleInStudio(WHITE, "rated", "en", (href) => pushed.push(href), "https://app.test");
    assert.equal(pushed.length, 1);
    assert.ok(pushed[0].startsWith("https://app.test/studio?fen="));
  } finally {
    restore();
  }
});

test("SIG-1247: Lichess ids carry the training URL as Site, other puzzles carry no Site", () => {
  const lichess = buildPuzzlePgn(WHITE, "Exercício 00sHx");
  assert.ok(lichess);
  assert.match(lichess, /\[Site "https:\/\/lichess\.org\/training\/00sHx"\]/);
  const local = buildPuzzlePgn({ ...WHITE, id: "queen-corridor" }, "Exercício queen-corridor");
  assert.ok(local);
  assert.doesNotMatch(local, /\[Site /);
});

test("SIG-1247: the import orientation is the side to move", () => {
  assert.equal(buildPuzzleStudioImport(WHITE, "catalog" as never, "en" as never)?.orientation, "white");
  const black = buildPuzzleStudioImport(
    { id: "tp4Qm", fen: "6k1/5ppp/8/8/8/5n2/5PPP/3R2K1 b - - 0 24", sans: ["Nd2+"] },
    "catalog" as never,
    "en" as never,
  );
  assert.equal(black?.orientation, "black");
});
