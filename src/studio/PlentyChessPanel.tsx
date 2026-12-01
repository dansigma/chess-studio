"use client";

import { supportsPlentyChess } from "@/src/engine/plentychess";
import { tReview } from "@/src/chess/review-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { PlentyChessBlock } from "./PlentyChessBlock";

/**
 * Standalone dock tab for PlentyChess when `plentychessView === "tab"`.
 */
export function PlentyChessPanel() {
  const locale = useStudioStore((state) => state.settings.locale);
  const retryActive = useStudioStore((state) => state.retry.active);
  const plentychessEnabled = useStudioStore((state) => state.settings.plentychessEnabled);
  const plentychessView = useStudioStore((state) => state.settings.plentychessView);

  if (retryActive) {
    return (
      <div
        role="status"
        data-engine-hidden=""
        className="flex h-full items-center justify-center bg-studio-panel px-3 text-center text-dense text-studio-faint"
      >
        {tReview(locale, "retry.engineHidden")}
      </div>
    );
  }

  if (!plentychessEnabled || plentychessView !== "tab" || !supportsPlentyChess()) {
    return null;
  }

  return <PlentyChessBlock mode="tab" />;
}
