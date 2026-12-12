// SIG-1356: pure catalog search + pill filters, and their URL encoding.
import { courseSummaryText } from "./description.ts";
import { COURSE_LANGUAGES, COURSE_LEVELS } from "./catalog-fields.ts";
import type { CatalogCourse, CourseColor, CourseLanguage, CourseLevel, CourseTheme } from "./types.ts";

import { catalogPositionKey } from "./catalog-position.ts";

export const CATALOG_SORTS = ["new", "popular", "rated"] as const;
export type CatalogSort = (typeof CATALOG_SORTS)[number];

export type CatalogQuery = {
  q: string;
  colors: CourseColor[];
  levels: CourseLevel[];
  themes: CourseTheme[];
  languages: CourseLanguage[];
  mine: boolean;
  saved: boolean;
  position: string | null;
  sort: CatalogSort;
};

export const EMPTY_CATALOG_QUERY: CatalogQuery = {
  q: "", colors: [], levels: [], themes: [], languages: [], mine: false, saved: false, position: null, sort: "new",
};

const COLORS: readonly CourseColor[] = ["white", "black"];
const THEMES: readonly CourseTheme[] = ["openings", "strategy", "tactics", "endgames"];

/** Lowercase and strip accents so "tatica" matches "Tática". */
export function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/**
 * SIG-1703: filters living behind the "Filtros (N)" popover/sheet (color,
 * level, language, Meus cursos). SIG-1796 adds Salvos/Saved next to Meus
 * cursos, counted and cleared with them. Search, theme chips, position and
 * sort stay in the toolbar itself and are not counted here.
 */
export function activeCatalogFilterCount(query: CatalogQuery): number {
  return query.colors.length + query.levels.length + query.languages.length
    + (query.mine ? 1 : 0) + (query.saved ? 1 : 0);
}

/** SIG-1703: clear only the popover filters, keeping search/theme/position/sort. */
export function clearCatalogPopoverFilters(query: CatalogQuery): CatalogQuery {
  return { ...query, colors: [], levels: [], languages: [], mine: false, saved: false };
}

export function isCatalogQueryEmpty(query: CatalogQuery): boolean {
  return normalizeSearch(query.q) === "" && !query.colors.length && !query.levels.length && !query.themes.length
    && !query.languages.length && !query.mine && !query.saved && !query.position && query.sort === "new";
}

export function filterCatalog(
  courses: CatalogCourse[],
  query: CatalogQuery,
  { started, matches, savedIds }: { started?: ReadonlySet<string>; matches?: ReadonlySet<string>; savedIds?: ReadonlySet<string> } = {},
): CatalogCourse[] {
  const needle = normalizeSearch(query.q);
  return courses.filter((course) => {
    if (query.colors.length && !query.colors.includes(course.color)) return false;
    if (query.levels.length && !query.levels.includes(course.level)) return false;
    if (query.themes.length && !query.themes.includes(course.theme)) return false;
    if (query.languages.length && !query.languages.includes(course.language)) return false;
    if (query.mine && !started?.has(course.id)) return false;
    // SIG-1796: Saved composes with every other filter; ids of courses that
    // left the catalog (unpublished/removed) simply never match a row here.
    if (query.saved && !savedIds?.has(course.id)) return false;
    if (query.position && !matches?.has(course.id)) return false;
    if (!needle) return true;
    const haystack = normalizeSearch(
      [course.title, courseSummaryText(course.summary), course.authorName ?? ""].join(" "),
    );
    return haystack.includes(needle);
  }).sort((a, b) => {
    if (query.sort === "popular") {
      const byCount = (b.enrollmentCount ?? 0) - (a.enrollmentCount ?? 0);
      if (byCount) return byCount;
    }
    if (query.sort === "rated") {
      const byRating = (b.rating?.average ?? 0) - (a.rating?.average ?? 0);
      if (byRating) return byRating;
      const byCount = (b.rating?.count ?? 0) - (a.rating?.count ?? 0);
      if (byCount) return byCount;
    }
    return (Date.parse(b.publishedAt ?? "") || 0) - (Date.parse(a.publishedAt ?? "") || 0);
  });
}

function pick<T extends string>(raw: string | null, allowed: readonly T[]): T[] {
  if (!raw) return [];
  const out: T[] = [];
  for (const part of raw.split(",")) {
    const match = allowed.find((item) => item === part.trim());
    if (match && !out.includes(match)) out.push(match);
  }
  return out;
}

/** Defensive parse: unknown values are dropped. */
export function parseCatalogQuery(params: { get(name: string): string | null }): CatalogQuery {
  return {
    q: (params.get("q") ?? "").slice(0, 200),
    colors: pick(params.get("color"), COLORS),
    levels: pick(params.get("level"), COURSE_LEVELS),
    themes: pick(params.get("theme"), THEMES),
    languages: pick(params.get("language"), COURSE_LANGUAGES),
    mine: params.get("mine") === "1",
    // SIG-1796: canonical PT param `salvos`; the EN twin parses too.
    saved: params.get("salvos") === "1" || params.get("saved") === "1",
    position: catalogPositionKey(params.get("position") ?? ""),
    sort: CATALOG_SORTS.find((sort) => sort === params.get("sort")) ?? "new",
  };
}

/** Query string without the leading "?" (empty when nothing is set). */
export function serializeCatalogQuery(query: CatalogQuery): string {
  const params = new URLSearchParams();
  if (query.q.trim()) params.set("q", query.q);
  if (query.colors.length) params.set("color", query.colors.join(","));
  if (query.levels.length) params.set("level", query.levels.join(","));
  if (query.themes.length) params.set("theme", query.themes.join(","));
  if (query.languages.length) params.set("language", query.languages.join(","));
  if (query.mine) params.set("mine", "1");
  if (query.saved) params.set("salvos", "1");
  if (query.position) params.set("position", query.position);
  if (query.sort !== "new") params.set("sort", query.sort);
  return params.toString();
}
