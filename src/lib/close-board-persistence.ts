import { saveGuestBoards } from "./guest-boards";
import { saveSessionBoards } from "./session-boards";
import { markBoardClosedRecord, markBoardReopenedRecord } from "./studio-persistence";
import type { BoardSession } from "@/src/store/slices/types";

// SIG-1199: closing a board updates persisted state immediately instead of
// waiting for the debounced shell effects (a reload inside the debounce window
// restored the closed board). Guests rewrite their local snapshot; accounts
// rewrite the per-user snapshot and stamp the remote row closed (never delete:
// the row is the only copy of the user's PGN and repertoire mark).
export function persistBoardClose(
  state: { user: { id: string } | null; boards: BoardSession[]; activeBoardId: string },
  closed: BoardSession | undefined,
  markClosed: (remoteId: string | null, userId: string | null) => Promise<void> = markBoardClosedRecord,
): void {
  if (!state.user) {
    saveGuestBoards(state.boards, state.activeBoardId);
    return;
  }
  saveSessionBoards(state.user.id, state.boards, state.activeBoardId);
  if (closed?.remoteId) {
    void markClosed(closed.remoteId, state.user.id).catch(() => undefined);
  }
}

// SIG-1751: undoing a close persists the restore immediately, mirroring
// persistBoardClose: guests rewrite their snapshot with the board back in
// it; accounts rewrite the per-user snapshot and reopen the remote row
// (clearing the closed stamp — the row and its PGN were never deleted).
// Resolves true when the remote row is fully reopened with its repertoire
// mark (trivially true for guests and session-only boards); false when the
// reopen had to drop the mark or failed, so the caller can re-dirty the
// restored board and the next autosave re-upserts it with its local color.
// Never rejects: the caller chains `.then()` with no `.catch`, so any
// failure — local write included — is warned about and resolves false.
export async function persistBoardRestore(
  state: { user: { id: string } | null; boards: BoardSession[]; activeBoardId: string },
  restored: BoardSession,
  reopen: (
    remoteId: string | null,
    userId: string | null,
    repertoireColor: BoardSession["repertoireColor"],
  ) => Promise<boolean> = markBoardReopenedRecord,
): Promise<boolean> {
  try {
    if (!state.user) {
      saveGuestBoards(state.boards, state.activeBoardId);
      return true;
    }
    saveSessionBoards(state.user.id, state.boards, state.activeBoardId);
    if (!restored.remoteId) {
      return true;
    }
    return await reopen(restored.remoteId, state.user.id, restored.repertoireColor);
  } catch (error) {
    console.warn("SIG-1751: failed to persist the restored board", error);
    return false;
  }
}
