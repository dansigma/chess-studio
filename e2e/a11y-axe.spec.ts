import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

/**
 * SIG-1745: axe gate for the public pages. Runs wcag2a/aa, wcag21a/aa,
 * wcag22aa and best-practice rules (the set the original audit used, so
 * heading-order / landmark / skip-link rules are covered) and fails only
 * on serious or critical violations. Tap targets are additionally
 * asserted at 390px width (WCAG 2.2 asks for >= 24x24px; axe's own
 * target-size rule exempts inline links, so it is measured directly
 * here), and /puzzles CLS must stay under 0.1.
 *
 * Course/lesson checks discover the first published course (and its
 * first line) from the catalog at runtime and self-skip when the server
 * has no published courses (the default CI build has no Supabase data).
 */

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

async function expectNoSeriousAxeViolations(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
  const blocking = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  const detail = blocking
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" >> ")).join("; ")}`)
    .join("\n");
  expect(blocking, `${label} serious/critical axe violations:\n${detail}`).toEqual([]);
}

async function expectSkipLinkTarget(page: Page) {
  const skip = page.locator('header a[href="#main-content"]');
  await expect(skip).toHaveCount(1);
  const main = page.locator("main#main-content");
  await expect(main).toHaveCount(1);
  await expect(main).toHaveAttribute("tabindex", "-1");
}

type SmallTarget = { text: string; w: number; h: number };

async function smallTapTargets(page: Page): Promise<SmallTarget[]> {
  return page.evaluate(() => {
    const small: SmallTarget[] = [];
    const selector =
      'a[href], button, input, select, textarea, summary, [role="button"], [role="radio"], [role="tab"]';
    for (const el of document.querySelectorAll(selector)) {
      // The skip link is a deliberate 1px visually-hidden target until focused.
      if (el.getAttribute("href") === "#main-content") continue;
      if (el.closest('[aria-hidden="true"]')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      if ((el as HTMLButtonElement).disabled) continue;
      if (rect.width < 24 || rect.height < 24) {
        small.push({
          text: (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().slice(0, 60),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        });
      }
    }
    return small;
  });
}

async function expectTapTargetsAt390(page: Page, path: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path, { waitUntil: "networkidle" }).catch(() => {});
  await page.locator("main").waitFor({ state: "visible" });
  await page.waitForTimeout(500);
  const small = await smallTapTargets(page);
  expect(small, `tap targets under 24px on ${path} at 390px: ${JSON.stringify(small)}`).toEqual([]);
}

const PUBLIC_PAGES = [
  { path: "/", label: "home" },
  { path: "/courses", label: "courses catalog" },
  { path: "/puzzles", label: "puzzles dashboard" },
  { path: "/login", label: "login" },
  { path: "/termos", label: "terms" },
  { path: "/privacidade", label: "privacy" },
];

for (const { path, label } of PUBLIC_PAGES) {
  test(`axe: no serious/critical violations on ${label} (${path})`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto(path, { waitUntil: "networkidle" }).catch(() => {});
    await page.locator("main#main-content").waitFor({ state: "visible" });
    await expectSkipLinkTarget(page);
    await expectNoSeriousAxeViolations(page, path);
    await expectTapTargetsAt390(page, path);
  });
}

/** First published-course href (`/courses/<slug>`) linked from /courses. */
async function firstCourseHref(page: Page): Promise<string | null> {
  await page.goto("/courses", { waitUntil: "networkidle" }).catch(() => {});
  await page.locator("main").waitFor({ state: "visible" });
  return page.evaluate(() => {
    for (const a of document.querySelectorAll('main a[href^="/courses/"]')) {
      const href = a.getAttribute("href") ?? "";
      if (/^\/courses\/[^/]+$/.test(href)) return href;
    }
    return null;
  });
}

test("axe: no serious/critical violations on a course page", async ({ page }) => {
  test.setTimeout(180_000);
  const courseHref = await firstCourseHref(page);
  test.skip(!courseHref, "no published course on this server to audit");
  await page.goto(courseHref!, { waitUntil: "networkidle" }).catch(() => {});
  await page.locator("main#main-content").waitFor({ state: "visible" });
  await expectSkipLinkTarget(page);
  await expectNoSeriousAxeViolations(page, courseHref!);
  await expectTapTargetsAt390(page, courseHref!);
});

test("axe: no serious/critical violations on a lesson page", async ({ page }) => {
  test.setTimeout(180_000);
  const courseHref = await firstCourseHref(page);
  test.skip(!courseHref, "no published course on this server to audit");
  await page.goto(courseHref!, { waitUntil: "networkidle" }).catch(() => {});
  await page.locator("main").waitFor({ state: "visible" });
  const lessonHref = await page.evaluate(() => {
    const marked = document.querySelector('main a[data-line-open]');
    if (marked) return marked.getAttribute("href");
    for (const a of document.querySelectorAll('main a[href^="/courses/"]')) {
      const href = a.getAttribute("href") ?? "";
      if (/^\/courses\/[^/]+\/[^/]+$/.test(href) && !href.endsWith("/revisar")) return href;
    }
    return null;
  });
  test.skip(!lessonHref, "no lesson link on the first course page");
  await page.goto(lessonHref!, { waitUntil: "networkidle" }).catch(() => {});
  await page.locator("main#main-content").waitFor({ state: "visible" });
  await expectSkipLinkTarget(page);
  await expectNoSeriousAxeViolations(page, lessonHref!);
  await expectTapTargetsAt390(page, lessonHref!);
});

test("/puzzles CLS stays below 0.1 while the dashboard loads", async ({ page }) => {
  test.setTimeout(180_000);
  // Registered once: it runs again on every navigation and resets the
  // shift list, so each viewport below measures a fresh page load.
  await page.addInitScript(() => {
    const w = window as unknown as { __clsShifts?: number[] };
    w.__clsShifts = [];
    try {
      const observer = new PerformanceObserver((list) => {
        for (const raw of list.getEntries()) {
          const entry = raw as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
          if (!entry.hadRecentInput && typeof entry.value === "number") w.__clsShifts!.push(entry.value);
        }
      });
      observer.observe({ type: "layout-shift", buffered: true });
    } catch {
      // layout-shift unsupported: the total below stays 0.
    }
  });
  for (const viewport of [
    { width: 1280, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/puzzles", { waitUntil: "networkidle" }).catch(() => {});
    await page.locator("main#main-content").waitFor({ state: "visible" });
    // Let the progress/catalog fetch settle and any shift report flush.
    await expect
      .poll(async () => page.evaluate(() => document.querySelector("main")?.getAttribute("aria-busy")), {
        timeout: 15_000,
      })
      .toBe("false");
    await page.waitForTimeout(1_000);
    const cls = await page.evaluate(() => {
      const w = window as unknown as { __clsShifts?: number[] };
      return (w.__clsShifts ?? []).reduce((sum, value) => sum + value, 0);
    });
    expect(cls, `/puzzles CLS at ${viewport.width}px`).toBeLessThan(0.1);
  }
});
