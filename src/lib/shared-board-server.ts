// SIG-1724: server-side loader for a shared-board snapshot by bearer token.
// Used by the public page (SSR + metadata) and the view API route, so both
// resolve a token the same way. The `shared_board_by_token` RPC already
// filters revoked and expired rows, so "revoked", "expired" and "unknown"
// are indistinguishable here and all surface as `not_found` (404); telling
// revoked apart would need a migration, which this change deliberately
// avoids. `unavailable` means the lookup itself could not run (Supabase not
// configured on the server, or the RPC errored) — callers fall back to the
// client-side fetch instead of declaring the link dead.
import { hashSharedBoardToken, isSharedBoardToken } from "./shared-boards.ts";
import { createPublicServerSupabase } from "./supabase/server.ts";
import type { SharedBoardSnapshot } from "./shared-board-snapshot.ts";

export type SharedBoardLoad =
  | { status: "ok"; snapshot: SharedBoardSnapshot }
  | { status: "not_found" }
  | { status: "unavailable" };

export async function loadSharedBoardSnapshot(token: string): Promise<SharedBoardLoad> {
  if (!isSharedBoardToken(token)) {
    return { status: "not_found" };
  }
  const supabase = createPublicServerSupabase();
  if (!supabase) {
    return { status: "unavailable" };
  }
  const { data, error } = await supabase
    .rpc("shared_board_by_token", { p_token_hash: await hashSharedBoardToken(token) })
    .maybeSingle();
  if (error) {
    return { status: "unavailable" };
  }
  if (!data) {
    return { status: "not_found" };
  }
  // Never trust the cast: the row crosses the RPC boundary, so normalize it
  // to the snapshot contract. Anything off-contract is `not_found`, not
  // `unavailable` — snapshots are immutable, so a malformed row will never
  // become valid; declaring the link dead (404) is terminal and honest,
  // whereas `unavailable` would send the page's client fallback to refetch
  // the same broken row.
  const row = data as { title?: unknown; pgn?: unknown; orientation?: unknown };
  if (
    typeof row.title !== "string" ||
    typeof row.pgn !== "string" ||
    (row.orientation !== "white" && row.orientation !== "black")
  ) {
    return { status: "not_found" };
  }
  return { status: "ok", snapshot: { title: row.title, pgn: row.pgn, orientation: row.orientation } };
}
