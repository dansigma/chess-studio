// SIG-1752: opening a PGN from the clipboard names the new board in the
// current locale at creation time ("Clipboard" / "Área de transferência").
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
    usePathname: () => "/studio",
  },
});

const { FileMenuItems } = await import("./MenuBarFileMenu.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

const ONE_GAME = `[White "Alpha"]\n[Black "Beta"]\n\n1. e4 e5 *`;

before(() => setupDom());
after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { readText: async () => ONE_GAME, writeText: async () => {} },
  });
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

async function openFromClipboard(menuItemName: string): Promise<void> {
  render(
    <FileMenuItems
      onOpenPgn={() => {}}
      onShare={() => {}}
      close={() => {}}
      run={(action) => action}
    />,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("menuitem", { name: menuItemName }));
  });
}

test("SIG-1752: clipboard board is named 'Clipboard' in en", async () => {
  await openFromClipboard("Open from clipboard");
  assert.equal(useStudioStore.getState().active().title, "Clipboard");
});

test("SIG-1752: clipboard board is named 'Área de transferência' in pt-br", async () => {
  act(() => {
    useStudioStore.setState((state) => ({
      settings: { ...state.settings, locale: "pt-br" },
    }));
  });
  await openFromClipboard("Abrir da área de transferência");
  assert.equal(useStudioStore.getState().active().title, "Área de transferência");
});
