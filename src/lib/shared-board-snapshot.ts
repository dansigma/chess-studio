// SIG-1724: shared-board snapshot shape and display helpers, shared by the
// public viewer (client), the page metadata (server) and the view API route.
// The snapshot is immutable: title, full PGN and orientation. It carries no
// cursor path, so the viewer starts at the position saved in the PGN itself
// (the FEN header / start position) and steps from there.
import { isPlaceholderPlayer } from "@/src/chess/player-names.ts";
import { importPgn } from "@/src/chess/pgn.ts";

export type SharedBoardSnapshot = {
  title: string;
  pgn: string;
  orientation: "white" | "black";
};

/** Real player names from PGN headers (placeholders like "White"/"?" dropped). */
export function sharedBoardPlayerNames(headers: Record<string, string | undefined>): string[] {
  const names: string[] = [];
  for (const name of [headers.White, headers.Black]) {
    const trimmed = name?.trim() ?? "";
    if (trimmed && !isPlaceholderPlayer(trimmed)) {
      names.push(trimmed);
    }
  }
  return names;
}

/**
 * Title shown in the page <title>/OG for a shared board: "White vs Black"
 * when the PGN names both players, otherwise the snapshot's own title.
 * Parsing is best-effort: `importPgn` currently absorbs corrupt input
 * internally, but a throw here must never take down page metadata — the
 * snapshot title is always a safe fallback.
 */
export function sharedBoardDisplayTitle(snapshot: SharedBoardSnapshot): string {
  let names: string[] = [];
  try {
    names = sharedBoardPlayerNames(importPgn(snapshot.pgn).headers);
  } catch {
    names = [];
  }
  return names.length === 2 ? `${names[0]} vs ${names[1]}` : snapshot.title;
}
