import assert from "node:assert/strict";
import { after, afterEach, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { importPgn } from "@/src/chess/pgn";
import { emptyBoard, useStudioStore } from "@/src/store/studio-store";
import { SharedLinksDialog } from "./SharedLinksDialog";
import { shareActiveBoardLink } from "./shared-board-actions";

beforeEach(() => {
  setupDom().happyDOM.setURL("http://localhost:3000/studio");
  const board = {
    ...emptyBoard("Opening prep"),
    tree: importPgn("{Prep notes} 1. e4 $1 {Control the centre} *").tree,
    orientation: "black" as const,
  };
  useStudioStore.setState((state) => ({
    boards: [board],
    activeBoardId: board.id,
    settings: { ...state.settings, locale: "en" },
    user: { id: "owner", email: null },
    statusMessage: null,
    sharedLinksDialog: null,
  }));
});

afterEach(() => {
  cleanup();
  mock.restoreAll();
});

after(teardownDom);

test("creates a snapshot from the active board, copies the URL and shows the expiry toast", async () => {
  const writeText = mock.method(navigator.clipboard, "writeText", async () => {});
  const fetch = mock.method(globalThis, "fetch", async () =>
    Response.json({ token: "a".repeat(64) }, { status: 201 }));

  await shareActiveBoardLink();

  assert.equal(fetch.mock.calls[0].arguments[0], "/api/shared-boards");
  const request = fetch.mock.calls[0].arguments[1];
  assert.ok(request);
  assert.equal(request.method, "POST");
  const { title, pgn, orientation } = JSON.parse(String(request.body));
  assert.equal(title, "Opening prep");
  assert.equal(orientation, "black");
  assert.match(pgn, /\{Prep notes\} 1\. e4 \$1 \{Control the centre\}/);
  assert.equal(writeText.mock.calls[0].arguments[0], `http://localhost:3000/shared/${"a".repeat(64)}`);
  assert.equal(useStudioStore.getState().statusMessage, "Link copied · valid for 90 days");
});

test("guests receive the sign-in hint without calling the API", async () => {
  const fetch = mock.method(globalThis, "fetch");
  useStudioStore.setState({ user: null });
  await shareActiveBoardLink();
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(useStudioStore.getState().statusMessage, "Sign in to sync your boards, files and repertoires.");
});

for (const [status, message] of [
  [409, "You have reached the limit of 50 active links. Revoke a link to share again."],
  [413, "This board is too large to share by link."],
] as const) {
  test(`shows the share error for HTTP ${status}`, async () => {
    mock.method(globalThis, "fetch", async () => new Response(null, { status }));
    await shareActiveBoardLink();
    assert.equal(useStudioStore.getState().statusMessage, message);
  });
}

test("lists a link with its expiry and removes it after revocation", async () => {
  const fetch = mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) =>
    init.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json({
      links: [{ id: "link-id", title: "Opening prep", expiresAt: "2026-12-01T12:00:00Z" }],
    }));
  useStudioStore.setState({ sharedLinksDialog: { kind: "list" } });
  render(<SharedLinksDialog />);

  const dialog = screen.getByRole("dialog", { name: "Shared links" });
  const row = await within(dialog).findByRole("listitem");
  assert.match(row.textContent ?? "", /Opening prep.*Expires on/);
  assert.equal(row.querySelector("time")?.dateTime, "2026-12-01T12:00:00Z");
  fireEvent.click(within(row).getByRole("button", { name: "Revoke" }));
  await within(dialog).findByText("You have no active shared links.");
  assert.deepEqual(fetch.mock.calls[1].arguments, ["/api/shared-boards/link-id", { method: "DELETE" }]);
});
