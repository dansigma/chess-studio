import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { useState } from "react";
import "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { EMPTY_CATALOG_QUERY, serializeCatalogQuery } from "../catalog-filter";
import { CatalogFilters } from "./CatalogFilters";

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

test("language, My courses, sorting and a pasted position combine and reset", () => {
  const view = render(<Harness />);
  fireEvent.click(within(view.getByRole("group", { name: "Language" })).getByRole("button", { name: "English" }));
  fireEvent.click(view.getByRole("button", { name: "My courses" }));
  fireEvent.change(view.getByLabelText("Sort by"), { target: { value: "rated" } });
  fireEvent.click(view.getByRole("button", { name: "Search by position" }));
  const dialog = within(view.getByRole("dialog", { name: "Search by position" }));
  const fen = dialog.getByLabelText("Paste a FEN");
  fireEvent.change(fen, { target: { value: "4k3/8/8/8/8/8/8/4K3 b - - 9 10" } });
  fireEvent.keyDown(fen, { key: "Enter" });
  fireEvent.click(dialog.getByRole("button", { name: "Search this position" }));
  const params = new URLSearchParams(view.getByLabelText("Query").textContent);
  assert.equal(params.get("language"), "en");
  assert.equal(params.get("mine"), "1");
  assert.equal(params.get("sort"), "rated");
  assert.equal(params.get("position"), "4k3/8/8/8/8/8/8/4K3 b - -");
  fireEvent.click(view.getByRole("button", { name: "All courses", exact: true }));
  assert.equal(view.getByLabelText("Query").textContent, "");
});
