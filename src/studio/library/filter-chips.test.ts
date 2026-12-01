import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LIBRARY_FILTERS, type LibrarySourceCapabilities } from "@/src/lib/library/types";
import {
  buildFilterChips,
  chipRemovalPatch,
  countAdvancedFilters,
  formatGameCount,
  type ChipSource,
} from "./filter-chips";

const FULL: LibrarySourceCapabilities = {
  textSearch: "full", color: "full", result: "full", annotations: "full", position: "full", player: "full", eloRange: "full", eco: "full", date: "full", sort: "full", maxResults: null,
};
const sources: ChipSource[] = [
  { id: "my-games", label: "My Games", capabilities: FULL },
  { id: "masters", label: "Masters (Lichess)", capabilities: { ...FULL, textSearch: "partial", color: "none", maxResults: 15 } },
];
const all = { ...DEFAULT_LIBRARY_FILTERS, sources: ["my-games", "masters"] as const };
const f = (patch: object) => ({ ...all, sources: [...all.sources], ...patch });

test("no chips for default filters or when all sources are selected", () => {
  assert.deepEqual(buildFilterChips(f({}), sources, "en"), []);
});

test("source chips only when not all sources are selected", () => {
  const chips = buildFilterChips(f({ sources: ["masters"] }), sources, "en");
  assert.equal(chips.length, 1);
  assert.equal(chips[0].label, "Database: Masters (Lichess)");
  assert.equal(chips[0].removable, false); // last source
});

test("one chip per non-default field, labels localized", () => {
  const chips = buildFilterChips(
    f({ query: " sicilian ", opponent: "Nakamura", color: "white", result: "1-0", annotations: "commented", position: { fen: "8/8/8/8/8/8/8/8 w - - 0 1" } }),
    sources,
    "pt-br",
  );
  assert.deepEqual(chips.map((c) => c.field), ["query", "opponent", "color", "result", "annotations", "position"]);
  assert.equal(chips[0].label, "Busca: sicilian");
  assert.equal(chips[1].label, "Oponente: Nakamura");
  assert.equal(chips[2].label, "Cor: Brancas");
  assert.equal(chips[4].label, "Anotações: Comentadas");
});

test("removal resets only that field", () => {
  const filters = f({ query: "x", opponent: "y", color: "black", result: "draw", annotations: "annotated", position: { fen: "f" } });
  const chips = buildFilterChips(filters, sources, "en");
  const patches = Object.fromEntries(chips.map((c) => [c.field, chipRemovalPatch(filters, c)]));
  assert.deepEqual(patches.query, { query: "" });
  assert.deepEqual(patches.opponent, { opponent: "" });
  assert.deepEqual(patches.color, { color: "both" });
  assert.deepEqual(patches.result, { result: "all" });
  assert.deepEqual(patches.annotations, { annotations: "all" });
  assert.deepEqual(patches.position, { position: null });
  const src = buildFilterChips(f({ sources: ["my-games", "masters"].slice(0, 1) }), sources, "en")[0];
  assert.deepEqual(chipRemovalPatch(f({}), src), { sources: ["masters"] });
});

test("position chips append the localized side to move when present", () => {
  const board = "8/8/8/8/8/8/8/8";
  const label = (suffix: string, locale: "en" | "pt-br") =>
    buildFilterChips(f({ position: { fen: board + suffix } }), sources, locale)[0].label;
  assert.equal(label(" w - - 0 1", "pt-br"), "Posição: 8/8/8/8/8/8/8/… (Brancas)");
  assert.equal(label(" b - - 0 1", "pt-br"), "Posição: 8/8/8/8/8/8/8/… (Pretas)");
  assert.equal(label(" w - - 0 1", "en"), "Position: 8/8/8/8/8/8/8/… (White)");
  assert.equal(label(" b - - 0 1", "en"), "Position: 8/8/8/8/8/8/8/… (Black)");
  assert.equal(label("", "en"), "Position: 8/8/8/8/8/8/8/…");
});

test("chips name sources that apply the filter only partly or not at all", () => {
  const chips = buildFilterChips(f({ opponent: "a", color: "white", result: "1-0" }), sources, "en");
  assert.deepEqual(chips[0].limitedBy, ["Masters (Lichess)"]); // partial text search
  assert.deepEqual(chips[1].limitedBy, ["Masters (Lichess)"]); // no color
  assert.deepEqual(chips[2].limitedBy, []);
  // an unselected source is not named
  const only = buildFilterChips(f({ sources: ["my-games"], color: "white" }), sources, "en");
  assert.deepEqual(only.find((c) => c.field === "color")?.limitedBy, []);
});

test("advanced count ignores search, sources and sort", () => {
  assert.equal(countAdvancedFilters(f({ query: "x" })), 0);
  assert.equal(countAdvancedFilters(f({ opponent: "a", color: "white", result: "1-0" })), 3);
});

test("game count follows the locale", () => {
  assert.equal(formatGameCount(1234, "pt-br"), "1.234");
  assert.equal(formatGameCount(1234, "en"), "1,234");
});

test("player, Elo, ECO and period chips, with one-sided ranges", () => {
  const chips = buildFilterChips(
    f({ player: " Carlsen ", playerColor: "black", eloMin: 2500, eloMax: 2800, eco: "c65", yearFrom: 2020, yearTo: 2024 }),
    sources,
    "pt-br",
  );
  assert.deepEqual(chips.map((c) => c.field), ["player", "elo", "eco", "period"]);
  assert.deepEqual(chips.map((c) => c.label), ["Jogador: Carlsen (Pretas)", "Elo 2500–2800", "ECO C65", "2020–2024"]);
  const one = buildFilterChips(f({ eloMin: 2500, yearTo: 2024, player: "Li" }), sources, "en");
  assert.deepEqual(one.map((c) => c.label), ["Player: Li", "Elo ≥ 2500", "≤ 2024"]);
  assert.equal(buildFilterChips(f({ eloMin: 2800, eloMax: 2500 }), sources, "en")[0].label, "Elo 2500–2800");
});

test("new chips are limited by sources that apply them partly; removal resets the field", () => {
  const partial: ChipSource[] = [
    { id: "my-games", label: "My Games", capabilities: FULL },
    { id: "masters", label: "Masters", capabilities: { ...FULL, player: "partial", eloRange: "partial", eco: "partial", date: "partial" } },
  ];
  const filters = f({ player: "x", playerColor: "white", eloMin: 1, eco: "C", yearFrom: 2000 });
  const chips = buildFilterChips(filters, partial, "en");
  assert.ok(chips.every((c) => c.limitedBy.length === 1 && c.limitedBy[0] === "Masters"));
  assert.deepEqual(chipRemovalPatch(filters, chips[0]), { player: "", playerColor: "both" });
  assert.deepEqual(chipRemovalPatch(filters, chips[1]), { eloMin: null, eloMax: null });
  assert.deepEqual(chipRemovalPatch(filters, chips[2]), { eco: "" });
  assert.deepEqual(chipRemovalPatch(filters, chips[3]), { yearFrom: null, yearTo: null });
  assert.equal(countAdvancedFilters(filters), 4);
});

test("players chips build one chip per name and remove individually", () => {
  const partial: ChipSource[] = [
    { id: "my-games", label: "My Games", capabilities: FULL },
    { id: "masters", label: "Masters", capabilities: { ...FULL, player: "partial" } },
  ];
  const filters = f({ players: ["Carlsen, Magnus", "Matsuura, Everaldo"] });
  const chips = buildFilterChips(filters, partial, "pt-br");
  assert.deepEqual(chips.map((c) => c.id), ["players:carlsen, magnus", "players:matsuura, everaldo"]);
  assert.deepEqual(chips.map((c) => c.label), ["Jogador: Carlsen, Magnus", "Jogador: Matsuura, Everaldo"]);
  assert.deepEqual(chips.map((c) => c.limitedBy), [["Masters"], ["Masters"]]);
  assert.deepEqual(chipRemovalPatch(filters, chips[0]), { players: ["Matsuura, Everaldo"] });
  assert.deepEqual(chipRemovalPatch(filters, chips[1]), { players: ["Carlsen, Magnus"] });
});

test("opening chip formats localized label in en and pt-br and removes only opening", () => {
  const filters = f({ opening: { eco: "B12", name: "Caro-Kann Defense: Advance Variation, Van der Wiel Attack" }, eco: "B" });
  const enChips = buildFilterChips(filters, sources, "en");
  const ptChips = buildFilterChips(filters, sources, "pt-br");
  const enOpening = enChips.find((c) => c.field === "opening")!;
  const ptOpening = ptChips.find((c) => c.field === "opening")!;
  assert.equal(enOpening.label, "Opening: B12 Caro-Kann Defense: Advance Variation, Van der Wiel Attack");
  assert.match(ptOpening.label, /^Abertura: B12 /);
  assert.deepEqual(chipRemovalPatch(filters, enOpening), { opening: null });

  const unnamed = buildFilterChips(f({ opening: { eco: "B12", name: null } }), sources, "pt-br");
  assert.equal(unnamed[0].label, "Abertura: B12");
});
