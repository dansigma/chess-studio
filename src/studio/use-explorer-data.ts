"use client";

import { useEffect, useState } from "react";
import { useActiveFen, useActiveUciLine } from "@/src/store/hooks";
import { selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import { fenKey, getNodeAt, START_FEN } from "@/src/chess/tree";
import { gamesListVisible } from "./games-list-visibility";
import { studioFilterQuery } from "@/src/lib/explorer-filters";
import {
  fileDatabaseId,
  type ExplorerResponse,
  type ExplorerSource,
} from "@/src/lib/explorer-types";
import { lookupChesscomExplorer, lookupFilesExplorer } from "@/src/lib/files-explorer";
import { applyXdGames, xdExplorer, type XdGamesPrefetch } from "@/src/lib/xd-database/explorer";
import { lookupCuratedIndex } from "@/src/lib/offline-explorer";

/** SIG-1582: where the active line goes next, for the games prefetch. */
function activeLineAhead(): Pick<XdGamesPrefetch, "moves" | "next"> {
  const { tree, path } = selectActiveBoard(useStudioStore.getState());
  const node = getNodeAt(tree, path);
  const child = (node ? node.children : tree.children)[0];
  const moves = fenKey(tree.startFen) === fenKey(START_FEN)
    ? path.map((_, i) => getNodeAt(tree, path.slice(0, i + 1))!.uci)
    : undefined;
  return { moves, next: child && { uci: child.uci, fen: child.fen } };
}

export type ExplorerData = {
  explorer: ExplorerResponse | null;
  loading: boolean;
  gamesLoading: boolean;
  error: string | null;
};

/**
 * SIG-908: shared explorer fetch behind every explorer panel. Each caller
 * passes its own `source` and keeps its own loading / error / retry state in
 * local `useState` (not the global store fields — those feed only the legacy
 * bare `explorer` panel + `GamesPanel`). Semantics match the pre-extraction
 * `StudioShell` effect (SIG-864 state machine): sync error clear + sync
 * loading start, 160 ms debounce only around the network fetch, `file:` via
 * `lookupFilesExplorer` with the empty-payload fallback, `chesscom` via
 * `lookupChesscomExplorer`, last-good payload kept on error.
 */
export function useExplorerData(
  source: ExplorerSource,
  retrySignal = 0,
  includeGames = false,
  /** SIG-1455: a locked position; the board is ignored while it is set. */
  fenOverride: string | null = null,
  /** `false` parks the hook: no lookup, no fetch (an unlocked Games panel reads the shared feed). */
  enabled = true,
): ExplorerData {
  const activeFen = useActiveFen();
  const fen = fenOverride ?? activeFen;
  const xd = source === "xadrez-digital";
  const line = useActiveUciLine(enabled && xd && includeGames && fen === activeFen);
  const explorerFilters = useStudioStore((state) => xd ? state.settings.xdExplorerFilters : state.settings.explorerFilters);
  const playerProfile = useStudioStore((state) => source === "chesscom" ? state.playerProfile : null);
  const playerGames = useStudioStore((state) => source === "chesscom" ? state.playerGames : null);
  const fileId = fileDatabaseId(source);
  const personalDatabase = useStudioStore((state) =>
    fileId ? state.files.databases.find((item) => item.id === fileId) : undefined,
  );
  const [explorer, setExplorer] = useState<ExplorerResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [xdGamesLoading, setXdGamesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect -- SIG-864/908: the
     error clear + loading start are intentionally synchronous so a new
     position never sits one debounce in {error: null, loading: false} and
     flashes "No games" before "Loading explorer…". */
  useEffect(() => {
    let cancelled = false;
    // A new search clears the previous failure; only the network .catch below
    // sets it again. The last-good payload stays so the panel can keep it
    // behind the error banner instead of blanking to "No games".
    if (!enabled) {
      // Parked (e.g. unlocked): drop any loading flag a cancelled run left on.
      setLoading(false);
      setXdGamesLoading(false);
      return;
    }
    setError(null);
    if (fileId) {
      setExplorer(
        personalDatabase
          ? lookupFilesExplorer(personalDatabase, fen, explorerFilters)
          : {
              source,
              fen,
              white: 0,
              draws: 0,
              black: 0,
              opening: null,
              moves: [],
              games: [],
            },
      );
      setLoading(false);
      return;
    }
    if (source === "chesscom") {
      const games = playerProfile?.source === "chesscom" ? playerGames ?? [] : [];
      setExplorer(lookupChesscomExplorer(games, fen, explorerFilters));
      setLoading(false);
      return;
    }
    if (source === "curated") {
      setExplorer(lookupCuratedIndex(fen, explorerFilters));
      setLoading(false);
      return;
    }
    if (xd) {
      const controller = new AbortController();
      const prefetch = new AbortController();
      const { signal } = controller;
      const request = xdExplorer.load(fen, explorerFilters, includeGames, signal, line);
      // Observe the games request immediately even if it settles before moves.
      const games = request.games?.catch(() => null);
      setLoading(true);
      setXdGamesLoading(Boolean(games));

      function stopHiddenPrefetch() {
        if (document.hidden) prefetch.abort();
      }
      document.addEventListener("visibilitychange", stopHiddenPrefetch);
      void request.moves.then(async (position) => {
        if (signal.aborted) return;
        setExplorer(position);
        setLoading(false);
        if (!document.hidden) {
          // Games are fetched ahead only for the feed that follows the board,
          // and only while its list is on screen.
          const ahead = includeGames && fenOverride === null && gamesListVisible()
            ? { filters: explorerFilters, ...activeLineAhead() }
            : undefined;
          void xdExplorer.prefetch(position, prefetch.signal, ahead);
        }
        if (games && (position.total || position.index || line)) {
          const page = await games;
          if (signal.aborted) return;
          if (page) setExplorer(applyXdGames(position, page, line));
          else setError("explorer request failed");
        }
        setXdGamesLoading(false);
      }, () => {
        if (signal.aborted) return;
        controller.abort();
        setError("explorer request failed");
        setLoading(false);
        setXdGamesLoading(false);
      });
      return () => {
        document.removeEventListener("visibilitychange", stopHiddenPrefetch);
        prefetch.abort();
        controller.abort();
      };
    }
    const filterQuery = studioFilterQuery(explorerFilters);
    // Choice (b): loading starts synchronously with the error clear above —
    // the 160 ms timer delays only the fetch. Otherwise the panel sits one
    // debounce in {error: null, loading: false, explorer: null} and flashes
    // the false "No games" before "Loading explorer…".
    setLoading(true);
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const request = fetch(`/api/explorer?fen=${encodeURIComponent(fen)}&source=${source}${filterQuery}`, { signal: controller.signal })
          .then(async (response) => {
            if (!response.ok) throw new Error("explorer failed");
            return (await response.json()) as ExplorerResponse;
          });
      void request
        .then((payload) => {
          if (!cancelled) {
            setExplorer(payload);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setError("explorer request failed");
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoading(false);
          }
        });
    }, 160);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [fen, line, source, fileId, personalDatabase, explorerFilters, playerProfile, playerGames, retrySignal, includeGames, fenOverride, xd, enabled]);
  /* eslint-enable react-hooks/set-state-in-effect */

  return { explorer, loading, gamesLoading: xd ? xdGamesLoading : loading, error };
}
