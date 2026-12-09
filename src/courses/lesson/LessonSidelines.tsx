// SIG-1718: sideline commentary as read-only text in the move panel. A
// sideline renders as its move sequence (SAN with numbers) with each move's
// author comment; sub-sidelines nest inside the move they branch from.
// No board navigation and no quiz: students only read these variations.
// Server-compatible (no hooks) so LessonStaticText can use it too; the
// optional localized heading is omitted there (course data only).
import { formatSanForLocale } from "@/src/chess/move-notation";
import type { SiteLocale } from "@/src/i18n/locale";
import type { LessonSidelineMove } from "../lesson.ts";

function SidelineSequence({
  moves,
  depth,
  locale = "en",
}: {
  moves: LessonSidelineMove[];
  depth: number;
  locale?: SiteLocale;
}) {
  return (
    <ol className={depth > 0 ? "ml-4 border-l border-studio-border-subtle pl-3" : undefined}>
      {moves.map((move, index) => (
        <li key={`${move.label}-${move.san}-${index}`}>
          <p>
            <span className="font-semibold text-studio-fg">
              {/* SIG-1758: display only; sideline SAN stays English in the frames. */}
              {`${move.label} ${formatSanForLocale(move.san, locale)}`}
            </span>
            {move.comment ? <span> {move.comment}</span> : null}
          </p>
          {move.variations.map((variation, variationIndex) => (
            <SidelineSequence
              key={variationIndex}
              moves={variation}
              depth={depth + 1}
              locale={locale}
            />
          ))}
        </li>
      ))}
    </ol>
  );
}

export function LessonSidelines({
  sidelines,
  heading,
  className,
  locale = "en",
}: {
  sidelines?: LessonSidelineMove[][];
  /** Localized caption shown once above the first sideline; omit for none. */
  heading?: string;
  className?: string;
  /** SIG-1758: display locale for sideline SAN; defaults to English. */
  locale?: SiteLocale;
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
        <SidelineSequence key={index} moves={sequence} depth={0} locale={locale} />
      ))}
    </div>
  );
}
