"use client";

import { useCallback, useState } from "react";
import type { SiteLocale } from "@/src/i18n/locale.ts";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { useStudioStore } from "@/src/store/studio-store";
import { Button } from "../ui/Button";
import type { PullLiveMovesResult } from "./pull-live-moves";
import { useLiveFollow } from "./use-live-follow";

type Feedback = { key: string; tone: "error"; text: string };

/**
 * SIG-1406 / SIG-1658: shown in the Notation panel when the active board was opened from a
 * live broadcast game. Provides an on/off "Ao vivo" toggle that automatically merges
 * incoming mainline moves without clobbering local variations.
 */
export function NotationLiveSyncBar({
  boardId,
  liveSource,
  locale,
}: {
  boardId: string;
  liveSource: { roundId: string; gameId: string };
  locale: SiteLocale;
}) {
  const sourceKey = `${boardId}:${liveSource.roundId}:${liveSource.gameId}`;
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const visibleFeedback = feedback?.key === sourceKey ? feedback : null;

  const following = useStudioStore((s) => {
    const board = s.boards.find((b) => b.id === boardId);
    if (!board) {
      return false;
    }
    return board.liveFollow ?? !(board.headers.Result && board.headers.Result !== "*");
  });

  const handleResult = useCallback(
    (result: PullLiveMovesResult) => {
      if (result.status === "diverged") {
        useStudioStore.getState().setLiveFollow(boardId, false);
        setFeedback({ key: sourceKey, tone: "error", text: tPanels(locale, "notation.live.diverged") });
      } else if (result.status === "error") {
        setFeedback({ key: sourceKey, tone: "error", text: tPanels(locale, "notation.live.error") });
      } else {
        setFeedback(null);
        if (result.finished) {
          useStudioStore.getState().setLiveFollow(boardId, false);
        }
      }
    },
    [boardId, locale, sourceKey],
  );

  useLiveFollow({
    boardId,
    roundId: liveSource.roundId,
    gameId: liveSource.gameId,
    enabled: following,
    onResult: handleResult,
  });

  function handleToggle() {
    setFeedback(null);
    useStudioStore.getState().setLiveFollow(boardId, !following);
  }

  return (
    <div
      data-notation-live-sync=""
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-studio-border-subtle bg-studio-bg/50 px-2.5 py-1.5"
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-caption font-medium text-studio-muted">
          <span>{tPanels(locale, "notation.live.badge")}</span>
        </span>
        {visibleFeedback ? (
          <span data-live-pull-feedback="" role="status" className="truncate text-caption font-medium text-studio-danger">
            {visibleFeedback.text}
          </span>
        ) : null}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          size="sm"
          variant={following ? "secondary" : "ghost"}
          aria-pressed={following}
          data-live-follow-toggle=""
          onClick={handleToggle}
          className="h-6 px-2 text-caption"
        >
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${following ? "bg-studio-success" : "bg-studio-muted/40"}`}
            aria-hidden="true"
          />
          <span>{tPanels(locale, "notation.live.backToLive")}</span>
        </Button>
      </div>
    </div>
  );
}
