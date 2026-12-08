import { courseThemeColorLabel } from "../catalog";
import type { CourseColor, CourseTheme } from "../types";
import type { SiteLocale } from "@/src/i18n/locale";

/**
 * SIG-1684: default cover for a course without one — "{theme} · {color}" on a
 * per-theme background built from existing studio-* tokens. Decorative: the
 * theme/colour badge (card) and the course title/aria-label (rail) already
 * carry this information, so the fallback is hidden from assistive tech.
 */
const THEME_BACKGROUNDS: Record<CourseTheme, string> = {
  openings: "bg-studio-accent-soft text-studio-accent-text",
  strategy: "bg-studio-hover-strong text-studio-fg",
  tactics: "bg-studio-warning-bg text-studio-warning-fg",
  endgames: "bg-studio-selected text-studio-fg",
};

export function CourseCoverFallback({
  theme,
  color,
  locale,
  compact = false,
}: {
  theme: CourseTheme;
  color: CourseColor;
  locale: SiteLocale;
  /** SIG-1702: small caption type for thumbnail-size covers (48–64px boxes). */
  compact?: boolean;
}) {
  return (
    <div
      aria-hidden
      data-testid="course-cover-fallback"
      data-theme={theme}
      className={`flex h-full w-full items-center justify-center ${compact ? "px-1" : "px-4"} ${THEME_BACKGROUNDS[theme]}`}
    >
      <span className={`line-clamp-2 text-center font-semibold ${compact ? "text-caption leading-tight" : "text-title"}`}>
        {courseThemeColorLabel({ theme, color }, locale)}
      </span>
    </div>
  );
}
