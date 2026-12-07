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
}: {
  theme: CourseTheme;
  color: CourseColor;
  locale: SiteLocale;
}) {
  return (
    <div
      aria-hidden
      data-testid="course-cover-fallback"
      data-theme={theme}
      className={`flex h-full w-full items-center justify-center px-4 ${THEME_BACKGROUNDS[theme]}`}
    >
      <span className="text-center text-title font-semibold tracking-wide">
        {courseThemeColorLabel({ theme, color }, locale)}
      </span>
    </div>
  );
}
