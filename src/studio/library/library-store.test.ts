import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LIBRARY_FILTERS } from "@/src/lib/library/types";
import { hasActiveFilters, useLibraryStore } from "./library-store";

beforeEach(() => {
  useLibraryStore.setState({ filters: DEFAULT_LIBRARY_FILTERS, selectedKey: null, filtersOpen: false });
});

test("setters update one field each", () => {
  const s = useLibraryStore.getState();
  s.setQuery("carlsen");
  s.setColor("white");
  s.setResult("1-0");
  s.setSort({ key: "white", direction: "asc" });
  const f = useLibraryStore.getState().filters;
  assert.equal(f.query, "carlsen");
  assert.equal(f.color, "white");
  assert.equal(f.result, "1-0");
  assert.deepEqual(f.sort, { key: "white", direction: "asc" });
  assert.equal(f.opponent, "");
});

test("resetFilters clears narrowing filters but keeps sources and sort", () => {
  const s = useLibraryStore.getState();
  s.setSources(["masters"]);
  s.setSort({ key: "eco", direction: "desc" });
  s.setQuery("x");
  s.setPosition({ fen: "8/8/8/8/8/8/8/8 w - - 0 1" });
  assert.ok(hasActiveFilters(useLibraryStore.getState().filters));
  useLibraryStore.getState().resetFilters();
  const f = useLibraryStore.getState().filters;
  assert.equal(f.query, "");
  assert.equal(f.position, null);
  assert.deepEqual(f.sources, ["masters"]);
  assert.equal(f.sort.key, "eco");
  assert.equal(hasActiveFilters(f), false);
});

test("selection and popover state are independent of filters", () => {
  const before = useLibraryStore.getState().filters;
  useLibraryStore.getState().selectGame("my-games:1");
  useLibraryStore.getState().setFiltersOpen(true);
  const s = useLibraryStore.getState();
  assert.equal(s.selectedKey, "my-games:1");
  assert.equal(s.filtersOpen, true);
  assert.equal(s.filters, before);
});

test("new filters set, count as active and reset", () => {
  const s = useLibraryStore.getState();
  s.setPlayer("Carlsen");
  s.setPlayerColor("black");
  s.setEloRange(2500, null);
  s.setEco("C6");
  s.setYearRange(null, 2024);
  const f = useLibraryStore.getState().filters;
  assert.deepEqual([f.player, f.playerColor, f.eloMin, f.eloMax, f.eco, f.yearFrom, f.yearTo], ["Carlsen", "black", 2500, null, "C6", null, 2024]);
  assert.ok(hasActiveFilters(f));
  for (const patch of [{ player: "x" }, { eloMax: 1 }, { eco: "B" }, { yearFrom: 1 }]) {
    assert.ok(hasActiveFilters({ ...DEFAULT_LIBRARY_FILTERS, ...patch }));
  }
  useLibraryStore.getState().resetFilters();
  assert.equal(hasActiveFilters(useLibraryStore.getState().filters), false);
});

test("addPlayer deduplicates case-insensitively and ignores blanks", () => {
  const s = useLibraryStore.getState();
  s.addPlayer("  ");
  s.addPlayer(" Matsuura, Everaldo ");
  s.addPlayer("matsuura, everaldo");
  s.addPlayer("Marra, Eduardo");
  const f = useLibraryStore.getState().filters;
  assert.deepEqual(f.players, ["Matsuura, Everaldo", "Marra, Eduardo"]);
  assert.ok(hasActiveFilters(f));
  useLibraryStore.getState().resetFilters();
  assert.deepEqual(useLibraryStore.getState().filters.players, []);
  assert.equal(hasActiveFilters(useLibraryStore.getState().filters), false);
});
