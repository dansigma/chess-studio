import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EMPTY_CATALOG_QUERY,
  activeCatalogFilterCount,
  clearCatalogPopoverFilters,
  filterCatalog,
  isCatalogQueryEmpty,
  parseCatalogQuery,
  serializeCatalogQuery,
} from "./catalog-filter.ts";
import { fenKey, START_FEN } from "../chess/tree.ts";
import type { CatalogCourse } from "./types.ts";

function c(id: string, o: Partial<CatalogCourse>): CatalogCourse {
  return {
    id,
    slug: id,
    title: id,
    summary: "<p>text</p>",
    theme: "openings",
    color: "white",
    accessTier: "free",
    priceCents: null,
    level: "beginner",
    eloMin: null,
    eloMax: null,
    language: "pt-br",
    durationMinutes: null,
    chapterCount: 1,
    moveCount: 1,
    variationIds: [],
    variationTitles: {},
    ...o,
  };
}

const list = [
  c("a", { title: "Defesa Siciliana", color: "black", level: "intermediate", authorName: "João Silva" }),
  c("b", { title: "Finais de Torre", theme: "endgames", level: "advanced", summary: "<p>Técnica de <b>ação</b></p>" }),
  c("c", { title: "Italiana", color: "black", level: "beginner" }),
];
const ids = (xs: CatalogCourse[]) => xs.map((x) => x.id);
const q = (o: Partial<typeof EMPTY_CATALOG_QUERY>) => ({ ...EMPTY_CATALOG_QUERY, ...o });

describe("filterCatalog", () => {
  it("returns everything for an empty query", () => {
    assert.deepEqual(ids(filterCatalog(list, EMPTY_CATALOG_QUERY)), ["a", "b", "c"]);
  });
  it("filters each group", () => {
    assert.deepEqual(ids(filterCatalog(list, q({ colors: ["black"] }))), ["a", "c"]);
    assert.deepEqual(ids(filterCatalog(list, q({ levels: ["advanced"] }))), ["b"]);
    assert.deepEqual(ids(filterCatalog(list, q({ themes: ["endgames"] }))), ["b"]);
  });
  it("ORs within a group and ANDs across groups", () => {
    assert.deepEqual(ids(filterCatalog(list, q({ levels: ["beginner", "intermediate"] }))), ["a", "c"]);
    assert.deepEqual(ids(filterCatalog(list, q({ colors: ["black"], levels: ["beginner"] }))), ["c"]);
  });
  it("searches title, description and author ignoring case and accents", () => {
    assert.deepEqual(ids(filterCatalog(list, q({ q: "SICILIANA" }))), ["a"]);
    assert.deepEqual(ids(filterCatalog(list, q({ q: "acao" }))), ["b"]);
    assert.deepEqual(ids(filterCatalog(list, q({ q: "joao" }))), ["a"]);
  });
  it("combines search with pills and can match nothing", () => {
    assert.deepEqual(ids(filterCatalog(list, q({ q: "italiana", colors: ["white"] }))), []);
  });
  it("SIG-1796: Saved filter composes with search, pills, mine and requires the saved set", () => {
    assert.deepEqual(ids(filterCatalog(list, q({ saved: true }), { savedIds: new Set(["a", "c"]) })), ["a", "c"]);
    // Saved AND mine: a started-but-unsaved course (b) and a saved-but-unstarted one drop out.
    assert.deepEqual(
      ids(filterCatalog(list, q({ saved: true, mine: true }), { savedIds: new Set(["a", "b"]), started: new Set(["b", "c"]) })),
      ["b"],
    );
    assert.deepEqual(
      ids(filterCatalog(list, q({ saved: true, colors: ["black"] }), { savedIds: new Set(["a", "b", "c"]) })),
      ["a", "c"],
    );
    // No saved set resolved yet → nothing matches (the view gates on savedReady too).
    assert.deepEqual(ids(filterCatalog(list, q({ saved: true }))), []);
    // Ids of courses no longer in the catalog simply match nothing.
    assert.deepEqual(ids(filterCatalog(list, q({ saved: true }), { savedIds: new Set(["gone"]) })), []);
  });
  it("combines language, started courses, position, author and pills", () => {
    const courses = [c("d", { language: "en", color: "black", authorName: "João" }), ...list];
    const query = q({ q: "joao", colors: ["black"], languages: ["en"], mine: true, position: fenKey(START_FEN) });
    assert.deepEqual(ids(filterCatalog(courses, query, {
      started: new Set(["a", "d"]), matches: new Set(["a", "d"]),
    })), ["d"]);
    assert.deepEqual(ids(filterCatalog(courses, query, {
      started: new Set(["a"]), matches: new Set(["d"]),
    })), []);
    assert.deepEqual(ids(filterCatalog(courses, query, { started: new Set(["d"]) })), []);
  });

  it("sorts by publication date, enrollment count or rating with stable tie-breaks", () => {
    const courses = [
      c("older", { publishedAt: "2026-01-01", enrollmentCount: 20, rating: { average: 5, count: 1 } }),
      c("newer", { publishedAt: "2026-02-01", enrollmentCount: 20, rating: { average: 4, count: 30 } }),
      c("rated", { publishedAt: "2025-01-01", enrollmentCount: 1, rating: { average: 5, count: 2 } }),
      c("unrated", { publishedAt: "2026-03-01" }),
    ];
    assert.deepEqual(ids(filterCatalog(courses, q({ sort: "new" }))), ["unrated", "newer", "older", "rated"]);
    assert.deepEqual(ids(filterCatalog(courses, q({ sort: "popular" }))), ["newer", "older", "rated", "unrated"]);
    assert.deepEqual(ids(filterCatalog(courses, q({ sort: "rated" }))), ["rated", "older", "newer", "unrated"]);
    assert.deepEqual(ids(courses), ["older", "newer", "rated", "unrated"]);
  });

});

describe("catalog query URL", () => {
  it("round-trips", () => {
    const query = q({
      q: "são",
      colors: ["black" as const],
      levels: ["beginner" as const, "advanced" as const],
      themes: ["tactics"],
      languages: ["en", "pt-br"],
      mine: true,
      saved: true,
      position: fenKey(START_FEN),
      sort: "popular",
    });
    assert.deepEqual(parseCatalogQuery(new URLSearchParams(serializeCatalogQuery(query))), query);
  });
  it("serializes empty to an empty string", () => {
    assert.equal(serializeCatalogQuery(EMPTY_CATALOG_QUERY), "");
    assert.equal(serializeCatalogQuery(q({ q: "  " })), "");
  });
  it("drops unknown and duplicate values", () => {
    const parsed = parseCatalogQuery(new URLSearchParams("color=red,black,black&level=x&theme=,endgames&language=en,xx,en&sort=bogus&mine=no&position=garbage"));
    assert.deepEqual(parsed, q({ colors: ["black"], themes: ["endgames"], languages: ["en"] }));
  });
  it("detects empty queries", () => {
    assert.equal(isCatalogQueryEmpty(q({ q: " " })), true);
    assert.equal(isCatalogQueryEmpty(q({ themes: ["openings"] })), false);
    assert.equal(isCatalogQueryEmpty(q({ saved: true })), false);
  });
  it("SIG-1796: serializes saved as salvos=1 and parses the EN twin too", () => {
    assert.equal(serializeCatalogQuery(q({ saved: true })), "salvos=1");
    assert.equal(parseCatalogQuery(new URLSearchParams("salvos=1")).saved, true);
    assert.equal(parseCatalogQuery(new URLSearchParams("saved=1")).saved, true);
    assert.equal(parseCatalogQuery(new URLSearchParams("salvos=0&saved=1")).saved, false);
    assert.equal(parseCatalogQuery(new URLSearchParams("salvos=yes&saved=0")).saved, false);
  });
  it("SIG-1703: counts only the popover filters and clears only those", () => {
    const query = q({
      q: "siciliana",
      colors: ["black"],
      levels: ["beginner", "advanced"],
      themes: ["tactics"],
      languages: ["en"],
      mine: true,
      saved: true,
      sort: "popular",
    });
    assert.equal(activeCatalogFilterCount(query), 6);
    assert.equal(activeCatalogFilterCount(EMPTY_CATALOG_QUERY), 0);
    assert.deepEqual(clearCatalogPopoverFilters(query), q({ q: "siciliana", themes: ["tactics"], sort: "popular" }));
  });
});
