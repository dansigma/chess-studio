"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { formatSan, sideFromFen } from "@/src/chess/move-notation";
import { getFenAt, getNodeAt } from "@/src/chess/tree";
import { tLibrary } from "@/src/i18n/library-strings";
import { tRepertoire } from "@/src/i18n/repertoire-strings";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { preparationColor } from "@/src/lib/prep/preparation-import";
import { selectRepertoireBoard } from "@/src/store/slices/selectors";
import type { BoardOrientation, BoardSession } from "@/src/store/slices/types";
import { useStudioStore } from "@/src/store/studio-store";
import { openBoardPanel } from "../dock-api";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { VariationConflictDialog } from "./AddVariationDialog";

export function AddPreparationDialog({ source, color, onClose }: {
  source: BoardSession;
  color: BoardOrientation;
  onClose: () => void;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const notation = useStudioStore((state) => state.settings.moveNotation);
  const boards = useStudioStore((state) => state.boards);
  const pending = useStudioStore((state) => state.pendingVariationMerge);
  const [candidateId, setCandidateId] = useState("");
  const target = selectRepertoireBoard({ boards }, color);
  const hasTarget = target && !preparationColor(target);
  const candidates = boards.filter((board) => !board.repertoireColor && !preparationColor(board));
  const selected = getNodeAt(source.tree, source.path);
  const move = selected && formatSan(selected.san, notation, sideFromFen(getFenAt(source.tree, source.path.slice(0, -1))));

  function finish(board: BoardSession | null) {
    if (board) openBoardPanel(board.id, board.title);
    if (!useStudioStore.getState().pendingVariationMerge) onClose();
  }

  function markBoard() {
    const store = useStudioStore.getState();
    if (store.boards.some((board) => board.id === candidateId && !board.repertoireColor && !preparationColor(board))) {
      store.setBoardRepertoire(candidateId, color);
    }
  }

  function createBoard() {
    const store = useStudioStore.getState();
    store.newBoard();
    const board = useStudioStore.getState().active();
    store.renameBoard(board.id, tPanels(locale, `repertoire.boardTitle.${color}`));
    store.setBoardRepertoire(board.id, color);
    if (board.orientation !== color) store.flip();
  }

  if (pending?.preparation) {
    return (
      <VariationConflictDialog
        pending={pending}
        locale={locale}
        onComplete={finish}
        onCancel={() => {
          useStudioStore.getState().cancelVariationMerge();
          onClose();
        }}
      />
    );
  }

  const add = (line: boolean) => finish(useStudioStore.getState().addPreparationToRepertoire(source.id, line ? source.path : []));

  return createPortal(
    <Dialog
      title={tRepertoire(locale, "preparation.add")}
      onClose={onClose}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{tRepertoire(locale, "variation.mergeCancel")}</Button>
        {!hasTarget && (candidates.length ? (
          <Button variant="primary" disabled={!candidates.some((board) => board.id === candidateId)} onClick={markBoard}>
            {tRepertoire(locale, "preparation.mark")}
          </Button>
        ) : (
          <Button variant="primary" onClick={createBoard}>{tPanels(locale, "repertoire.createBoard")}</Button>
        ))}
      </>}
    >
      {hasTarget ? (
        <div className="flex flex-wrap gap-2 pt-2">
          <Button variant="primary" onClick={() => add(false)}>{tRepertoire(locale, "preparation.whole")}</Button>
          {move && <Button variant="secondary" onClick={() => add(true)}>{tRepertoire(locale, "preparation.line", { move })}</Button>}
        </div>
      ) : (
        <div className="space-y-3">
          <p>{tLibrary(locale, "library.dossier.gaps.noRepertoire", { color: tLibrary(locale, `library.chip.${color}`) })}</p>
          {candidates.length > 0 && (
            <select
              aria-label={tRepertoire(locale, "preparation.choose")}
              className="w-full rounded border border-studio-border bg-studio-elevated px-2 py-1 text-studio-fg"
              value={candidateId}
              onChange={(event) => setCandidateId(event.target.value)}
            >
              <option value="">{tRepertoire(locale, "preparation.choose")}</option>
              {candidates.map((board) => <option key={board.id} value={board.id}>{board.title}</option>)}
            </select>
          )}
        </div>
      )}
    </Dialog>,
    document.body,
  );
}
