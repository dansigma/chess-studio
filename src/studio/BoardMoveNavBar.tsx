import { continuationsAt, type GameTree, type Path } from "@/src/chess/tree";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { MoveNavBar } from "./ui/MoveNavBar";

export function BoardMoveNavBar({
  tree,
  path,
  locale,
  onStart,
  onBack,
  onForward,
  onEnd,
}: {
  tree: GameTree;
  path: Path;
  locale: SiteLocale;
  onStart: () => void;
  onBack: () => void;
  onForward: () => void;
  onEnd: () => void;
}) {
  const atStart = path.length === 0;
  const atEnd = continuationsAt(tree, path).length === 0;

  return (
    <MoveNavBar
      atStart={atStart}
      canForward={!atEnd}
      canEnd={!atEnd}
      labels={{
        start: tPanels(locale, "panels.board.moveNavStart"),
        back: tPanels(locale, "panels.board.moveNavBack"),
        forward: tPanels(locale, "panels.board.moveNavForward"),
        end: tPanels(locale, "panels.board.moveNavEnd"),
      }}
      onStart={onStart}
      onBack={onBack}
      onForward={onForward}
      onEnd={onEnd}
    />
  );
}
