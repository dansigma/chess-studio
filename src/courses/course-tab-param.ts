// SIG-1702: the returning student's course tab lives in the page address
// (`?aba=sobre`) so the presentation can be linked directly, following the
// `?capitulo=N` pattern in chapter-param.ts. Absent (or any other value)
// means the default "Capítulos" tab.

export const COURSE_TAB_PARAM = "aba";
export const COURSE_TAB_ABOUT = "sobre";

export type CourseTab = "capitulos" | "sobre";

/** URL value → course tab; anything but "sobre" is the chapters tab. */
export function courseTab(value: string | null | undefined): CourseTab {
  return value === COURSE_TAB_ABOUT ? "sobre" : "capitulos";
}

/**
 * `href` with the `aba` param set for the about tab and removed for the
 * default chapters tab. Other params (capitulo, linhas) are preserved.
 */
export function withCourseTab(href: string, tab: CourseTab): string {
  const queryStart = href.indexOf("?");
  const path = queryStart === -1 ? href : href.slice(0, queryStart);
  const params = new URLSearchParams(queryStart === -1 ? "" : href.slice(queryStart + 1));
  if (tab === "sobre") {
    params.set(COURSE_TAB_PARAM, COURSE_TAB_ABOUT);
  } else {
    params.delete(COURSE_TAB_PARAM);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}
