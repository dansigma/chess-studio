import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { useState } from "react";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EMPTY_CATALOG_QUERY, serializeCatalogQuery } from "../catalog-filter";
import { CatalogFilters } from "./CatalogFilters";

before(() => setupDom());
after(async () => {
  await teardownDom();
});
afterEach(cleanup);

function Harness() {
  const [query, setQuery] = useState(EMPTY_CATALOG_QUERY);
  return (
    <>
      <CatalogFilters locale="en" query={query} onChange={setQuery} />
      <output aria-label="Query">{serializeCatalogQuery(query)}</output>
    </>
  );
}

const queryParams = () => new URLSearchParams(screen.getByLabelText("Query").textContent ?? "");

test("SIG-1703: Filtros popover applies on pick, shows the count, and Clear resets only its filters", () => {
  render(<Harness />);
  // Closed: just the button, no count, and no filter groups on the page.
  const trigger = screen.getByRole("button", { name: "Filters" });
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(screen.queryByRole("group", { name: "Filter by color" }), null);
  // Search and the theme chips stay outside, in the one-line toolbar flow.
  assert.equal(screen.getByPlaceholderText("Search courses").tagName, "INPUT");
  assert.ok(screen.getByRole("group", { name: "Filter by theme" }));

  fireEvent.click(trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  const popover = within(screen.getByRole("dialog", { name: "Filters" }));
  fireEvent.click(within(popover.getByRole("group", { name: "Filter by color" })).getByRole("button", { name: "White" }));
  fireEvent.click(within(popover.getByRole("group", { name: "Filter by level" })).getByRole("button", { name: "Beginner" }));
  fireEvent.click(within(popover.getByRole("group", { name: "Language" })).getByRole("button", { name: "English" }));
  fireEvent.click(popover.getByRole("button", { name: "My courses" }));
  // SIG-1796: Saved sits right beside My courses and counts with them.
  const mineChip = popover.getByRole("button", { name: "My courses" });
  const savedChip = popover.getByRole("button", { name: "Saved" });
  assert.ok(
    (mineChip.compareDocumentPosition(savedChip) & 4) !== 0, // DOCUMENT_POSITION_FOLLOWING
    "Saved follows My courses in the popover",
  );
  fireEvent.click(savedChip);

  // Applied immediately, and the trigger now carries the active count.
  const params = queryParams();
  assert.equal(params.get("color"), "white");
  assert.equal(params.get("level"), "beginner");
  assert.equal(params.get("language"), "en");
  assert.equal(params.get("mine"), "1");
  assert.equal(params.get("salvos"), "1");
  assert.ok(screen.getByRole("button", { name: "Filters (5)" }), "trigger shows the count");

  // Clear inside the popover drops only the popover filters.
  fireEvent.click(popover.getByRole("button", { name: "Clear filters" }));
  assert.equal(screen.getByLabelText("Query").textContent, "");
  assert.ok(screen.getByRole("button", { name: "Filters" }), "count goes away with the filters");

  // Escape closes the popover and returns focus to the trigger.
  fireEvent.keyDown(screen.getByRole("dialog", { name: "Filters" }), { key: "Escape" });
  assert.equal(screen.queryByRole("dialog", { name: "Filters" }), null);
  assert.equal(document.activeElement, screen.getByRole("button", { name: "Filters" }));

  // Escape also closes it while focus is still on the trigger (after a click).
  const reopened = screen.getByRole("button", { name: "Filters" });
  fireEvent.click(reopened);
  reopened.focus();
  fireEvent.keyDown(reopened, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog", { name: "Filters" }), null);
});

test("sorting, a pasted position and the theme chips combine outside the popover", async () => {
  render(<Harness />);
  fireEvent.change(screen.getByLabelText("Sort by"), { target: { value: "rated" } });
  fireEvent.click(screen.getByRole("button", { name: "Search by position" }));
  // SIG-1729: the position dialog chunk loads lazily on first open.
  const dialog = within(await screen.findByRole("dialog", { name: "Search by position" }));
  const fen = dialog.getByLabelText("Paste a FEN");
  fireEvent.change(fen, { target: { value: "4k3/8/8/8/8/8/8/4K3 b - - 9 10" } });
  fireEvent.keyDown(fen, { key: "Enter" });
  fireEvent.click(dialog.getByRole("button", { name: "Search this position" }));

  const themes = within(screen.getByRole("group", { name: "Filter by theme" }));
  fireEvent.click(themes.getByRole("button", { name: "Strategy" }));
  const params = queryParams();
  assert.equal(params.get("sort"), "rated");
  assert.equal(params.get("position"), "4k3/8/8/8/8/8/8/4K3 b - -");
  assert.equal(params.get("theme"), "strategy");

  // "Todos" clears the theme selection (and is pressed again once empty).
  fireEvent.click(themes.getByRole("button", { name: "All" }));
  assert.equal(queryParams().get("theme"), null);
  assert.equal(themes.getByRole("button", { name: "All" }).getAttribute("aria-pressed"), "true");
  assert.equal(queryParams().get("sort"), "rated", "other toolbar choices survive");
});
