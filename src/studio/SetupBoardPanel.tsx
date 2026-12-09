"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useActiveBoard } from "@/src/store/hooks";
import { useStudioStore } from "@/src/store/studio-store";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { getFenAt, START_FEN } from "@/src/chess/tree";
import { buildSetupFen, emptySetupPosition, parseSetupFen, setupFenError } from "@/src/chess/setup-fen";
import { publishVisibleFen } from "@/src/chess/copy-board";
import { Button, IconButton } from "./ui/Button";
import { PositionEditor } from "./PositionEditor";

/**
 * SIG-1748: the setup panel enables the PositionEditor advanced controls
 * (castling checkboxes + en passant selector, kept in sync with the FEN
 * field) and offers one-click empty-board / starting-position presets.
 * Presets go through the same parent `fen` state Apply validates, so an
 * empty board shows the existing error UI and disables Apply until kings
 * are placed.
 */
export function SetupBoardPanel() {
  const board = useActiveBoard();
  const settings = useStudioStore((state) => state.settings);
  const locale = settings.locale;
  const applySetupFen = useStudioStore((state) => state.applySetupFen);
  const setSetupMode = useStudioStore((state) => state.setSetupMode);
  const sourceFen = getFenAt(board.tree, board.path);
  const [fen, setFen] = useState(() => buildSetupFen(parseSetupFen(sourceFen)));
  const error = setupFenError(fen);

  useEffect(() => {
    publishVisibleFen(fen);
    return () => publishVisibleFen(null);
  }, [fen]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-studio-panel">
      <div className="flex flex-wrap items-center gap-1.5 border-b border-studio-border px-2 py-1.5">
        <Button size="sm" onClick={() => setFen(buildSetupFen(emptySetupPosition()))}>
          {tPanels(locale, "panels.setup.emptyBoard")}
        </Button>
        <Button size="sm" onClick={() => setFen(buildSetupFen(parseSetupFen(START_FEN)))}>
          {tPanels(locale, "panels.setup.startPosition")}
        </Button>
      </div>
      <PositionEditor
        advanced
        value={fen}
        onChange={setFen}
        error={error ? error.replace(/^Error:\s*/, "") : null}
        locale={locale}
        orientation={board.orientation}
        boardTheme={settings.boardTheme}
        pieceSet={settings.pieceSet}
        showCoordinates={settings.showCoordinates}
        showMaterialBalance={settings.showMaterialBalance}
        boardId={`setup-${board.id}`}
        className="flex min-h-0 w-full flex-1 flex-col overflow-hidden bg-studio-panel"
        toolbarStart={
          <Button size="sm" variant="primary" disabled={Boolean(error)} onClick={() => applySetupFen(fen)}>
            {tPanels(locale, "panels.setup.apply")}
          </Button>
        }
        toolbarEnd={
          <IconButton label={tPanels(locale, "panels.setup.close")} className="ml-auto" onClick={() => setSetupMode(false)}>
            <X size={15} />
          </IconButton>
        }
      />
    </div>
  );
}
