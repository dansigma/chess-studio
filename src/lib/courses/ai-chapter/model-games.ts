import type { CourseColor } from "@/src/courses/types";
import type { ExplorerGameRow } from "@/src/lib/explorer-types";
import type { ChapterModelGame, ChapterTreeNode } from "./types";

export function selectModelGameNodes(root: ChapterTreeNode): ChapterTreeNode[] {
  const divergences: ChapterTreeNode[] = [];
  const endings: ChapterTreeNode[] = [];
  function visit(node: ChapterTreeNode): ChapterTreeNode {
    const continuations = node.children.filter((child) => child.role === "main")
      .sort((a, b) => b.games - a.games);
    if (node !== root && continuations.length > 1) divergences.push(node);
    if (continuations.length === 0) {
      if (node !== root && node.transposesTo === null && node.games > 0) endings.push(node);
      return node;
    }
    const [main, ...alternatives] = continuations;
    const mainEnding = visit(main);
    for (const alternative of alternatives) visit(alternative);
    return mainEnding;
  }
  const mainEnding = visit(root);
  // Reserve slots for the root and trunk ending before ranking divergences and other endings.
  divergences.sort((a, b) => b.games - a.games);
  endings.sort((a, b) => b.games - a.games);
  return [...new Set([
    root,
    ...(endings.includes(mainEnding) ? [mainEnding] : []),
    ...divergences.slice(0, 2),
    ...endings,
    ...divergences,
  ])].slice(0, 5);
}

/** "Carlsen, Magnus" cites as "Carlsen"; a name without a comma is cited whole. */
function citedName(name: string) {
  return name.split(",")[0].trim();
}

export function pickModelGame(
  rows: readonly ExplorerGameRow[],
  side: CourseColor,
  usedIds: ReadonlySet<string>,
): ChapterModelGame | undefined {
  const score = (row: ExplorerGameRow) =>
    Math.min(row.whiteRating ?? 0, row.blackRating ?? 0) +
    (row.winner === side ? 200 : row.winner === "draw" ? 100 : 0);
  for (const row of [...rows].sort((a, b) => score(b) - score(a))) {
    const { id, year, winner: result } = row;
    const white = row.whiteName.trim();
    const black = row.blackName.trim();
    const event = row.event?.trim();
    if (usedIds.has(id) || !white || !black || !event || !result ||
        year === null || !Number.isInteger(year) || year < 1000 || year > 9999) continue;
    return { id, white, black, year, event, result, citation: `${citedName(white)}–${citedName(black)}, ${year}` };
  }
}
