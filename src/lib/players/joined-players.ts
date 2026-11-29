import type { PlayerGame, PlayerHit, PlayerSource } from "@/src/lib/player-types";

export const MAX_JOINED_ACCOUNTS = 4;
export const PRESENCIAL_TIME_CLASS = "presencial";
export const JOINED_PLAYERS_STORAGE_KEY = "chess-studio:joined-players";

export type JoinedPlayersMap = Record<string, PlayerHit[]>;

const VALID_SOURCES = new Set<PlayerSource>(["lichess", "chesscom", "studio", "xadrez-digital"]);

function isValidPlayerHit(value: unknown): value is PlayerHit {
  if (!value || typeof value !== "object") {
    return false;
  }
  const hit = value as Record<string, unknown>;
  return (
    typeof hit.id === "string" &&
    hit.id.length > 0 &&
    typeof hit.source === "string" &&
    VALID_SOURCES.has(hit.source as PlayerSource) &&
    typeof hit.username === "string" &&
    typeof hit.displayName === "string" &&
    typeof hit.subtitle === "string"
  );
}

/** Reads the `{ primaryId -> PlayerHit[] }` map from `localStorage`, returning `{}` on any failure. */
export function readJoinedPlayersMap(): JoinedPlayersMap {
  if (typeof window === "undefined") {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(JOINED_PLAYERS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    // A null-prototype map: a stored "__proto__" key stays a plain key.
    const out: JoinedPlayersMap = Object.create(null) as JoinedPlayersMap;
    for (const [key, list] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(list) || key === "__proto__") {
        continue;
      }
      const valid = list.filter(isValidPlayerHit);
      if (valid.length >= 2) {
        out[key] = valid.slice(0, MAX_JOINED_ACCOUNTS);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeJoinedPlayersMap(map: JoinedPlayersMap): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(JOINED_PLAYERS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Storage quota or privacy mode: keep the in-memory dossier working.
  }
}

/**
 * Resolves the primary account and any joined accounts remembered for `player`
 * (matching either by primary id or by any joined account's id).
 */
export function loadJoinedAccounts(player: PlayerHit): { primary: PlayerHit; joined: PlayerHit[] } {
  const map = readJoinedPlayersMap();
  const direct = map[player.id];
  if (direct && direct.length >= 2) {
    return { primary: player, joined: direct.slice(1) };
  }
  for (const list of Object.values(map)) {
    if (list.some((item) => item.id === player.id)) {
      return { primary: list[0]!, joined: list.slice(1) };
    }
  }
  return { primary: player, joined: [] };
}

/** Persists `[primary, ...joined]` under `primary.id` (or removes the entry when no accounts are joined). */
export function saveJoinedAccounts(primary: PlayerHit, joined: readonly PlayerHit[]): void {
  const map = readJoinedPlayersMap();
  if (joined.length === 0) {
    delete map[primary.id];
  } else {
    map[primary.id] = [primary, ...joined.slice(0, MAX_JOINED_ACCOUNTS - 1)];
  }
  writeJoinedPlayersMap(map);
}

/**
 * Maps OTB games (Base Xadrez Digital and local files without a `timeClass`)
 * to the dossier-only `"presencial"` time class, and ensures `source` is set.
 */
export function withDossierTimeClass(game: PlayerGame, fallbackSource?: PlayerSource): PlayerGame {
  const source = game.source ?? fallbackSource;
  const needsPresencial =
    (source === "xadrez-digital" || source === "studio") && (!game.timeClass || game.timeClass === "");
  if (needsPresencial) {
    return {
      ...game,
      ...(source ? { source } : {}),
      timeClass: PRESENCIAL_TIME_CLASS,
    };
  }
  if (source && !game.source) {
    return { ...game, source };
  }
  return game;
}
