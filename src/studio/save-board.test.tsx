import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createEmptyTree, playMove } from "@/src/chess/tree.ts";
import type { BoardSession } from "@/src/store/slices/types.ts";

mock.module("next/navigation", {
  namedExports: { useRouter: () => ({ push() {} }), usePathname: () => "/studio" },
});
mock.module("@/src/lib/supabase/client", { namedExports: { createBrowserSupabase: () => null } });

const { SaveAsDialog } = await import("./SaveAsDialog.tsx");
const { FileMenuItems } = await import("./MenuBarFileMenu.tsx");
const { saveActiveBoard, saveActiveBoardAs, suggestedActivePgnFilename } = await import("./save-board.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

const MOVE_E4 = { san: "e4", uci: "e2e4", fen: "fen-e4", from: "e2", to: "e4" };

function seedBoard(title = "Carlsen / Nepo: Game 1"): void {
  let tree = createEmptyTree();
  ({ tree } = playMove(tree, [], MOVE_E4));
  const board: BoardSession = {
    id: "board-save-test",
    remoteId: null,
    title,
    tree,
    path: [],
    headers: {},
    orientation: "white",
    repertoireColor: null,
    dirty: true,
    preview: false,
  };
  useStudioStore.setState({
    boards: [board],
    activeBoardId: board.id,
    user: null,
    statusMessage: null,
    saveAsOpen: false,
    filesHydrated: true,
    settings: { ...DEFAULT_SETTINGS, locale: "en" },
  });
}

async function withDownloadSpy(run: () => void | Promise<void>): Promise<{ name: string; text: string }[]> {
  const downloads: { name: string; text: string }[] = [];
  const g = globalThis as unknown as { URL: typeof URL };
  const blobs = new Map<string, Blob>();
  const origCreate = g.URL.createObjectURL;
  const origRevoke = g.URL.revokeObjectURL;
  let n = 0;
  g.URL.createObjectURL = ((blob: Blob) => {
    const url = `blob:${n++}`;
    blobs.set(url, blob);
    return url;
  }) as never;
  g.URL.revokeObjectURL = (() => {}) as never;
  const origClick = window.HTMLAnchorElement.prototype.click;
  const pending: Promise<void>[] = [];
  window.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    const blob = blobs.get(this.href);
    pending.push(blob!.text().then((text) => void downloads.push({ name: this.download, text })));
  };
  try {
    await run();
    await Promise.all(pending);
  } finally {
    window.HTMLAnchorElement.prototype.click = origClick;
    g.URL.createObjectURL = origCreate;
    g.URL.revokeObjectURL = origRevoke;
  }
  return downloads;
}

before(() => setupDom());
after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  act(() => {
    seedBoard();
  });
});

test("SaveAsDialog pre-fills and selects the sanitised suggested name and downloads edited name", async () => {
  let closed = 0;
  const downloads = await withDownloadSpy(async () => {
    render(<SaveAsDialog onClose={() => { closed += 1; }} />);
    await Promise.resolve();
    const input = screen.getByLabelText("File name") as HTMLInputElement;
    assert.equal(input.value, "Carlsen Nepo Game 1.pgn");
    assert.equal(input.selectionStart, 0);
    assert.equal(input.selectionEnd, input.value.length);

    fireEvent.change(input, { target: { value: "My Opening" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  });

  assert.equal(closed, 1);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].name, "My Opening.pgn");
  assert.match(downloads[0].text, /1\. e4/);
  assert.equal(useStudioStore.getState().statusMessage, "Saved My Opening.pgn");
});

test("SaveAsDialog falls back to suggested name when input is empty or whitespace-only", async () => {
  act(() => seedBoard("Board"));
  const downloads = await withDownloadSpy(() => {
    render(<SaveAsDialog onClose={() => {}} />);
    const input = screen.getByLabelText("File name") as HTMLInputElement;
    assert.equal(input.value, "Board.pgn");
    fireEvent.change(input, { target: { value: "   " } });
    fireEvent.submit(input.closest("form")!);
  });

  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].name, "Board.pgn");
  assert.equal(useStudioStore.getState().statusMessage, "Saved Board.pgn");
});

test("SIG-1752: clipboard board export filename localizes at export time without rewriting the stored title", () => {
  const setStoredTitleAndLocale = (title: string, locale: "en" | "pt-br") => {
    act(() => {
      seedBoard(title);
      useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale } });
    });
  };
  setStoredTitleAndLocale("Clipboard", "pt-br");
  assert.equal(suggestedActivePgnFilename(), "Área de transferência.pgn");
  assert.equal(useStudioStore.getState().active().title, "Clipboard");
  setStoredTitleAndLocale("Área de transferência", "en");
  assert.equal(suggestedActivePgnFilename(), "Clipboard.pgn");
  assert.equal(useStudioStore.getState().active().title, "Área de transferência");
  setStoredTitleAndLocale("Área de transferência", "pt-br");
  assert.equal(suggestedActivePgnFilename(), "Área de transferência.pgn");
});

test("SaveAsDialog Cancel and Escape download nothing and set no status message", async () => {
  let closed = 0;
  const downloads = await withDownloadSpy(() => {
    const { rerender } = render(<SaveAsDialog onClose={() => { closed += 1; }} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    assert.equal(closed, 1);

    rerender(<SaveAsDialog onClose={() => { closed += 1; }} />);
    fireEvent.keyDown(window, { key: "Escape" });
    assert.equal(closed, 2);
  });

  assert.equal(downloads.length, 0);
  assert.equal(useStudioStore.getState().statusMessage, null);
});

test("saveActiveBoardAs uses window.showSaveFilePicker when available and skips modal", async () => {
  const written: string[] = [];
  let closed = false;
  let pickerOptions: unknown = null;

  (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker = async (options: unknown) => {
    pickerOptions = options;
    return {
      name: "picked.pgn",
      createWritable: async () => ({
        write: async (text: string) => {
          written.push(text);
        },
        close: async () => {
          closed = true;
        },
      }),
    };
  };

  await saveActiveBoardAs();

  assert.deepEqual(pickerOptions, {
    suggestedName: "Carlsen Nepo Game 1.pgn",
    types: [{ description: "PGN", accept: { "application/x-chess-pgn": [".pgn"] } }],
  });
  assert.equal(written.length, 1);
  assert.match(written[0], /1\. e4/);
  assert.equal(closed, true);
  assert.equal(useStudioStore.getState().saveAsOpen, false);
  assert.equal(useStudioStore.getState().statusMessage, "Saved picked.pgn");
});

test("saveActiveBoardAs treats AbortError as silent cancel and falls back on other errors", async () => {
  (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker = async () => {
    const err = new Error("User aborted");
    err.name = "AbortError";
    throw err;
  };

  const downloads = await withDownloadSpy(async () => {
    await saveActiveBoardAs();
  });
  assert.equal(downloads.length, 0);
  assert.equal(useStudioStore.getState().saveAsOpen, false);
  assert.equal(useStudioStore.getState().statusMessage, null);

  (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker = async () => {
    throw new Error("SecurityError");
  };
  await saveActiveBoardAs();
  assert.equal(useStudioStore.getState().saveAsOpen, true);
});

test("Menu Save and saveActiveBoard share the same signed-out download and status behaviour", async () => {
  let menuClosed = 0;
  const menuDownloads = await withDownloadSpy(async () => {
    render(
      <div role="menu">
        <FileMenuItems
          onOpenPgn={() => {}}
          onShare={() => {}}
          close={() => {
            menuClosed += 1;
          }}
          run={(fn) => fn}
        />
      </div>,
    );
    fireEvent.click(screen.getByRole("menuitem", { name: /^Save\s+Ctrl\+S$/ }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.equal(menuClosed, 1);
  assert.equal(menuDownloads.length, 1);
  assert.equal(menuDownloads[0].name, "Carlsen Nepo Game 1.pgn");
  assert.equal(
    useStudioStore.getState().statusMessage,
    "Saved as PGN file (sign in to save in the cloud)",
  );

  act(() => {
    useStudioStore.getState().setStatus(null);
  });

  const directDownloads = await withDownloadSpy(async () => {
    await saveActiveBoard();
  });
  assert.deepEqual(directDownloads, menuDownloads);
  assert.equal(
    useStudioStore.getState().statusMessage,
    "Saved as PGN file (sign in to save in the cloud)",
  );
});

test("Add to database saves the active PGN to the selected Library database", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  const { databaseToPgn } = await import("@/src/lib/export-database-pgn");
  const { loadLocalFiles } = await import("@/src/lib/user-files");
  const state = useStudioStore.getState();
  useStudioStore.setState({ files: { folders: [], databases: [] } });
  state.importFileDatabase("First", '[White "Ada"]\n\n1. d4 *');
  const selected = state.importFileDatabase("Second", '[White "Grace"]\n\n1. c4 *');
  state.importPgnText('[White "Judit"]\n[Black "Magnus"]\n\n1. e4 {Try two lines} (1. d4) e5 *', "Board");
  const pgn = state.exportActivePgn();
  let closed = 0;
  render(<AddToDatabaseDialog onClose={() => { closed += 1; }} />);
  fireEvent.change(screen.getByLabelText("Database"), { target: { value: selected } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  const [first, second] = useStudioStore.getState().files.databases;
  assert.equal(closed, 1);
  assert.equal(first.games.length, 1);
  assert.equal(second.games[1].white, "Judit");
  assert.equal(second.games[1].pgn, pgn);
  assert.match(pgn, /\{Try two lines\}.*\(1\. d4\)/);
  assert.equal(databaseToPgn(second), `${second.games[0].pgn.trim()}\n\n${pgn.trim()}\n`);
  assert.deepEqual((await loadLocalFiles()).databases, [first, second]);
  assert.equal(useStudioStore.getState().statusMessage, "Added to Second");
});

test("Add to database can create a named database at the root", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  useStudioStore.setState({ files: { folders: [], databases: [] } });
  render(<AddToDatabaseDialog onClose={() => {}} />);
  assert.equal((screen.getByLabelText("Destination folder") as HTMLSelectElement).value, "");
  fireEvent.change(screen.getByLabelText("Database name"), { target: { value: "  Studies  " } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  const [database] = useStudioStore.getState().files.databases;
  assert.equal(database.name, "Studies");
  assert.equal(database.folderId, null);
  assert.equal(database.games.length, 1);
  useStudioStore.getState().openFileGame(database.games[0]);
  assert.equal(useStudioStore.getState().statusMessage, null);
});

test("Add to database shows the folder picker only when creating a database", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  const state = useStudioStore.getState();
  useStudioStore.setState({ files: { folders: [], databases: [] } });
  state.createFileFolder("Openings");
  const [parent] = useStudioStore.getState().files.folders;
  state.createFileFolder("Sicilian", parent.id);
  const child = useStudioStore.getState().files.folders.find((folder) => folder.parentId === parent.id)!;
  const existing = state.importFileDatabase("Existing", "1. d4 *");
  render(<AddToDatabaseDialog onClose={() => {}} />);

  const destination = screen.getByLabelText("Database");
  assert.equal(screen.queryByLabelText("Destination folder"), null);
  fireEvent.change(destination, { target: { value: "" } });
  const folderSelect = screen.getByLabelText("Destination folder") as HTMLSelectElement;
  assert.deepEqual(Array.from(folderSelect.options, (option) => option.value), ["", parent.id, child.id]);
  assert.match(folderSelect.options[2].textContent ?? "", /^\u00a0\u00a0Sicilian$/);
  fireEvent.change(folderSelect, { target: { value: child.id } });
  fireEvent.change(destination, { target: { value: existing } });
  assert.equal(screen.queryByLabelText("Destination folder"), null);
  fireEvent.change(destination, { target: { value: "" } });
  fireEvent.change(screen.getByLabelText("Database name"), { target: { value: "Sicilian studies" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  assert.equal(useStudioStore.getState().files.databases[1].folderId, child.id);
});

test("Add to database shows quota and disables creation at the limit", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  const { MAX_DATABASES } = await import("@/src/lib/user-files");
  useStudioStore.setState({
    files: {
      folders: [],
      databases: Array.from({ length: MAX_DATABASES }, (_, i) => ({
        id: String(i), remoteId: null, name: `Database ${i}`, folderId: null, games: [],
      })),
    },
  });
  render(<AddToDatabaseDialog onClose={() => {}} />);

  assert.ok(screen.getByText(`Personal databases: ${MAX_DATABASES} / ${MAX_DATABASES}`));
  assert.ok(screen.getByText(`You can keep up to ${MAX_DATABASES} personal databases.`));
  assert.equal((screen.getByRole("option", { name: "Create a database…" }) as HTMLOptionElement).disabled, true);
  assert.equal((screen.getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled, false);
});

test("Add to database announces the no-moves validation error inline", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  useStudioStore.setState({ files: { folders: [], databases: [] } });
  useStudioStore.getState().newBoard();
  let closed = false;
  render(<AddToDatabaseDialog onClose={() => { closed = true; }} />);
  fireEvent.change(screen.getByLabelText("Database name"), { target: { value: "Studies" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  assert.equal(screen.getByRole("alert").textContent, "Play at least one move before adding the game.");
  assert.equal(useStudioStore.getState().files.databases.length, 0);
  assert.equal(closed, false);
});

test("Add to database saves a study position without moves", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  useStudioStore.setState({ files: { folders: [], databases: [] } });
  useStudioStore.getState().importPgnText('[FEN "8/8/8/8/8/8/8/K6k w - - 0 1"]\n[SetUp "1"]\n\n*', "Study");
  render(<AddToDatabaseDialog onClose={() => {}} />);
  fireEvent.change(screen.getByLabelText("Database name"), { target: { value: "Endgames" } });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  const [database] = useStudioStore.getState().files.databases;
  assert.equal(database?.games.length, 1);
  assert.match(database.games[0].pgn, /\[FEN "8\/8\/8\/8\/8\/8\/8\/K6k w - - 0 1"\]/);
});

test("Cancel closes Add to database without saving", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  const files = { folders: [], databases: [] };
  useStudioStore.setState({ files });
  let closed = 0;
  render(<AddToDatabaseDialog onClose={() => { closed += 1; }} />);
  fireEvent.change(screen.getByLabelText("Database name"), { target: { value: "Discarded" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.equal(closed, 1);
  assert.equal(useStudioStore.getState().files, files);
});

test("File menu leaves the Add to database dialog open after the menu closes", () => {
  useStudioStore.getState().setAddToDatabaseOpen(false);
  let closed = false;
  render(
    <FileMenuItems
      onOpenPgn={() => {}}
      onShare={() => {}}
      close={() => {}}
      run={(action) => () => {
        action();
        closed = true;
      }}
    />,
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Add to database…" }));
  assert.equal(closed, true);
  assert.equal(useStudioStore.getState().addToDatabaseOpen, true);
});

test("Add to database updates the active linked board's original game by default", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  const store = useStudioStore.getState;
  useStudioStore.setState({ files: { folders: [], databases: [] } });
  const firstId = store().importFileDatabase("First", '[White "Alice"]\n\n1. d4 *');
  const secondId = store().importFileDatabase("Second", '[White "Bob"]\n\n1. e4 *');
  const [first, second] = store().files.databases;
  store().openFileGame(first.games[0], { openInNewBoard: true });
  const linkedBoardId = store().activeBoardId;
  store().openFileGame(second.games[0], { openInNewBoard: true });
  render(<AddToDatabaseDialog onClose={() => {}} />);
  assert.equal((screen.getByRole("radio", { name: "Update game in Second" }) as HTMLInputElement).checked, true);

  act(() => store().setActiveBoard(linkedBoardId));
  assert.equal((screen.getByRole("radio", { name: "Update game in First" }) as HTMLInputElement).checked, true);
  assert.equal(screen.queryByLabelText("Database"), null);
  const expected = store().exportActivePgn();
  fireEvent.click(screen.getByRole("button", { name: "Update" }));

  assert.equal(store().files.databases.find((database) => database.id === firstId)?.games.length, 1);
  assert.equal(store().files.databases[0].games[0].id, first.games[0].id);
  assert.equal(store().files.databases[0].games[0].pgn, expected);
  assert.equal(store().files.databases.find((database) => database.id === secondId), second);
});

test("a linked board can save a new game and Library PGN mode always adds one", async () => {
  const { AddToDatabaseDialog } = await import("./AddToDatabaseDialog");
  const store = useStudioStore.getState;
  useStudioStore.setState({ files: { folders: [], databases: [] } });
  store().importFileDatabase("Personal", "1. d4 *");
  const original = store().files.databases[0].games[0];
  store().openFileGame(original);
  const dialog = render(<AddToDatabaseDialog onClose={() => {}} />);
  fireEvent.click(screen.getByRole("radio", { name: "Save as a new game" }));
  assert.ok(screen.getByLabelText("Database"));
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  assert.equal(store().files.databases[0].games[0], original);
  assert.notEqual(store().files.databases[0].games[1].id, original.id);
  dialog.unmount();

  store().setAddToDatabaseOpen(true, "1. c4 *");
  render(<AddToDatabaseDialog onClose={() => store().setAddToDatabaseOpen(false)} />);
  assert.equal(screen.queryByRole("radio"), null);
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  assert.equal(store().files.databases[0].games[2].pgn, "1. c4 *");
});

test("FileGamesPanel deletes a row only after confirmation", async () => {
  const { FileGamesPanel } = await import("./FileGamesPanel");
  const store = useStudioStore.getState;
  useStudioStore.setState({ files: { folders: [], databases: [] } });
  store().importFileDatabase("Personal", '[White "Alice"]\n\n1. d4 *\n\n[White "Bob"]\n\n1. e4 *');
  const games = store().files.databases[0].games;
  const activeBoard = store().active();
  render(<FileGamesPanel />);
  fireEvent.click(screen.getAllByRole("button", { name: "Delete game" })[0]);
  assert.ok(screen.getByRole("dialog", { name: "Delete this game?" }));
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.equal(store().files.databases[0].games, games);
  fireEvent.click(screen.getAllByRole("button", { name: "Delete game" })[0]);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete game" }));
  assert.deepEqual(store().files.databases[0].games, [games[1]]);
  assert.equal(store().active(), activeBoard);
  assert.equal(screen.getAllByRole("button", { name: "Delete game" }).length, 1);
});
