// SIG-1718: sideline commentary in the move panel: each sideline renders as
// its move sequence (SAN with numbers) with each move's author comment;
// sub-sidelines nest inside the move they branch from.
// SIG-1798: when the owner passes a sideline trail, each sideline move that
// carries a position becomes a real button putting that exact position (and
// the author's marks on it) on the board; entering/exiting moves is tracked
// as a trail so returning restores the branching position. Without a trail
// callback (static text, review reveal) sidelines stay plain reading text.
// Server-compatible (no hooks) so LessonStaticText can use it too; the
// optional localized heading is omitted there (course data only).
import { formatSanForLocale } from "@/src/chess/move-notation";
import type { SiteLocale } from "@/src/i18n/locale";
import type { LessonSidelineMove } from "../lesson.ts";
import {
  pushSidelineTrail,
  sidelineTrailEntry,
  type SidelineTrail,
  type SidelineTrailEntry,
} from "./commentary-model.ts";
import { tCommentary } from "./commentary-strings.ts";

// Same semibold treatment as the main move tokens (SIG-1700); sideline
// reading stays quieter than the main line around it.
const SIDELINE_MOVE_BUTTON =
  "rounded-[5px] px-1 py-0.5 text-left font-semibold text-studio-fg hover:bg-studio-hover-strong";

function nextTrail(
  trail: SidelineTrail,
  entry: SidelineTrailEntry,
): SidelineTrail {
  const existing = trail.findIndex((item) => item.id === entry.id);
  // Clicking a position already on the trail (an ancestor of the deepest
  // browsed sideline) steps the board back to it instead of pushing again.
  return existing >= 0 ? trail.slice(0, existing + 1) : pushSidelineTrail(trail, entry);
}

function SidelineSequence({
  moves,
  depth,
  locale = "en",
  branchStep,
  path,
  trail,
  onTrailChange,
}: {
  moves: LessonSidelineMove[];
  depth: number;
  locale?: SiteLocale;
  /** Main-line step of the position the root sideline branched from. */
  branchStep: number;
  /** Stable render path of this sequence (ids for trail + focus lookup). */
  path: string;
  trail?: SidelineTrail;
  onTrailChange?: (next: SidelineTrail) => void;
}) {
  return (
    <ol className={depth > 0 ? "ml-4 border-l border-studio-border-subtle pl-3" : undefined}>
      {moves.map((move, index) => {
        const movePath = `${path}.${index}`;
        const san = formatSanForLocale(move.san, locale);
        const label = `${move.label} ${san}`;
        const entry =
          trail && onTrailChange
            ? sidelineTrailEntry(move, branchStep, movePath, locale)
            : null;
        const active = entry ? trail?.some((item) => item.id === entry.id) : false;
        return (
          <li key={`${move.label}-${move.san}-${index}`}>
            <p>
              {entry ? (
                <button
                  type="button"
                  data-sideline-id={entry.id}
                  aria-current={active ? "true" : undefined}
                  aria-label={tCommentary(locale, "course.commentary.showSidelinePosition", {
                    move: label,
                  })}
                  onClick={() => onTrailChange?.(nextTrail(trail ?? [], entry))}
                  className={`${SIDELINE_MOVE_BUTTON} ${
                    active ? "bg-studio-accent-move text-studio-accent-fg" : ""
                  }`}
                >
                  {label}
                </button>
              ) : (
                <span className="font-semibold text-studio-fg">
                  {/* SIG-1758: display only; sideline SAN stays English in the frames. */}
                  {label}
                </span>
              )}
              {move.comment ? <span> {move.comment}</span> : null}
            </p>
            {move.variations.map((variation, variationIndex) => (
              <SidelineSequence
                key={variationIndex}
                moves={variation}
                depth={depth + 1}
                locale={locale}
                branchStep={branchStep}
                path={`${movePath}.${variationIndex}`}
                trail={trail}
                onTrailChange={onTrailChange}
              />
            ))}
          </li>
        );
      })}
    </ol>
  );
}

export function LessonSidelines({
  sidelines,
  heading,
  className,
  locale = "en",
  branchStep = 0,
  sidelineTrail,
  onSidelineTrailChange,
}: {
  sidelines?: LessonSidelineMove[][];
  /** Localized caption shown once above the first sideline; omit for none. */
  heading?: string;
  className?: string;
  /** SIG-1758: display locale for sideline SAN; defaults to English. */
  locale?: SiteLocale;
  /**
   * SIG-1798: main-line step of the branching position. Required for
   * correct return targets whenever the trail callbacks are passed.
   */
  branchStep?: number;
  /** SIG-1798: entered sideline positions, deepest last. */
  sidelineTrail?: SidelineTrail;
  /** SIG-1798: called with the next trail when a sideline move is selected. */
  onSidelineTrailChange?: (next: SidelineTrail) => void;
}) {
  if (!sidelines?.length) {
    return null;
  }
  return (
    <div data-lesson-sidelines="" className={className}>
      {heading ? (
        <p className="text-caption font-semibold text-studio-muted">{heading}</p>
      ) : null}
      {sidelines.map((sequence, index) => (
        <SidelineSequence
          key={index}
          moves={sequence}
          depth={0}
          locale={locale}
          branchStep={branchStep}
          path={`${index}`}
          trail={sidelineTrail}
          onTrailChange={onSidelineTrailChange}
        />
      ))}
    </div>
  );
}
