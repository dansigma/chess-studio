import type { DockviewApi } from "dockview-react";
import { isBoardPanelId, isExplorerPanelId, isPlayerGamesPanelId } from "./dock-layout";

/** Dock tab strip height (`--dv-tabs-and-actions-container-height`). */
const TAB_STRIP = 32;
/** dockview's own floor for a group (MINIMUM_DOCKVIEW_GROUP_PANEL_HEIGHT). */
const DOCKVIEW_GROUP_FLOOR = 100;

/**
 * SIG-1197: the least content height each panel needs to stay usable when a
 * group is dragged small — engine: its control row + one line; notation:
 * header row + a few moves; explorer: its two header rows + a few moves.
 */
const PANEL_MIN_CONTENT: Array<[(id: string) => boolean, number]> = [
  [(id) => id === "engine" || id === "plentychess", 32 + 28],
  [(id) => id === "notation", 120],
  [(id) => id === "explorer" || id.startsWith("explorer:"), 140],
];

/** Minimum group height for the panels it holds, or null for dockview's default. */
export function groupMinimumHeight(panelIds: readonly string[]): number | null {
  let content = 0;
  for (const id of panelIds) {
    for (const [matches, height] of PANEL_MIN_CONTENT) {
      if (matches(id)) {
        content = Math.max(content, height);
      }
    }
  }
  if (content === 0) {
    return null;
  }
  return Math.max(DOCKVIEW_GROUP_FLOOR, content + TAB_STRIP);
}

/**
 * SIG-1746: the least width each panel needs to stay readable — the board
 * keeps its squares legible, the explorer its move/share/bar columns, the
 * games table its player columns (see GamesPanel's own column hiding below
 * these floors). A group holding several panels takes the widest floor.
 */
const PANEL_MIN_WIDTH: Array<[(id: string) => boolean, number]> = [
  [(id) => isBoardPanelId(id), 360],
  [(id) => id === "explorer" || isExplorerPanelId(id), 300],
  [(id) => id === "games" || id === "fileGames" || isPlayerGamesPanelId(id), 300],
  [
    (id) =>
      id === "notation" ||
      id === "engine" ||
      id === "plentychess" ||
      id === "evalGraph" ||
      id === "review" ||
      id === "insights" ||
      id === "repertoire" ||
      id === "myStats" ||
      id === "positionSearch" ||
      id === "prepWeapons" ||
      id === "opponentPrep" ||
      id === "player-explorer" ||
      id.startsWith("player:"),
    280,
  ],
];

/** Minimum group width for the panels it holds, or null for dockview's default. */
export function groupMinimumWidth(panelIds: readonly string[]): number | null {
  let minimum: number | null = null;
  for (const id of panelIds) {
    for (const [matches, width] of PANEL_MIN_WIDTH) {
      if (matches(id)) {
        minimum = Math.max(minimum ?? 0, width);
      }
    }
  }
  return minimum;
}

const applied = new WeakMap<object, string>();

/**
 * Below this dock width the width floors scale down proportionally: the
 * floors of a full preset sum to ~966px (board 360 + explorer/games 300
 * each), which a narrower window cannot satisfy — dockview would keep the
 * floors and push the right column off-screen instead of squeezing (the
 * pre-1746 behavior at small widths). Scaling keeps every group visible;
 * the panels' own compact forms take over from there.
 */
const WIDTH_FLOOR_FULL_WIDTH = 1000;

/**
 * Sets each group's minimum height and width from the panels inside it. Only
 * writes when a value changes, so calling it from `onDidLayoutChange` cannot
 * loop. The constraints are not part of the saved layout: saved layouts open
 * as they were and pick the floors up at runtime.
 */
export function applyGroupMinimums(api: DockviewApi, containerWidth?: number): void {
  // Callers racing dockview's own resize observer pass the container's fresh
  // clientWidth; the api width may still hold the previous size then.
  const width = containerWidth ?? api.width;
  const widthScale = width > 0 ? Math.min(1, width / WIDTH_FLOOR_FULL_WIDTH) : 1;
  for (const group of api.groups) {
    const panelIds = group.panels.map((panel) => panel.id);
    const desiredWidth = groupMinimumWidth(panelIds);
    const minimumWidth =
      desiredWidth === null
        ? null
        : Math.max(DOCKVIEW_GROUP_FLOOR, Math.round(desiredWidth * widthScale));
    const minimumHeight = groupMinimumHeight(panelIds);
    const key = `${minimumWidth ?? ""}x${minimumHeight ?? ""}`;
    if (applied.get(group) === key) {
      continue;
    }
    applied.set(group, key);
    group.api.setConstraints({
      minimumWidth: minimumWidth ?? DOCKVIEW_GROUP_FLOOR,
      minimumHeight: minimumHeight ?? DOCKVIEW_GROUP_FLOOR,
    });
  }
}
