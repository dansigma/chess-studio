import { DOSSIER_GAME_LIMITS } from "@/src/lib/players/dossier-download";
import { useEffect, useRef, useState } from "react";
import type { OverviewColor } from "@/src/lib/my-games/overview-filters";
import { lichessDossierCache, type DossierCacheEntry } from "@/src/lib/players/lichess-dossier-cache";
import {
  downloadLichessDossierGames,
  LICHESS_DOSSIER_PERFS,
  mergeDossierGames,
} from "@/src/lib/players/lichess-dossier";

const MAX_GAMES = DOSSIER_GAME_LIMITS[2];
const EMPTY: DossierCacheEntry = { games: [], exhausted: false };

type Session = {
  key: string;
  entry: DossierCacheEntry;
  refreshed: boolean;
};

export function useLichessDossierGames(
  username: string | null,
  color: OverviewColor,
  timeClass: string,
  limit: number,
  retryToken: number,
) {
  const perfType = timeClass === "all" ? LICHESS_DOSSIER_PERFS.join(",") : timeClass;
  const filter = `${color}:${perfType}`;
  const key = username === null ? null : `lichess:${username}:${filter}`;
  const session = useRef<Session | null>(null);
  const [state, setState] = useState<{
    key: string;
    entry: DossierCacheEntry;
    loading: boolean;
    error: boolean;
    paused: boolean;
  } | null>(null);

  useEffect(() => {
    if (key === null || username === null) {
      session.current = null;
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    let entry = EMPTY;
    let paused = false;
    let historyStart: DossierCacheEntry | null = null;

    function publish(loading = true, error = false) {
      if (!signal.aborted && key !== null) setState({ key, entry, loading, error, paused });
    }

    async function load(cacheUsername: string) {
      const current = session.current?.key === key ? session.current : null;
      session.current = current;
      entry = current?.entry ?? await lichessDossierCache.read(cacheUsername, filter) ?? EMPTY;
      signal.throwIfAborted();
      publish();

      const download = (max: number, bounds: { since?: number; until?: number }) => {
        const incoming: typeof entry.games = [];
        const previous = entry;
        return downloadLichessDossierGames({
          username: cacheUsername,
          color,
          perfType,
          max,
          ...bounds,
          signal,
          onPause: (value) => {
            paused = value;
            publish();
          },
          onBatch: (batch) => {
            incoming.push(...batch);
            entry = { ...previous, games: mergeDossierGames(previous.games, incoming, MAX_GAMES) };
            publish();
          },
        }).then((count) => ({ count, incoming }));
      };

      async function save() {
        signal.throwIfAborted();
        if (key !== null) session.current = { key, entry, refreshed: true };
        await lichessDossierCache.write(cacheUsername, filter, entry);
      }

      const newest = entry.games[0]?.playedAt;
      if (!current?.refreshed && newest != null) {
        const max = Math.max(limit, entry.games.length);
        const { count, incoming } = await download(max, { since: newest + 1 });
        if (count >= max) {
          // The refresh filled the whole window. The old tail may have a gap.
          entry = { games: mergeDossierGames([], incoming, MAX_GAMES), exhausted: false };
        }
        await save();
      }

      if (entry.games.length < limit && (!entry.exhausted || (!current?.refreshed && newest == null))) {
        const oldest = entry.games.at(-1)?.playedAt;
        const max = limit - entry.games.length;
        historyStart = entry;
        const { count } = await download(max, oldest == null ? {} : { until: oldest });
        historyStart = null;
        entry = { ...entry, exhausted: count < max };
        await save();
      }

      publish(false);
    }

    void load(username).catch(() => publish(false, true));
    return () => {
      controller.abort();
      // Older pages extend a contiguous prefix and can be resumed after closing.
      // An interrupted refresh may still have a gap before the cached games.
      if (historyStart && entry !== historyStart) {
        void lichessDossierCache.write(username, filter, entry);
      }
    };
  }, [key, username, filter, color, perfType, limit, retryToken]);

  const visible = key !== null && state?.key === key ? state : null;
  const entry = visible?.entry ?? EMPTY;
  return {
    games: entry.games.length > limit ? entry.games.slice(0, limit) : entry.games,
    loading: visible?.loading ?? key !== null,
    error: visible?.error ?? false,
    paused: visible?.paused ?? false,
    hasMore: limit < MAX_GAMES && (entry.games.length > limit || !entry.exhausted),
  };
}
