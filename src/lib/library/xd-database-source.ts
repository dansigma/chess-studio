import { DEFAULT_POSITION } from "chess.js";
import { DEFAULT_SITE_LOCALE, isSiteLocale } from "../../i18n/locale.ts";
import { tPanels } from "../../i18n/studio-panel-strings.ts";
import { loadCatalog, type CatalogLine } from "../openings-catalog.ts";
import {
  fetchXdDatabase, loadXdGamePgn, XD_DATABASE_SOURCE, xdGameDate,
  type XdGameHeader, type XdGamePage,
} from "../xd-database/client.ts";
import { matchesEco, matchesOpening, matchesPlayers } from "./filters.ts";
import { compareLibraryItems } from "./sort.ts";
import type { LibraryGameItem, LibrarySourceAdapter } from "./types.ts";

/** Server pages read per `list` call while client-side filters keep emptying them. */
const MAX_FILTERED_PAGES = 8;

let openingRoots: Promise<ReadonlyMap<string, CatalogLine> | undefined> | undefined;

function loadOpeningRoots() {
  return (openingRoots ??= loadCatalog().then((entries) => {
    const roots = new Map<string, CatalogLine>();
    for (const entry of entries) {
      const current = roots.get(entry.eco);
      const order = current
        ? entry.uci.length - current.uci.length
          || entry.name.length - current.name.length
          || entry.name.localeCompare(current.name, "en")
        : -1;
      if (order < 0) roots.set(entry.eco, entry);
    }
    return roots;
  }).catch(() => {
    // Keep the game list usable if the catalog chunk fails to load.
    openingRoots = undefined;
    return undefined;
  }));
}

function gameEco(game: XdGameHeader): string | null {
  if (game.openingEco) return game.openingEco;
  const raw = game.eco?.trim().toUpperCase();
  if (!raw || raw === "?") return null;
  return raw.match(/^([A-E]\d{2})[A-Z]?\d?$/)?.[1] ?? raw;
}

function mapGame(game: XdGameHeader, roots: ReadonlyMap<string, CatalogLine> | undefined): LibraryGameItem {
  const eco = gameEco(game);
  return {
    key: `${XD_DATABASE_SOURCE}:${game.id}`,
    sourceId: XD_DATABASE_SOURCE,
    gameId: String(game.id),
    white: game.white,
    whiteElo: game.whiteElo,
    black: game.black,
    blackElo: game.blackElo,
    result: game.result,
    eco,
    opening: game.openingName || roots?.get(eco ?? "")?.name || null,
    plyCount: null,
    event: game.event,
    date: xdGameDate(game.date),
  };
}

export function createXdDatabaseSource(fetchImpl?: typeof fetch): LibrarySourceAdapter {
  return {
    id: XD_DATABASE_SOURCE,
    label(locale) {
      return tPanels(isSiteLocale(locale) ? locale : DEFAULT_SITE_LOCALE, "explorer.source.xadrez-digital");
    },
    capabilities: () => ({
      textSearch: "partial", opponent: "none", color: "none", result: "full", annotations: "none",
      position: "full", player: "full", eloRange: "full", eco: "full",
      date: "full", sort: "partial", maxResults: null,
    }),
    async list(filters, cursor, limit, signal) {
      const baseParams = new URLSearchParams({ fen: filters.position?.fen ?? DEFAULT_POSITION });
      const player = filters.player.trim();
      // One name goes to the server (the explicit player filter takes precedence
      // over the search box); names added from the summary are matched here on
      // the games the server returns.
      const playerQuery = player || filters.query.trim() || filters.players[0]?.trim() || "";
      if (playerQuery.length > 120) return { items: [], nextCursor: null, total: null };
      if (playerQuery) baseParams.set("playerQuery", playerQuery);
      if (player && filters.playerColor !== "both") baseParams.set("color", filters.playerColor);
      if (filters.result !== "all") baseParams.set("result", filters.result === "draw" ? "1/2-1/2" : filters.result);
      for (const [name, value] of [
        ["minRating", filters.eloMin], ["maxRating", filters.eloMax],
        ["minYear", filters.yearFrom], ["maxYear", filters.yearTo],
      ] as const) {
        if (value !== null) baseParams.set(name, String(value));
      }

      const clientFiltered = filters.players.length > 0 || filters.opening !== null || filters.eco.trim() !== "";
      const keep = (item: LibraryGameItem) =>
        matchesPlayers(item, filters.players) && matchesOpening(item, filters.opening) && matchesEco(item, filters.eco);
      let [pageCursor = "0", consumed = "0"] = cursor?.split(":") ?? [];
      for (let pages = 1; ; pages += 1) {
        const query = new URLSearchParams(baseParams);
        if (!playerQuery || pageCursor !== "0") query.set("cursor", pageCursor);
        const response = await fetchXdDatabase(`games?${query}`, signal, fetchImpl);
        const { games, nextCursor, playersCapped }: XdGamePage = await response.json();
        const roots = games.some((game) => !game.openingName && gameEco(game))
          ? await loadOpeningRoots()
          : undefined;
        const mapped = games.map((game) => mapGame(game, roots));
        const sorted = (clientFiltered ? mapped.filter(keep) : mapped)
          .sort((a, b) => compareLibraryItems(filters.sort, a, b));
        const offset = Number(consumed);
        if (offset >= sorted.length && nextCursor !== null && clientFiltered && pages < MAX_FILTERED_PAGES) {
          pageCursor = String(nextCursor);
          consumed = "0";
          continue;
        }
        const items = sorted.slice(offset, offset + limit);
        const page = pageCursor;
        const cursorAfter = (used: number) => offset + used < sorted.length
          ? `${page}:${offset + used}`
          : nextCursor === null ? null : String(nextCursor);
        return { items, nextCursor: cursorAfter(items.length), cursorAfter, total: null, playersCapped };
      }
    },
    loadPgn: (gameId, signal) => loadXdGamePgn(gameId, signal, fetchImpl),
  };
}

export const xdDatabaseSource = createXdDatabaseSource();
