import {
  isClosedLichessUser,
  usableDisplayName,
  usernameCandidates,
} from "@/src/lib/player-search";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";
import {
  GAMES_TIMEOUT_MS,
  MAX_PLAYER_GAMES,
  MAX_PLAYER_GAMES_BYTES,
  SEARCH_TIMEOUT_MS,
  UA,
  fetchTimeout,
  lichessToken,
  NoPublicGamesError,
} from "./shared";
import { readCapped } from "../read-capped";
import { mapLichessGame, type LichessGameJson } from "./lichess-game";

export { lichessWinner, type LichessGameJson } from "./lichess-game";

export function lichessHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": UA,
  };
  const token = lichessToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export type LichessUser = {
  id?: string;
  title?: string;
  username?: string;
  disabled?: boolean;
  profile?: {
    realName?: string;
  };
};

export function hitFromLichessUser(user: LichessUser, fallback: string): PlayerHit | null {
  if (isClosedLichessUser(user)) {
    return null;
  }
  const username = user.id ?? user.username ?? fallback;
  if (!username) {
    return null;
  }
  const displayUsername = user.username ?? username;
  const display = usableDisplayName(user.profile?.realName, displayUsername);
  return {
    id: `lichess:${username}`,
    source: "lichess",
    username,
    displayName: user.title ? `${user.title} ${display}` : display,
    subtitle: `Lichess · ${displayUsername}`,
    title: user.title,
  };
}

async function hydrateLichessUsers(ids: string[]): Promise<LichessUser[]> {
  if (ids.length === 0) {
    return [];
  }
  const response = await fetchTimeout(
    "https://lichess.org/api/users",
    {
      method: "POST",
      headers: { ...lichessHeaders(), "Content-Type": "text/plain" },
      body: ids.join(","),
      cache: "no-store",
    },
    SEARCH_TIMEOUT_MS,
  );
  if (!response.ok) {
    return [];
  }
  const payload = (await response.json()) as unknown;
  return Array.isArray(payload) ? (payload as LichessUser[]) : [];
}

async function lookupLichessUser(username: string): Promise<PlayerHit | null> {
  const response = await fetchTimeout(
    `https://lichess.org/api/user/${encodeURIComponent(username.toLowerCase())}`,
    { headers: lichessHeaders(), cache: "no-store" },
    SEARCH_TIMEOUT_MS,
  );
  if (!response.ok) {
    return null;
  }
  const user = (await response.json()) as LichessUser;
  return hitFromLichessUser(user, username);
}

export async function searchLichess(query: string): Promise<PlayerHit[]> {
  const hits: PlayerHit[] = [];
  const seen = new Set<string>();
  function add(hit: PlayerHit | null) {
    if (!hit || seen.has(hit.id)) {
      return;
    }
    seen.add(hit.id);
    hits.push(hit);
  }

  const exactNames = new Set<string>();
  if (/^[a-zA-Z0-9_-]{2,30}$/.test(query)) {
    exactNames.add(query);
  }
  for (const candidate of usernameCandidates(query)) {
    exactNames.add(candidate);
  }
  await Promise.all(
    [...exactNames].slice(0, 4).map(async (username) => {
      try {
        add(await lookupLichessUser(username));
      } catch {
        // other lookups still run
      }
    }),
  );

  const canAutocomplete = /^[a-zA-Z0-9_-]{3,30}$/.test(query);
  if (!canAutocomplete) {
    return hits;
  }
  try {
    const response = await fetchTimeout(
      `https://lichess.org/api/player/autocomplete?term=${encodeURIComponent(query)}&object=true`,
      { headers: lichessHeaders(), cache: "no-store" },
      SEARCH_TIMEOUT_MS,
    );
    if (!response.ok) {
      return hits;
    }
    const payload = (await response.json()) as unknown;
    const rows = Array.isArray(payload)
      ? payload
      : payload && typeof payload === "object" && "result" in payload && Array.isArray(payload.result)
        ? payload.result
        : [];
    const ids: string[] = [];
    for (const row of rows.slice(0, 8)) {
      if (typeof row === "string") {
        ids.push(row);
        continue;
      }
      if (typeof row !== "object" || row === null) {
        continue;
      }
      const user = row as LichessUser;
      const id = user.id ?? user.username;
      if (id) {
        ids.push(id);
      }
    }
    const hydrated = await hydrateLichessUsers(ids);
    const byId = new Map(hydrated.map((user) => [(user.id ?? user.username ?? "").toLowerCase(), user]));
    for (const id of ids) {
      const user = byId.get(id.toLowerCase());
      add(user ? hitFromLichessUser(user, id) : null);
    }
  } catch {
    return hits;
  }
  return hits;
}

export async function lichessGamesSince(
  username: string,
  sinceMs: number,
  max: number,
): Promise<PlayerGame[]> {
  const params = new URLSearchParams({
    max: String(max),
    // SIG-1218: per-ply centiseconds feed `[%clk]` in the stored PGN. 200 games
    // (MAX_SYNC_GAMES) add roughly 0.1 to 0.3 MB, well under MAX_PLAYER_GAMES_BYTES.
    clocks: "true",
    evals: "false",
    opening: "true",
    moves: "true",
  });
  if (sinceMs > 0) {
    params.set("since", String(sinceMs));
  }
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(username)}?${params.toString()}`;
  const response = await fetch(url, {
    headers: { ...lichessHeaders(), Accept: "application/x-ndjson" },
    signal: AbortSignal.timeout(GAMES_TIMEOUT_MS),
    next: { revalidate: 120 },
  });
  if (!response.ok) {
    if (response.status === 404) {
      throw new NoPublicGamesError("No public games for this Lichess account.");
    }
    throw new Error("Lichess games request failed");
  }
  const text = await readCapped(response, MAX_PLAYER_GAMES_BYTES);
  const games: PlayerGame[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) {
      continue;
    }
    let raw: LichessGameJson;
    try {
      raw = JSON.parse(line) as LichessGameJson;
    } catch {
      console.warn("Skipping malformed NDJSON line in Lichess response", { line });
      continue;
    }
    games.push(mapLichessGame(raw, username, games.length));
  }
  return games;
}

export async function lichessGames(username: string): Promise<PlayerGame[]> {
  return lichessGamesSince(username, 0, MAX_PLAYER_GAMES);
}
