import { usableDisplayName } from "@/src/lib/player-search";
import type { PlayerHit } from "@/src/lib/player-types";
import { createServerSupabase } from "@/src/lib/supabase/server";

const USERNAME_RE = /^[A-Za-z0-9_-]{2,30}$/;

export type OnlineIndexRow = {
  source: string;
  username: string;
  display_username: string;
  name: string | null;
  title: string | null;
  country?: string | null;
  last_online?: string | null;
};

export type OnlineRenameRow = OnlineIndexRow & {
  old_username: string;
};

/**
 * Maps a row from `search_online_players` into a `PlayerHit` matching the live
 * Chess.com and Lichess hit formats so `${source}:${username}` dedupes cleanly.
 */
export function hitFromIndexRow(row: OnlineIndexRow): PlayerHit | null {
  if (row.source !== "chesscom" && row.source !== "lichess") {
    return null;
  }
  const username = row.username?.trim().toLowerCase();
  if (!username) {
    return null;
  }
  const displayUsername = row.display_username?.trim() || username;
  const title = row.title?.trim() || undefined;
  const display = usableDisplayName(row.name ?? undefined, displayUsername);
  const sourceLabel = row.source === "chesscom" ? "Chess.com" : "Lichess";
  return {
    id: `${row.source}:${username}`,
    source: row.source,
    username,
    displayName: title ? `${title} ${display}` : display,
    subtitle: `${sourceLabel} · ${displayUsername}`,
    title,
  };
}

/**
 * Maps a row from `resolve_online_player_rename` into a `PlayerHit` whose
 * subtitle notes the old username for that exact-username search only.
 */
export function hitFromRenameRow(row: OnlineRenameRow): PlayerHit | null {
  const hit = hitFromIndexRow(row);
  if (!hit) {
    return null;
  }
  const displayUsername = row.display_username?.trim() || hit.username;
  const oldUsername = row.old_username?.trim();
  if (!oldUsername) {
    return hit;
  }
  const sourceLabel = hit.source === "chesscom" ? "Chess.com" : "Lichess";
  return {
    ...hit,
    subtitle: `${sourceLabel} · ${displayUsername} · antes ${oldUsername}`,
  };
}

/**
 * Queries the Supabase online profile index (`search_online_players`) by real
 * name or username. Best-effort: returns `[]` on missing config or any error.
 */
export async function searchOnlineIndex(query: string): Promise<PlayerHit[]> {
  const q = query.trim();
  if (q.length < 2) {
    return [];
  }
  try {
    const supabase = await createServerSupabase();
    if (!supabase) {
      return [];
    }
    const { data, error } = await supabase.rpc("search_online_players", {
      q,
      max_rows: 20,
    });
    if (error || !Array.isArray(data)) {
      return [];
    }
    return data.map(hitFromIndexRow).filter((hit): hit is PlayerHit => hit !== null);
  } catch {
    return [];
  }
}

/**
 * Resolves an exact Chess.com username against `online_player_renames` via
 * `resolve_online_player_rename`. Best-effort: returns `null` on non-username
 * queries, missing config, or any error.
 */
export async function resolveOnlinePlayerRename(query: string): Promise<PlayerHit | null> {
  const q = query.trim();
  if (!USERNAME_RE.test(q)) {
    return null;
  }
  try {
    const supabase = await createServerSupabase();
    if (!supabase) {
      return null;
    }
    const { data, error } = await supabase.rpc("resolve_online_player_rename", {
      p_source: "chesscom",
      p_username: q,
    });
    if (error || !Array.isArray(data) || data.length === 0) {
      return null;
    }
    return hitFromRenameRow(data[0]);
  } catch {
    return null;
  }
}
