import assert from "node:assert/strict";
import test, { after, afterEach, mock } from "node:test";
import { teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, render, screen } from "@testing-library/react";

type AuthUser = { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null };
type AuthListener = (event: string, session: { user: AuthUser } | null) => void;

let mockSupabase: unknown = null;

mock.module("@/src/lib/supabase/client", {
  namedExports: {
    createBrowserSupabase: () => mockSupabase,
  },
});

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
    usePathname: () => "/studio",
  },
});

mock.module("dockview-react", {
  namedExports: {
    DockviewDefaultTab: () => null,
    DockviewReact: () => <div data-testid="studio-dock" />,
    themeVisualStudio: {},
  },
});

const { StudioShell } = await import("./StudioShell");
const { useStudioStore } = await import("@/src/store/studio-store");
const { emptyBoard } = await import("@/src/store/slices/board-helpers");
const { saveSessionBoards } = await import("@/src/lib/session-boards");
// SIG-1709: pin English — these specs assert EN copy; the site default is pt-BR.
useStudioStore.setState({ settings: { ...useStudioStore.getState().settings, locale: "en" } });
afterEach(() => {
  mockSupabase = null;
  cleanup();
});
after(teardownDom);

test("Studio renders the desktop chrome while the Library read is pending", () => {
  const hydrateLocalFiles = mock.fn(() => new Promise<void>(() => {}));
  useStudioStore.setState({ filesHydrated: false, hydrateLocalFiles });
  render(<StudioShell />);

  assert.equal(hydrateLocalFiles.mock.callCount(), 1);
  assert.equal(useStudioStore.getState().filesHydrated, false);
  assert.ok(screen.getByTestId("studio-dock"));
  assert.ok(screen.getByRole("group", { name: "Workspace" }));
  assert.equal(screen.queryByText("Loading your Library…"), null);
});

test("SIG-1657: same-user auth refresh does not re-hydrate boards or leave Live, while switching users still re-hydrates", async () => {
  window.localStorage.clear();
  const user1Board = emptyBoard("Tab 1 Board", "tab1-board");
  const otherTabBoard = emptyBoard("Other Tab Board", "other-tab-board");
  const user2Board = emptyBoard("User 2 Board", "user2-board");
  saveSessionBoards("user-1", [user1Board], user1Board.id);
  saveSessionBoards("user-2", [user2Board], user2Board.id);

  let authListener: AuthListener | null = null;
  let boardsQueries = 0;
  mockSupabase = {
    auth: {
      getUser: async () => ({
        data: { user: { id: "user-1", email: "u1@example.com", user_metadata: {} } },
      }),
      onAuthStateChange: (cb: AuthListener) => {
        authListener = cb;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    from: (table: string) => ({
      select: () => ({
        order: async () => {
          if (table === "boards") boardsQueries += 1;
          return { data: [], error: null };
        },
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
          order: async () => ({ data: [], error: null }),
        }),
      }),
    }),
  };

  useStudioStore.setState({
    user: null,
    boards: [emptyBoard("Initial", "initial-board")],
    activeBoardId: "initial-board",
    workspaceView: "studio",
    filesHydrated: false,
    hydrateLocalFiles: async () => {},
    hydrateRemoteBookmarks: async () => {},
    hydrateRepertoire: async () => {},
    hydrateMistakeExercises: async () => {},
  });

  render(<StudioShell />);

  await act(async () => {
    await new Promise((r) => setTimeout(r, 30));
  });

  assert.equal(useStudioStore.getState().user?.id, "user-1");
  assert.equal(useStudioStore.getState().activeBoardId, user1Board.id);
  assert.equal(boardsQueries, 1);

  // User navigates to Live in this tab, while another tab writes a new session snapshot.
  await act(async () => {
    useStudioStore.getState().setWorkspaceView("live");
  });
  assert.equal(useStudioStore.getState().workspaceView, "live");
  saveSessionBoards("user-1", [otherTabBoard], otherTabBoard.id);

  // Supabase fires cross-tab SIGNED_IN / TOKEN_REFRESHED for the same user (even with updated metadata).
  assert.ok(authListener, "auth listener registered");
  await act(async () => {
    authListener!("SIGNED_IN", {
      user: { id: "user-1", email: "u1@example.com", user_metadata: { display_name: "GM" } },
    });
    await new Promise((r) => setTimeout(r, 30));
  });

  assert.equal(useStudioStore.getState().workspaceView, "live", "tab stays on Live");
  assert.equal(useStudioStore.getState().activeBoardId, user1Board.id, "activeBoardId preserved");
  assert.deepEqual(
    useStudioStore.getState().boards.map((b) => b.id),
    [user1Board.id],
    "boards not replaced by other tab snapshot",
  );
  assert.equal(boardsQueries, 1, "did not re-fetch remote boards for same user");

  // Switching to a different user still re-hydrates that user's boards.
  await act(async () => {
    authListener!("SIGNED_IN", {
      user: { id: "user-2", email: "u2@example.com", user_metadata: {} },
    });
    await new Promise((r) => setTimeout(r, 30));
  });

  assert.equal(useStudioStore.getState().user?.id, "user-2");
  assert.equal(useStudioStore.getState().activeBoardId, user2Board.id);
  assert.equal(boardsQueries, 2, "re-fetched remote boards for new user");
});
