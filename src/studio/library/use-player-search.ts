"use client";

import { useEffect, useMemo, useState } from "react";
import type { PlayerHit, PlayerSource } from "@/src/lib/player-types";
import { searchXdPlayers } from "@/src/lib/xd-database/client";
import { xdPlayerHit } from "@/src/lib/xd-database/players";
import { localPlayerHits, mergePlayerHits } from "@/src/lib/players/local-files";
import { useStudioStore } from "@/src/store/studio-store";

const MIN_QUERY_LENGTH = 2;
const DEBOUNCE_MS = 280;
const MAX_XD_HITS = 10;

export type PlayerSearchState = {
  query: string;
  setQuery: (query: string) => void;
  /** True once the query is long enough to search. */
  searching: boolean;
  hits: PlayerHit[];
  loading: boolean;
  /** Sources the search could not reach (only Base Xadrez Digital is tracked client side). */
  failedSources: PlayerSource[];
};

/**
 * Identity used to keep a result in place across source updates. Studio
 * players merge by lower-cased name (the local copy and the server copy
 * carry differently-cased ids), everything else by its hit id.
 */
export function playerHitKey(hit: PlayerHit): string {
  return hit.source === "studio" ? `studio:${hit.username.trim().toLowerCase()}` : hit.id;
}

/**
 * SIG-1755: late Lichess/Chess.com/XD results must not reorder hits that
 * are already on screen (a click aimed at one row could land on another).
 * Hits already shown keep their relative order and are refreshed in place
 * from `candidate`; new hits are appended in candidate order, and hits
 * the sources no longer return are dropped without moving the survivors.
 */
export function stabilizePlayerHits(previous: readonly PlayerHit[], candidate: readonly PlayerHit[]): PlayerHit[] {
  const byKey = new Map(candidate.map((hit) => [playerHitKey(hit), hit]));
  const seen = new Set<string>();
  const result: PlayerHit[] = [];
  for (const hit of previous) {
    const key = playerHitKey(hit);
    const updated = byKey.get(key);
    if (updated && !seen.has(key)) {
      result.push(updated);
      seen.add(key);
    }
  }
  for (const hit of candidate) {
    const key = playerHitKey(hit);
    if (!seen.has(key)) {
      result.push(hit);
      seen.add(key);
    }
  }
  return result;
}

// SIG-1318: debounced (280 ms) player search against `/api/players/search`;
// a new query aborts the in-flight request. SIG-1333: players from the PGN
// files loaded in the Library are searched in memory (signed in or not) and
// merged with the server hits, `studio` players shown once by lower-cased name.
//
// SIG-1468: `includeXd` also lists Base Xadrez Digital players (a separate
// request, so its failure never hides the other sources).
export function usePlayerSearch({ includeXd = false }: { includeXd?: boolean } = {}): PlayerSearchState {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PlayerHit[]>([]);
  const [xdHits, setXdHits] = useState<PlayerHit[]>([]);
  const [xdFailed, setXdFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const locale = useStudioStore((state) => state.settings.locale);
  const databases = useStudioStore((state) => state.files.databases);

  const searching = query.trim().length >= MIN_QUERY_LENGTH;

  useEffect(() => {
    const q = query.trim();
    if (q.length < MIN_QUERY_LENGTH) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      const server = fetch(`/api/players/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) {
            throw new Error("search failed");
          }
          return (await response.json()) as { players: PlayerHit[] };
        })
        .then((payload) => setHits(payload.players))
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          setHits([]);
        });
      const xd = includeXd
        ? searchXdPlayers(q, controller.signal)
          .then((players) => {
            setXdHits(players.slice(0, MAX_XD_HITS).map((player) => xdPlayerHit(player, locale)));
            setXdFailed(false);
          })
          .catch((error: unknown) => {
            if (error instanceof DOMException && error.name === "AbortError") {
              return;
            }
            setXdHits([]);
            setXdFailed(true);
          })
        : Promise.resolve();
      void Promise.all([server, xd]).finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    }, DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, includeXd, locale]);

  const candidate = useMemo(
    () => (searching
      ? [...mergePlayerHits(localPlayerHits(databases, query), hits), ...(includeXd ? xdHits : [])]
      : []),
    [searching, databases, query, hits, includeXd, xdHits],
  );

  // SIG-1755: hold on to the order a query first rendered in. A new query
  // starts fresh; within one query, later source arrivals only append.
  // When searching stops (query shorter than two letters) the stabilized
  // hits are cleared, so retyping the same query reconciles against a
  // fresh candidate instead of the stale order from before.
  // Adjusting this state during render (rather than in an effect) applies
  // the reconciliation before anything is painted, so already-shown rows
  // never jump; the element-wise check keeps it from looping.
  const [stable, setStable] = useState<{ query: string; hits: PlayerHit[] }>({ query: "", hits: [] });
  const stableKey = query.trim();
  if (!searching) {
    if (stable.query !== "" || stable.hits.length > 0) {
      setStable({ query: "", hits: [] });
    }
  } else if (stable.query !== stableKey) {
    setStable({ query: stableKey, hits: candidate });
  } else {
    const next = stabilizePlayerHits(stable.hits, candidate);
    if (next.length !== stable.hits.length || next.some((hit, index) => hit !== stable.hits[index])) {
      setStable({ query: stableKey, hits: next });
    }
  }
  const merged = searching ? (stable.query === stableKey ? stable.hits : candidate) : [];

  return {
    query, setQuery, searching, hits: merged, loading: searching && loading,
    failedSources: searching && includeXd && xdFailed ? ["xadrez-digital"] : [],
  };
}
