// SIG-1290: broadcasts list sections, states, retry, load more and click → URL.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { BroadcastListItem, BroadcastListPage } from "../../lib/live/types.ts";

let calls: number[] = [];
let handler: (page: number) => Promise<BroadcastListPage | null> = async () => {
  throw new Error("unset");
};

/** Like the real client: stays pending, resolves `null` when aborted (so it never wedges the shared queue). */
function pendingUntilAbort(signal: AbortSignal): Promise<null> {
  return new Promise((resolve) => signal.addEventListener("abort", () => resolve(null)));
}

class FakeHttpError extends Error {
  constructor(readonly status = 500) {
    super(`HTTP ${status}`);
  }
}
class FakeRateLimited extends FakeHttpError {
  readonly retryAfterMs = 60_000;
  constructor() {
    super(429);
  }
}
mock.module("@/src/lib/live/lichess-broadcast", {
  namedExports: {
    fetchTourPlayers: () => Promise.resolve([]),
    fetchTopBroadcasts: (page: number) => {
      calls.push(page);
      return handler(page);
    },
    LiveRateLimitedError: FakeRateLimited,
    LiveHttpError: FakeHttpError,
    RATE_LIMIT_BACKOFF_MS: 60_000,
    // The round view starts the live manager: a snapshot that never arrives and a stream that idles until aborted.
    fetchRound: (_id: string, signal: AbortSignal) => pendingUntilAbort(signal),
    fetchTour: (_id: string, signal: AbortSignal) => pendingUntilAbort(signal),
    fetchRoundPgn: () => Promise.resolve(null),
    fetchTourPgn: () => Promise.resolve(null),
    streamRound: (_id: string, _on: unknown, signal: AbortSignal) =>
      new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve())),
  },
});

const { LiveView } = await import("./LiveView.tsx");
const { useLiveStore } = await import("./live-store.ts");
const { roundIdForItem, appendUnique } = await import("./use-broadcast-list.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

function item(id: string, extra: Partial<BroadcastListItem> = {}, ongoing = false): BroadcastListItem {
  return {
    tour: {
      id, slug: id, name: `Tour ${id}`, format: "Swiss", timeControl: "90+30", location: "Oslo",
      imageUrl: null, tier: 5, dates: [0, 1], url: "u",
    },
    round: { id: `r-${id}`, slug: "r", name: `Round ${id}`, ongoing, finished: false, startsAt: Date.UTC(2026, 10, 12, 15, 30), url: "u" },
    group: null,
    ...extra,
  };
}
function page(over: Partial<Omit<BroadcastListPage, "past">> & { past?: BroadcastListItem[]; next?: number | null }): BroadcastListPage {
  const next = over.next === undefined ? null : over.next;
  return {
    active: over.active ?? [],
    upcoming: over.upcoming ?? [],
    past: { currentPage: 1, maxPerPage: 20, currentPageResults: over.past ?? [], previousPage: null, nextPage: next },
    nextPage: next,
  };
}

before(() => setupDom());
afterEach(() => {
  cleanup();
  useLiveStore.getState().leaveLive();
});
after(async () => {
  await teardownDom();
});
beforeEach(() => {
  cleanup();
  calls = [];
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL("http://localhost/studio?view=live");
  act(() => {
    useStudioStore.setState({ workspaceView: "live", settings: { ...DEFAULT_SETTINGS, locale: "en" } });
  });
});

test("roundIdForItem prefers roundToLink, then round, else null", () => {
  const link = { ...item("a").round!, id: "link" };
  assert.equal(roundIdForItem(item("a", { roundToLink: link })), "link");
  assert.equal(roundIdForItem(item("a")), "r-a");
  assert.equal(roundIdForItem(item("a", { round: null })), null);
});

test("appendUnique skips tours already listed", () => {
  assert.deepEqual(appendUnique([item("a")], [item("a"), item("b")]).map((i) => i.tour.id), ["a", "b"]);
});

test("renders sections in API order; live dot only when ongoing; click sets the URL; Back returns", async () => {
  handler = async () =>
    page({
      active: [item("z", {}, true), item("a", {}, false)],
      upcoming: [item("u")],
      past: [item("p", { roundToLink: { ...item("p").round!, id: "linked" } })],
    });
  render(<LiveView />);
  await screen.findByText("Tour z");
  const names = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  assert.deepEqual(names, ["Live now", "Upcoming", "Finished"]);
  const active = screen.getByRole("region", { name: "Live now" });
  const order = Array.from(active.querySelectorAll("li")).map((li) => li.textContent);
  assert.match(order[0]!, /Tour z.*Live/u);
  assert.doesNotMatch(order[1]!, /Live/u);
  assert.match(order[1]!, /Round a · Nov 12/u);
  assert.ok(screen.getByText("Powered by Lichess").closest("a")!.getAttribute("href") === "https://lichess.org/broadcast");

  fireEvent.click(screen.getByText("Tour p"));
  assert.equal(window.location.search, "?view=live&live=linked");
  assert.ok(await screen.findByLabelText("Loading round"));
  assert.ok(screen.getByRole("button", { name: "Back to broadcasts" }));
  // happy-dom does not walk session history: emulate the browser Back (previous entry + popstate).
  window.history.back = () => {
    window.history.replaceState(null, "", "/studio?view=live");
    window.dispatchEvent(new window.Event("popstate"));
  };
  fireEvent.click(screen.getByRole("button", { name: "Back to broadcasts" }));
  await waitFor(() => assert.ok(screen.getByText("Tour z")));
});

test("shows the empty state and the error state with retry", async () => {
  handler = async () => {
    throw new Error("boom");
  };
  render(<LiveView />);
  const retry = await screen.findByRole("button", { name: "Try again" });
  handler = async () => page({});
  fireEvent.click(retry);
  await screen.findByText("No broadcasts are live right now.");
  assert.equal(calls.length, 2);
});

test("Load more appends only past items and hides the button when nextPage is null", async () => {
  handler = async (n) =>
    n === 1
      ? page({ past: [item("p1")], next: 2, active: [item("a1", {}, true)] })
      : { ...page({ past: [item("p2")], next: null }), active: [], upcoming: [] };
  render(<LiveView />);
  await screen.findByText("Tour p1");
  fireEvent.click(screen.getByRole("button", { name: "Load more" }));
  await screen.findByText("Tour p2");
  assert.deepEqual(calls, [1, 2]);
  assert.ok(screen.getByText("Tour a1"));
  assert.equal(screen.queryByRole("button", { name: "Load more" }), null);
});

test("SIG-1407: search filters by tournament/round name, filter chips switch sections, empty state, and no-round badge", async () => {
  handler = async () =>
    page({
      active: [item("alpha", { tour: { ...item("alpha").tour, name: "Tata Steel Masters" }, round: { ...item("alpha").round!, name: "Round 5" } }, true)],
      upcoming: [
        item("beta", { tour: { ...item("beta").tour, name: "Norway Chess" }, round: null }),
        item("gamma", { tour: { ...item("gamma").tour, name: "Grand Swiss" }, round: { ...item("gamma").round!, name: "Round 1" } }),
      ],
      past: [item("delta", { tour: { ...item("delta").tour, name: "Candidates" }, round: { ...item("delta").round!, name: "Final Tiebreak" } })],
      next: 2,
    });
  render(<LiveView />);
  await screen.findByText("Tata Steel Masters");

  // Cards without a round show a muted "No rounds yet" badge and are not buttons.
  const noRoundCard = screen.getByText("Norway Chess").closest("[class*='rounded-lg']")!;
  assert.equal(noRoundCard.tagName, "DIV");
  assert.ok(noRoundCard.textContent!.includes("No rounds yet"));

  // Quick filter chips: All (default), Live, Upcoming, Past.
  const allChip = screen.getByRole("button", { name: "All" });
  const liveChip = screen.getByRole("button", { name: "Live" });
  const upcomingChip = screen.getByRole("button", { name: "Upcoming" });
  const pastChip = screen.getByRole("button", { name: "Past" });
  assert.equal(allChip.getAttribute("aria-pressed"), "true");

  fireEvent.click(liveChip);
  assert.equal(liveChip.getAttribute("aria-pressed"), "true");
  assert.ok(screen.getByText("Tata Steel Masters"));
  assert.equal(screen.queryByText("Norway Chess"), null);
  assert.equal(screen.queryByText("Candidates"), null);
  assert.equal(screen.queryByRole("button", { name: "Load more" }), null);

  fireEvent.click(upcomingChip);
  assert.ok(screen.getByText("Norway Chess"));
  assert.ok(screen.getByText("Grand Swiss"));
  assert.equal(screen.queryByText("Tata Steel Masters"), null);

  fireEvent.click(pastChip);
  assert.ok(screen.getByText("Candidates"));
  assert.ok(screen.getByRole("button", { name: "Load more" }));
  assert.equal(screen.queryByText("Tata Steel Masters"), null);

  fireEvent.click(allChip);

  // Search by tournament name and round name.
  const search = screen.getByRole("textbox", { name: "Search broadcasts" }) as HTMLInputElement;
  fireEvent.change(search, { target: { value: "tiebreak" } });
  assert.ok(screen.getByText("Candidates"));
  assert.equal(screen.queryByText("Tata Steel Masters"), null);

  fireEvent.change(search, { target: { value: "norway" } });
  assert.ok(screen.getByText("Norway Chess"));
  assert.equal(screen.queryByText("Candidates"), null);

  // Empty filtered state.
  fireEvent.change(search, { target: { value: "nonexistent" } });
  assert.ok(screen.getByText("No broadcasts match your filter."));

  // Escape clears search.
  fireEvent.keyDown(search, { key: "Escape" });
  assert.equal(search.value, "");
  assert.ok(screen.getByText("Tata Steel Masters"));
});

// SIG-1726: covers live on image.lichess.org, which COEP `require-corp`
// blocks cross-origin, so they must load through the same-origin proxy.
test("SIG-1726: a Lichess cover renders through the same-origin image proxy, never cross-origin", async () => {
  const cover =
    "https://image.lichess.org/display?fmt=webp&h=400&op=thumbnail&path=wWyTgO4wWJRR.webp&w=800&sig=5cce9d6c";
  handler = async () =>
    page({ active: [item("covered", { tour: { ...item("covered").tour, imageUrl: cover } }, true)] });
  render(<LiveView />);
  const img = await screen.findByRole("img", { name: "Tour covered cover" });
  assert.equal(img.getAttribute("src"), `/api/live/image?url=${encodeURIComponent(cover)}`);
});

test("SIG-1726: a non-Lichess cover URL renders the placeholder, not a cross-origin img", async () => {
  handler = async () =>
    page({ active: [item("foreign", { tour: { ...item("foreign").tour, imageUrl: "https://evil.example/x.webp" } }, true)] });
  render(<LiveView />);
  await screen.findByText("Tour foreign");
  assert.equal(screen.queryByRole("img"), null);
});

test("SIG-1726: a failed cover load falls back to the placeholder instead of broken alt text", async () => {
  const cover = "https://image.lichess.org/display?path=broken.webp&sig=x";
  handler = async () =>
    page({ active: [item("broken", { tour: { ...item("broken").tour, imageUrl: cover } }, true)] });
  render(<LiveView />);
  const img = await screen.findByRole("img", { name: "Tour broken cover" });
  fireEvent.error(img);
  assert.equal(screen.queryByRole("img"), null);
  assert.ok(screen.getByText("Tour broken"));
});
