import { Chess } from "chess.js";
import { fenKey, type GameTree } from "../chess/tree.ts";

/** Match repertoire position identity, with chess.js canonical FEN fields. */
export function catalogPositionKey(value: string): string | null {
  if (value.length > 128) return null;
  const fields = value.trim().split(/\s+/);
  if (fields.length !== 4 && fields.length !== 6) return null;
  try {
    return fenKey(new Chess(`${fenKey(value)} 0 1`).fen());
  } catch {
    return null;
  }
}

export function addCoursePositionKeys(keys: Set<string>, tree: GameTree): void {
  const start = catalogPositionKey(tree.startFen);
  if (start) keys.add(start);
  const pending = [...tree.children];
  while (pending.length) {
    const node = pending.pop()!;
    keys.add(fenKey(node.fen));
    pending.push(...node.children);
  }
}
