import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getFenAt } from "@/src/chess/tree.ts";
import { importPgn } from "@/src/chess/pgn.ts";
import { COURSE_STUDY_IMPORT_KEY } from "@/src/chess/share-board.ts";
import { DEFAULT_SETTINGS } from "@/src/store/slices/settings.ts";
import { useStudioStore } from "@/src/store/studio-store.ts";

const pushes: string[] = [];
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: (url: string) => pushes.push(url) }),
  },
});

type Options = import("react-chessboard").ChessboardOptions;
let boardFen = "";
mock.module("react-chessboard", {
  namedExports: {
    Chessboard: ({ options }: { options: Options }) => {
      boardFen = String(options.position);
      return <span data-fen={boardFen} />;
    },
  },
});

// OCR (SIG-1724): let a test force `importPgn` to throw, proving the
// viewer degrades gracefully; otherwise delegate to the real parser.
let corruptPgn = false;
const realImportPgn = importPgn;
mock.module("@/src/chess/pgn", {
  namedExports: {
    importPgn: (pgn: string) => {
      if (corruptPgn) {
        throw new Error("corrupt PGN");
      }
      return realImportPgn(pgn);
    },
  },
});

const { SharedBoardView } = await import("./SharedBoardView.tsx");

const TOKEN = "a".repeat(64);
const PGN = "{Prep notes} 1. e4 $1 {Control the centre} (1. d4 d5) e5 *";
const SNAPSHOT = { title: "Opening prep", pgn: PGN, orientation: "black" as const };

const originalFetch = globalThis.fetch;
let fetchCalls = 0;
let fetchStatus = 200;

before(() => setupDom());
after(() => {
  globalThis.fetch = originalFetch;
  teardownDom();
});
afterEach(() => cleanup());
beforeEach(() => {
  pushes.length = 0;
  fetchCalls = 0;
  fetchStatus = 200;
  corruptPgn = false;
  boardFen = "";
  window.sessionStorage.clear();
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return fetchStatus === 200
      ? new Response(JSON.stringify(SNAPSHOT), { status: 200 })
      : new Response(JSON.stringify({ error: "not_found" }), { status: fetchStatus });
  }) as typeof fetch;
  act(() => {
    useStudioStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "en", moveNotation: "english" },
    });
  });
});

function keyboardTarget(): HTMLElement {
  const target = document.querySelector<HTMLElement>('[tabindex="0"]');
  assert.ok(target, "expected a focusable navigation container");
  return target;
}

test("starts at the saved position with readable comments/variations; moves are clickable", () => {
  const parsed = importPgn(PGN);
  render(<SharedBoardView token={TOKEN} initialSnapshot={SNAPSHOT} />);

  assert.ok(screen.getByRole("heading", { name: "Opening prep" }));
  // Saved position first: the PGN start FEN, no move marked current.
  assert.equal(boardFen, parsed.tree.startFen);
  assert.equal(screen.queryByRole("button", { name: /^e4/ })?.getAttribute("aria-current"), null);
  assert.equal(fetchCalls, 0, "server-resolved snapshot must not refetch");

  assert.ok(screen.getByText("Control the centre"));
  assert.ok(screen.getByText("Prep notes"));
  assert.ok(screen.getByRole("button", { name: "d4" }), "variation move is rendered");

  fireEvent.click(screen.getByRole("button", { name: /^e4/ }));
  assert.equal(screen.getByRole("button", { name: /^e4/ }).getAttribute("aria-current"), "step");
  assert.equal(boardFen, getFenAt(parsed.tree, [0]));
});

test("arrow keys step through the game, Home/End jump", () => {
  render(<SharedBoardView token={TOKEN} initialSnapshot={SNAPSHOT} />);
  const target = keyboardTarget();

  fireEvent.keyDown(target, { key: "ArrowRight" });
  assert.equal(screen.getByRole("button", { name: /^e4/ }).getAttribute("aria-current"), "step");

  fireEvent.keyDown(target, { key: "ArrowRight" });
  assert.equal(screen.getByRole("button", { name: "e5" }).getAttribute("aria-current"), "step");

  fireEvent.keyDown(target, { key: "ArrowLeft" });
  assert.equal(screen.getByRole("button", { name: /^e4/ }).getAttribute("aria-current"), "step");

  fireEvent.keyDown(target, { key: "End" });
  assert.equal(screen.getByRole("button", { name: "e5" }).getAttribute("aria-current"), "step");

  fireEvent.keyDown(target, { key: "Home" });
  assert.equal(screen.queryByRole("button", { name: /^e4/ })?.getAttribute("aria-current"), null);
});

test("CTA hands a copy to the Studio through the existing import", () => {
  render(<SharedBoardView token={TOKEN} initialSnapshot={SNAPSHOT} />);
  fireEvent.click(screen.getByRole("button", { name: "Open in Studio for free" }));

  const handed = window.sessionStorage.getItem(COURSE_STUDY_IMPORT_KEY);
  assert.ok(handed, "expected the course-study import handoff");
  assert.deepEqual(JSON.parse(handed), { title: "Opening prep", pgn: PGN, orientation: "black", kind: "shared" });
  assert.deepEqual(pushes, ["/studio"]);
});

test("pt-BR default CTA copy", () => {
  act(() => {
    useStudioStore.setState((state) => ({
      settings: { ...state.settings, locale: "pt-br" },
    }));
  });
  render(<SharedBoardView token={TOKEN} initialSnapshot={SNAPSHOT} />);
  assert.ok(screen.getByRole("button", { name: "Abrir no Studio grátis" }));
});

test("404 from the view API is terminal: one fetch, branded dead-end, Studio link", async () => {
  fetchStatus = 404;
  render(<SharedBoardView token={TOKEN} />);
  // findByText (not the status role): the loading state owns the role first.
  const status = await screen.findByText("This link is no longer available");
  assert.equal(status.getAttribute("role"), "status");
  assert.equal(fetchCalls, 1, "the viewer must not retry after a 404");

  const link = screen.getByRole("link", { name: "Open the Studio" });
  assert.equal(link.getAttribute("href"), "/studio");
});

test("410 from the view API is terminal too", async () => {
  fetchStatus = 410;
  render(<SharedBoardView token={TOKEN} />);
  await screen.findByText("This link is no longer available");
  assert.equal(fetchCalls, 1);
});

test("unparsable PGN renders the failed state instead of crashing (OCR)", async () => {
  corruptPgn = true;
  render(<SharedBoardView token={TOKEN} initialSnapshot={SNAPSHOT} />);
  const status = await screen.findByText("Could not load the shared board.");
  assert.equal(status.getAttribute("role"), "status");
  assert.ok(screen.getByRole("link", { name: "Open the Studio" }));
});

test("players subtitle shows when the PGN names both sides", () => {
  render(
    <SharedBoardView
      token={TOKEN}
      initialSnapshot={{
        title: "Duel",
        pgn: '[White "Alice Silva"]\n[Black "Bob Reis"]\n\n1. e4 *\n',
        orientation: "white",
      }}
    />,
  );
  assert.ok(screen.getByText("Alice Silva vs Bob Reis"));
});
