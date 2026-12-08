import { getRequestExecutionContext } from "vinext/shims/request-context";
import { usableDisplayName } from "@/src/lib/player-search";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";

const USERNAME_RE = /^[A-Za-z0-9_-]{2,30}$/;
const QUEUE_MAX_USERNAMES = 50;
const DEFER_FALLBACK_TIMEOUT_MS = 300;

export type QueueReason = "search" | "games" | "opponent" | "linked" | "titled" | "event";

export type OnlineIndexRow = {
  source: string;
  username: string;
  display_username: string;
  name: string | null;
  title: string | null;
  country?: string | null;
  last_online?: string | null;
  fide_id?: number | null;
  rating_standard?: number | null;
};

export type OnlineRenameRow = OnlineIndexRow & {
  old_username: string;
};

/**
 * Maps a row from `search_online_players` into a `PlayerHit` matching the live
 * Chess.com and Lichess hit formats so `${source}:${username}` dedupes cleanly.
 */
export function hitFromIndexRow(row: OnlineIndexRow | null | undefined): PlayerHit | null {
  if (!row || typeof row !== "object") {
    return null;
  }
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
  const baseSubtitle = `${sourceLabel} · ${displayUsername}`;
  const fideRating =
    typeof row.rating_standard === "number" && Number.isFinite(row.rating_standard)
      ? Math.round(row.rating_standard)
      : null;
  return {
    id: `${row.source}:${username}`,
    source: row.source,
    username,
    displayName: title ? `${title} ${display}` : display,
    subtitle: fideRating !== null ? `${baseSubtitle} · FIDE ${fideRating}` : baseSubtitle,
    title,
  };
}

/**
 * Maps a row from `resolve_online_player_rename` into a `PlayerHit` whose
 * subtitle notes the old username for that exact-username search only.
 */
export function hitFromRenameRow(row: OnlineRenameRow | null | undefined): PlayerHit | null {
  const hit = hitFromIndexRow(row);
  const oldUsername = row?.old_username?.trim();
  if (!hit || !oldUsername) {
    return hit;
  }
  return { ...hit, formerUsername: oldUsername };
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
    return data.map((row) => hitFromIndexRow(row)).filter((hit): hit is PlayerHit => hit !== null);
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

/**
 * Normalizes, dedupes, validates, and caps usernames, then enqueues them into
 * `online_player_queue` via `queue_online_players`. Only accepts `chesscom` and
 * `lichess`. Best-effort: never throws.
 */
export async function queueOnlinePlayers(
  source: string,
  usernames: readonly string[],
  reason: QueueReason,
): Promise<number> {
  if (source !== "chesscom" && source !== "lichess") {
    return 0;
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of usernames) {
    if (typeof raw !== "string") {
      continue;
    }
    const name = raw.trim().toLowerCase();
    if (!USERNAME_RE.test(name) || seen.has(name)) {
      continue;
    }
    seen.add(name);
    normalized.push(name);
    if (normalized.length >= QUEUE_MAX_USERNAMES) {
      break;
    }
  }
  if (normalized.length === 0) {
    return 0;
  }
  try {
    // Cookie-free secret-key client: this runs inside waitUntil after the
    // response, where cookies() is no longer available. The RPC is no
    // longer granted to anon/authenticated, so it must go through the
    // server-only secret key (SIG-1705).
    const supabase = createServiceSupabase();
    if (!supabase) {
      return 0;
    }
    const { data, error } = await supabase.rpc("queue_online_players", {
      p_source: source,
      p_usernames: normalized,
      p_reason: reason,
    });
    if (error) {
      // Best-effort, but log the failure so a missing grant or a wrong key
      // does not fail silently. Usernames are not logged.
      console.warn(`[online-index] queue_online_players failed: ${error.code ?? "unknown"} ${error.message}`);
      return 0;
    }
    return typeof data === "number" ? data : 0;
  } catch (err) {
    console.warn(`[online-index] queue_online_players threw: ${err instanceof Error ? err.message : String(err)}`);
    return 0;
  }
}

/**
 * Extracts distinct, valid opponent usernames from a player's loaded games,
 * matching the player side case-insensitively and excluding the player.
 */
export function extractOpponentUsernames(
  games: readonly Pick<PlayerGame, "whiteName" | "blackName">[],
  playerUsername: string,
  limit = QUEUE_MAX_USERNAMES,
): string[] {
  const playerLower = playerUsername.trim().toLowerCase();
  const seen = new Set<string>();
  const opponents: string[] = [];
  for (const game of games) {
    const whiteLower = typeof game.whiteName === "string" ? game.whiteName.trim().toLowerCase() : "";
    const blackLower = typeof game.blackName === "string" ? game.blackName.trim().toLowerCase() : "";
    let opponent = "";
    if (whiteLower === playerLower && blackLower !== playerLower) {
      opponent = blackLower;
    } else if (blackLower === playerLower && whiteLower !== playerLower) {
      opponent = whiteLower;
    }
    if (!opponent || opponent === playerLower || !USERNAME_RE.test(opponent) || seen.has(opponent)) {
      continue;
    }
    seen.add(opponent);
    opponents.push(opponent);
    if (opponents.length >= limit) {
      break;
    }
  }
  return opponents;
}

/**
 * Runs background work via `ExecutionContext.waitUntil` on Cloudflare Workers
 * so responses return immediately; falls back to a bounded 300ms race in Node.
 * Never throws.
 */
export async function deferBackgroundWork(work: () => Promise<unknown>): Promise<void> {
  const task = Promise.resolve().then(work).catch(() => {});
  const ctx = getRequestExecutionContext();
  if (ctx) {
    try {
      ctx.waitUntil(task);
      return;
    } catch {
      // No usable context: fall through to bounded wait.
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      task,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, DEFER_FALLBACK_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}
