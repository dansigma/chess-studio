import { useEffect, useState } from "react";
import type { PlayerGame } from "@/src/lib/player-types";
import type { Opponent } from "@/src/lib/prep/opponent-model";
import { buildPreparationOpponentAsync } from "../prep-refresh-loader";

/** Games arrive in batches while the dossier loads; wait for a quiet moment. */
const SETTLE_MS = 400;

/**
 * The opponent model for the dossier's weapon search. Replaying a few hundred
 * games takes seconds, so it is built off the render path, in small batches,
 * starting at once for the first batch and, after that, once the loaded games
 * stop changing. Until then the previous model (or none) stays in place.
 */
export function useDossierOpponent(games: readonly PlayerGame[] | undefined): Opponent | undefined {
  const [state, setState] = useState<{ games: readonly PlayerGame[]; opponent: Opponent }>();
  useEffect(() => {
    if (!games || state?.games === games) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      buildPreparationOpponentAsync(games, Date.now(), controller.signal).then(
        (opponent) => setState({ games, opponent }),
        (error: unknown) => {
          if (!controller.signal.aborted) console.error("Dossier opponent model failed", error);
        },
      );
    }, state ? SETTLE_MS : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [games, state]);
  return games ? state?.opponent : undefined;
}
