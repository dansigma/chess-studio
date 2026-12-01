import { useEffect, useRef, useState } from "react";
import type { OverviewColor } from "@/src/lib/my-games/overview-filters";
import {
  downloadChesscomDossierGames,
  type ChesscomDossierResult,
  type ChesscomDossierSession,
} from "@/src/lib/players/chesscom-dossier";

type State = ChesscomDossierResult & {
  key: string;
  limit: number;
  loading: boolean;
  error: boolean;
  paused: boolean;
};

const EMPTY: ChesscomDossierResult = { games: [], partial: false, hasMore: false };

export function useChesscomDossierGames(
  username: string | null,
  color: OverviewColor,
  timeClass: string,
  limit: number,
  retryToken: number,
  fullHistory = false,
) {
  const key = username === null ? null : JSON.stringify([username, color, timeClass, retryToken, fullHistory]);
  const session = useRef<{ key: string; archive: ChesscomDossierSession; result: ChesscomDossierResult } | null>(null);
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    if (key === null || username === null) {
      session.current = null;
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const active = session.current?.key === key
      ? session.current
      : { key, archive: { months: null, entries: new Map() }, result: EMPTY };
    session.current = active;
    let paused = false;

    function publish(loading = true, error = false) {
      if (!signal.aborted && key !== null) setState({ ...active.result, key, limit, loading, error, paused });
    }

    void downloadChesscomDossierGames(active.archive, {
      username, color, timeClass, limit, signal, fullHistory,
      onProgress: (result) => {
        // Keep the existing window visible while replaying cached months on load-more.
        if (result.games.length > active.result.games.length) {
          active.result = result;
          publish();
        }
      },
      onPause: (value) => {
        paused = value;
        publish();
      },
    }).then((result) => {
      paused = false;
      active.result = result.games.length === active.result.games.length
        ? { ...result, games: active.result.games }
        : result;
      publish(false);
    }, () => {
      paused = false;
      publish(false, true);
    });

    return () => controller.abort();
  }, [key, username, color, timeClass, limit, fullHistory]);

  const visible = key !== null && state?.key === key ? state : null;
  return {
    games: visible?.games ?? EMPTY.games,
    partial: visible?.partial ?? false,
    hasMore: visible?.hasMore ?? false,
    loading: key !== null && (visible?.limit !== limit || visible.loading),
    error: visible?.error ?? false,
    paused: visible?.paused ?? false,
  };
}
