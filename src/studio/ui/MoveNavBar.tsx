import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { IconButton } from "./Button";

export type MoveNavLabels = {
  start: string;
  back: string;
  forward: string;
  end: string;
};

/**
 * SIG-1698: the start/back/forward/end bar shown under a board. Tree-agnostic,
 * so the Studio (`BoardMoveNavBar`) and the Courses study views share one look.
 * `canBack` defaults to `!atStart`.
 */
export function MoveNavBar({
  atStart,
  canBack = !atStart,
  canForward,
  canEnd,
  labels,
  onStart,
  onBack,
  onForward,
  onEnd,
}: {
  atStart: boolean;
  canBack?: boolean;
  canForward: boolean;
  canEnd: boolean;
  labels: MoveNavLabels;
  onStart: () => void;
  onBack: () => void;
  onForward: () => void;
  onEnd: () => void;
}) {
  return (
    <div className="grid min-w-0 select-none grid-cols-4 items-center gap-0.5 rounded-lg border border-studio-border-subtle bg-studio-elevated px-1 [&>button]:max-w-full">
      <IconButton size="lg" label={labels.start} shortcut="Home" disabled={atStart} onClick={onStart}>
        <ChevronsLeft size={18} />
      </IconButton>
      <IconButton size="lg" label={labels.back} shortcut="←" disabled={!canBack} onClick={onBack}>
        <ChevronLeft size={18} />
      </IconButton>
      <IconButton size="lg" label={labels.forward} shortcut="→" disabled={!canForward} onClick={onForward}>
        <ChevronRight size={18} />
      </IconButton>
      <IconButton size="lg" label={labels.end} shortcut="End" disabled={!canEnd} onClick={onEnd}>
        <ChevronsRight size={18} />
      </IconButton>
    </div>
  );
}
