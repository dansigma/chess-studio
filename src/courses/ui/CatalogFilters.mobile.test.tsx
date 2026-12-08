// SIG-1703: on phones the Filtros popover becomes a bottom sheet.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { useState } from "react";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { EMPTY_CATALOG_QUERY, serializeCatalogQuery } from "../catalog-filter";
import { CatalogFilters } from "./CatalogFilters";

before(() => setupDom({ matchMediaMatches: true }));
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

test("SIG-1703: filters open as a sheet on mobile and apply from there", () => {
  // useIsMobile reads window.matchMedia (the dom fake only overrides the
  // global), so stub the window one for this render.
  const original = window.matchMedia;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
  try {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const sheet = document.querySelector("[data-mobile-menu-sheet]");
    assert.ok(sheet, "mobile opens the bottom sheet, not the desktop popover");
    assert.equal(document.querySelector("[data-catalog-filters-popover]"), null);
    const withinSheet = within(sheet as HTMLElement);
    fireEvent.click(withinSheet.getByRole("button", { name: "Black" }));
    assert.equal(new URLSearchParams(screen.getByLabelText("Query").textContent ?? "").get("color"), "black");
    assert.ok(screen.getByRole("button", { name: "Filters (1)" }), "trigger shows the count");
    fireEvent.click(withinSheet.getByRole("button", { name: "Clear filters" }));
    assert.equal(screen.getByLabelText("Query").textContent, "");
  } finally {
    cleanup();
    Object.defineProperty(window, "matchMedia", { configurable: true, value: original });
  }
});
