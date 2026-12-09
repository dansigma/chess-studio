import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
    usePathname: () => "/studio",
  },
});

const { MobileStudio } = await import("./MobileStudio.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { useDossierStore } = await import("./library/dossier/dossier-store.ts");
const { useLibraryStore } = await import("./library/library-store.ts");
const { FileMenuItems } = await import("./MenuBarFileMenu.tsx");
const { useLiveStore } = await import("./live/live-store.ts");

function setMobileViewport() {
  Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
}

before(() => {
  setupDom();
  setMobileViewport();
});

after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  setMobileViewport();
  act(() => {
    useStudioStore.setState({
      workspaceView: "studio",
      user: null,
      filesHydrated: true,
      settings: { ...DEFAULT_SETTINGS, locale: "en" },
    });
    const store = useStudioStore.getState();
    const first = store.boards[0];
    if (first) {
      useStudioStore.setState({
        boards: [{ ...first, title: "Board" }],
        activeBoardId: first.id,
        files: { folders: [], databases: [] },
        activeFileDatabaseId: null,
        activeFileGameId: null,
      });
    }
  });
});

test("top bar shows active board title, count badge when > 1, and switches/creates/renames/closes boards", () => {
  render(<MobileStudio onOpenPgn={() => {}} />);

  const switcher = screen.getByRole("button", { name: /^Switch board/ });
  assert.equal(switcher.textContent?.includes("Board"), true);
  assert.equal(switcher.querySelector("[data-mobile-board-count]"), null);

  // Create a second board via store and verify count badge appears.
  act(() => {
    useStudioStore.getState().newBoard();
    useStudioStore.getState().renameActive("Sicilian Prep");
  });

  const badge = switcher.querySelector("[data-mobile-board-count]");
  assert.equal(badge?.textContent, "2");
  assert.equal(switcher.textContent?.includes("Sicilian Prep"), true);

  // Open board switcher BottomSheet.
  fireEvent.click(switcher);
  const sheet = document.querySelector("[data-mobile-menu-sheet]");
  assert.ok(sheet, "board switcher BottomSheet should open");

  // Access My Games and Bookmarks tabs inside the sheet.
  const myGamesTab = within(sheet as HTMLElement).getByRole("tab", { name: "My Games" });
  fireEvent.click(myGamesTab);
  assert.equal(myGamesTab.getAttribute("aria-selected"), "true");

  const bookmarksTab = within(sheet as HTMLElement).getByRole("tab", { name: "Bookmarks" });
  fireEvent.click(bookmarksTab);
  assert.equal(bookmarksTab.getAttribute("aria-selected"), "true");

  // Back to Boards tab.
  const boardsTab = within(sheet as HTMLElement).getByRole("tab", { name: "Open boards" });
  fireEvent.click(boardsTab);

  // Rename the active board from the sheet.
  const renameButtons = within(sheet as HTMLElement).getAllByRole("button", { name: "Rename board" });
  fireEvent.click(renameButtons[1]!);
  const renameInput = within(sheet as HTMLElement).getByRole("textbox", { name: "Rename board" }) as HTMLInputElement;
  fireEvent.change(renameInput, { target: { value: "Najdorf Notes" } });
  fireEvent.click(within(sheet as HTMLElement).getByRole("button", { name: "Save" }));
  assert.equal(useStudioStore.getState().boards[1]?.title, "Najdorf Notes");

  // Select the first board; sheet closes and top bar updates.
  fireEvent.click(within(sheet as HTMLElement).getByText("Board"));
  assert.equal(document.querySelector("[data-mobile-menu-sheet]"), null);
  assert.equal(useStudioStore.getState().activeBoardId, useStudioStore.getState().boards[0]?.id);
  assert.equal(screen.getByRole("button", { name: /^Switch board/ }).textContent?.includes("Board"), true);

  // Re-open sheet and close the second board.
  fireEvent.click(screen.getByRole("button", { name: /^Switch board/ }));
  const reopened = document.querySelector("[data-mobile-menu-sheet]") as HTMLElement;
  const closeButtons = within(reopened).getAllByRole("button", { name: "Close board" });
  fireEvent.click(closeButtons[1]!);
  assert.equal(useStudioStore.getState().boards.length, 1);
});

test("SIG-1747: the Ask the Master action docks in the top header, above the tab bar", () => {
  render(<MobileStudio onOpenPgn={() => {}} askMasterAction={<span data-testid="ask-master-slot" />} />);
  const slot = screen.getByTestId("ask-master-slot");
  const tabbar = document.querySelector("[data-mobile-tabbar]");
  assert.ok(tabbar);
  // 4 = DOCUMENT_POSITION_FOLLOWING (happy-dom leaves `Node` undefined).
  assert.ok(
    slot.compareDocumentPosition(tabbar) & 4,
    "slot sits in the header, before the bottom tab bar",
  );
  assert.equal(slot.closest("[data-mobile-panel-area]"), null);
});

test("SIG-1747: with the live indicator showing, the Ask the Master action still docks at the far right", (t) => {
  t.after(() => {
    act(() => useLiveStore.setState({ tableRoundId: null }));
  });
  act(() => useLiveStore.setState({ tableRoundId: "round-1" }));
  render(<MobileStudio onOpenPgn={() => {}} askMasterAction={<span data-testid="ask-master-slot" />} />);
  const slot = screen.getByTestId("ask-master-slot");
  const live = screen.getByRole("button", { name: "Live" });
  // 4 = DOCUMENT_POSITION_FOLLOWING (happy-dom leaves `Node` undefined).
  // The live indicator carries the header's ml-auto, so the launcher must
  // follow it to stay pinned at the far right.
  assert.ok(
    live.compareDocumentPosition(slot) & 4,
    "slot follows the live indicator at the far right of the header",
  );
});

test("top bar shows <- Board action in Library and Live and returns to studio in one tap", () => {
  render(<MobileStudio onOpenPgn={() => {}} />);

  act(() => {
    useStudioStore.getState().setWorkspaceView("library");
  });
  const backFromLibrary = screen.getByRole("button", { name: "Back to board" });
  assert.ok(backFromLibrary);
  fireEvent.click(backFromLibrary);
  assert.equal(useStudioStore.getState().workspaceView, "studio");

  act(() => {
    useStudioStore.getState().setWorkspaceView("live");
  });
  const backFromLive = screen.getByRole("button", { name: "Back to board" });
  assert.ok(backFromLive);
  fireEvent.click(backFromLive);
  assert.equal(useStudioStore.getState().workspaceView, "studio");
});

test("multi-game PGN BottomSheet lists games and closes on selection", () => {
  const multiPgn = `[Event "Game 1"]
[White "Alpha"]
[Black "Beta"]
[Result "1-0"]

1. e4 e5 1-0

[Event "Game 2"]
[White "Gamma"]
[Black "Delta"]
[Result "0-1"]

1. d4 d5 0-1`;

  act(() => {
    useStudioStore.setState({ filesHydrated: false });
    useStudioStore.getState().openPgnSource("Club Match", multiPgn);
  });

  let closed = 0;
  render(
    <MobileStudio
      onOpenPgn={() => {}}
      fileGamesOpen
      onCloseFileGames={() => {
        closed += 1;
      }}
    />,
  );

  const sheet = document.querySelector("[data-mobile-menu-sheet]") as HTMLElement;
  assert.ok(sheet, "fileGames BottomSheet should render");
  assert.equal(within(sheet).getByRole("status").textContent, "Loading your Library…");
  act(() => useStudioStore.setState({ filesHydrated: true }));
  const secondGame = within(sheet).getByText(/Gamma.*Delta|Game 2/);
  fireEvent.click(secondGame);
  assert.equal(closed, 1);
});

test("More tab exposes Insights and Repertoire, and hamburger sheet includes Account / Sign-in", () => {
  render(<MobileStudio onOpenPgn={() => {}} />);

  // Switch to More tab.
  const moreTab = screen.getByRole("tab", { name: "More" });
  fireEvent.click(moreTab);
  assert.equal(moreTab.getAttribute("aria-selected"), "true");
  assert.ok(screen.getByRole("tab", { name: "Insights" }));
  const repertoireTab = screen.getByRole("tab", { name: "Repertoire" });
  fireEvent.click(repertoireTab);
  assert.equal(repertoireTab.getAttribute("aria-selected"), "true");

  // Open hamburger sheet signed out -> Sign in link.
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const accountSection = document.querySelector("[data-mobile-account-section]") as HTMLElement;
  assert.ok(accountSection);
  const signInLink = within(accountSection).getByRole("link", { name: "Sign in" });
  assert.equal(signInLink.getAttribute("href"), "/login");

  // Sign in -> shows email + AccountSection + Sign out.
  act(() => {
    useStudioStore.getState().setUser({ id: "u1", email: "gm@chess.dev", displayName: "GM User" });
  });
  assert.ok(within(accountSection).getByText("GM User"));
  assert.ok(within(accountSection).getByText("gm@chess.dev"));
  assert.ok(within(accountSection).getByRole("button", { name: "Sign out" }));
});

test("board switcher's accessible name carries the visible title and the open-board count", () => {
  render(<MobileStudio onOpenPgn={() => {}} />);
  assert.ok(screen.getByRole("button", { name: "Switch board: Board" }));
  act(() => {
    useStudioStore.getState().newBoard();
    useStudioStore.getState().renameActive("Sicilian Prep");
  });
  assert.ok(screen.getByRole("button", { name: "Switch board: Sicilian Prep, 2 boards open" }));
});

test("Escape in the rename field cancels the rename and keeps the board sheet open", () => {
  render(<MobileStudio onOpenPgn={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /^Switch board/ }));
  const sheet = document.querySelector("[data-mobile-menu-sheet]") as HTMLElement;
  fireEvent.click(within(sheet).getByRole("button", { name: "Rename board" }));
  const input = within(sheet).getByRole("textbox", { name: "Rename board" });
  fireEvent.change(input, { target: { value: "Draft" } });
  fireEvent.keyDown(input, { key: "Escape" });
  assert.equal(within(sheet).queryByRole("textbox", { name: "Rename board" }), null);
  assert.ok(document.querySelector("[data-mobile-menu-sheet]"));
  assert.equal(useStudioStore.getState().boards[0]?.title, "Board");
});

test("saving an unchanged rename keeps the translated default title and the board clean", () => {
  act(() => {
    useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "pt-br" } });
    const [first] = useStudioStore.getState().boards;
    useStudioStore.setState({ boards: [{ ...first!, title: "Board", dirty: false }] });
  });
  render(<MobileStudio onOpenPgn={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /^Trocar tabuleiro/ }));
  const sheet = document.querySelector("[data-mobile-menu-sheet]") as HTMLElement;
  fireEvent.click(within(sheet).getAllByRole("button", { name: /renomear/i })[0]!);
  const input = within(sheet).getByRole("textbox") as HTMLInputElement;
  assert.equal(input.value, "Tabuleiro");
  fireEvent.submit(input.closest("form")!);
  const board = useStudioStore.getState().boards[0]!;
  assert.equal(board.title, "Board");
  assert.equal(board.dirty, false);
});

test("a bookmark in the board sheet opens the Library player dossier, since phones have no player panels", () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error("offline");
  }) as typeof fetch;
  try {
    act(() => {
      useStudioStore.setState({
        bookmarks: [
          { id: "lichess:drnykterstein", source: "lichess", username: "DrNykterstein", displayName: "Magnus", subtitle: "", bookmarkedAt: 1 },
        ],
      });
      useDossierStore.getState().closePlayer();
      useLibraryStore.getState().setMode("games");
    });
    render(<MobileStudio onOpenPgn={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /^Switch board/ }));
    const sheet = document.querySelector("[data-mobile-menu-sheet]") as HTMLElement;
    fireEvent.click(within(sheet).getByRole("tab", { name: "Bookmarks" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "B" }));
    assert.equal(useStudioStore.getState().workspaceView, "library");
    assert.equal(useLibraryStore.getState().mode, "players");
    assert.equal(useDossierStore.getState().player?.username, "DrNykterstein");
    assert.equal(useDossierStore.getState().filters.color, "black");
    assert.equal(document.querySelector("[data-mobile-menu-sheet]"), null);
  } finally {
    act(() => {
      useDossierStore.getState().closePlayer();
      useStudioStore.setState({ bookmarks: [], workspaceView: "studio" });
    });
    globalThis.fetch = originalFetch;
  }
});

test("My Games in the board sheet has no Stats action (the stats panel is desktop-only)", () => {
  act(() => {
    useStudioStore.getState().setUser({ id: "u1", email: "gm@chess.dev", displayName: "GM User" });
  });
  render(<MobileStudio onOpenPgn={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /^Switch board/ }));
  const sheet = document.querySelector("[data-mobile-menu-sheet]") as HTMLElement;
  fireEvent.click(within(sheet).getByRole("tab", { name: "My Games" }));
  assert.equal(within(sheet).queryByRole("button", { name: "Stats" }), null);
});

test("Open from clipboard hands the PGN to the caller's game picker instead of the dock", async () => {
  const pgn = `[White "Alpha"]\n[Black "Beta"]\n\n1. e4 e5 *\n\n[White "Gamma"]\n[Black "Delta"]\n\n1. d4 d5 *`;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { readText: async () => pgn, writeText: async () => {} },
  });
  let shown = 0;
  render(
    <FileMenuItems
      onOpenPgn={() => {}}
      onShowFileGames={() => {
        shown += 1;
      }}
      onShare={() => {}}
      close={() => {}}
      run={(action) => action}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("menuitem", { name: "Open from clipboard" }));
  });
  assert.equal(shown, 1);
  const state = useStudioStore.getState();
  assert.equal(state.files.databases.find((item) => item.id === state.activeFileDatabaseId)?.games.length, 2);
});

test("after the rename field loses focus, Escape closes the board sheet again", () => {
  render(<MobileStudio onOpenPgn={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /^Switch board/ }));
  const sheet = document.querySelector("[data-mobile-menu-sheet]") as HTMLElement;
  fireEvent.click(within(sheet).getByRole("button", { name: "Rename board" }));
  const input = within(sheet).getByRole("textbox", { name: "Rename board" });
  fireEvent.focus(input);
  assert.ok(document.querySelector("[data-escape-defer]"));
  fireEvent.blur(input);
  assert.equal(document.querySelector("[data-escape-defer]"), null);
  fireEvent.keyDown(document.body, { key: "Escape" });
  assert.equal(document.querySelector("[data-mobile-menu-sheet]"), null);
});

test("choosing a game in the Games sheet from Library returns to the board", () => {
  const multiPgn = `[White "Alpha"]\n[Black "Beta"]\n\n1. e4 e5 *\n\n[White "Gamma"]\n[Black "Delta"]\n\n1. d4 d5 *`;
  act(() => {
    useStudioStore.getState().openPgnSource("Club Match", multiPgn);
    useStudioStore.getState().setWorkspaceView("library");
  });
  let closed = 0;
  render(
    <MobileStudio
      onOpenPgn={() => {}}
      fileGamesOpen
      onCloseFileGames={() => {
        closed += 1;
      }}
    />,
  );
  const sheet = document.querySelector("[data-mobile-file-games]") as HTMLElement;
  fireEvent.click(within(sheet).getByText(/Gamma/));
  assert.equal(closed, 1);
  assert.equal(useStudioStore.getState().workspaceView, "studio");
});

test("panel area carries data-text-size for small/large and none for default (SIG-1461)", () => {
  render(<MobileStudio onOpenPgn={() => {}} />);
  const area = () => document.querySelector("[data-mobile-panel-area]");
  assert.equal(area()?.hasAttribute("data-text-size"), false);
  for (const size of ["small", "large"] as const) {
    act(() => {
      useStudioStore.getState().setTextSize(size);
    });
    assert.equal(area()?.getAttribute("data-text-size"), size);
  }
  act(() => {
    useStudioStore.getState().setTextSize("default");
  });
  assert.equal(area()?.hasAttribute("data-text-size"), false);
});
