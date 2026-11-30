import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { XdDatabaseReader } from "@/src/lib/xd-database/reader";
import { XD_MAX_LINE_PLIES } from "@/src/lib/xd-database/client";

export async function continuationPosition(reader: XdDatabaseReader, line: string, key: bigint) {
  if (line.length > XD_MAX_LINE_PLIES * 6) return null;
  const moves = line.split(",");
  if (moves.length > XD_MAX_LINE_PLIES) return null;

  const board = new Chess();
  const keys = [bookKey(board.fen())];
  const maxPly = await reader.maxPly();
  try {
    for (const uci of moves) {
      if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
      const move = board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      if (move.lan !== uci) return null;
      if (keys.length <= maxPly) keys.push(bookKey(move.after));
    }
  } catch {
    return null;
  }
  if (bookKey(board.fen()) !== key) return null;

  // Look for a deep prefix with logarithmically many reads. Transpositions can
  // create gaps in tree membership, but any indexed prefix supplies candidates.
  let low = 0;
  let high = keys.length - 1;
  let deepest = null;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const position = await reader.position(keys[mid]);
    if (position) {
      deepest = position;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return deepest;
}
