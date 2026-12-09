/**
 * SIG-1745: id of the page's single `<main>`, targeted by the skip link
 * the site header renders first. Pages using `SiteHeader`/`CourseChrome`
 * put `id={MAIN_CONTENT_ID}` + `tabIndex={-1}` on their `<main>` so the
 * jump lands focus on the landmark, not just the scroll position.
 */
export const MAIN_CONTENT_ID = "main-content";

/**
 * Visually hidden until focused, when it expands over the header's
 * top-left corner. Rendered as the site header's first child so it is
 * the first focusable element on every public page (axe `skip-link`).
 */
export function SkipLink({ label }: { label: string }) {
  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      className="absolute -left-px -top-px z-50 inline-flex h-px w-px items-center overflow-hidden whitespace-nowrap rounded-md bg-studio-accent-solid px-0 text-body font-medium text-studio-accent-fg [clip:rect(0,0,0,0)] focus:left-3 focus:top-3 focus:h-auto focus:min-h-11 focus:w-auto focus:px-3 focus:py-2 focus:[clip:auto] focus:outline-none focus:ring-2 focus:ring-studio-fg"
    >
      {label}
    </a>
  );
}
