import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

// SIG-1709: the site default is now pt-BR; these specs assert the English UI,
// so seed the saved English locale explicitly.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    // Merge, so a reload keeps whatever settings the test itself saved.
    const raw = window.localStorage.getItem("studio-clone-settings");
    const saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (saved.locale === undefined) {
      window.localStorage.setItem("studio-clone-settings", JSON.stringify({ ...saved, locale: "en" }));
    }
  });
});
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceKey = process.env.SUPABASE_SECRET_KEY ?? "";
const localSupabase = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(url);

// SIG-1640: learn a line, let two days pass, then clear its due moves one by one.
test("moves learned yesterday come back as per-move reviews, with counts, badge and a retry", async ({ page }) => {
  test.skip(!localSupabase || !serviceKey, "requires a migrated local Supabase with a service key");
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  const id = randomUUID();
  const slug = `review-move-${id}`;
  const coursePath = `/courses/${slug}`;
  const { error } = await service.from("courses").insert({
    id, slug, title: "Review Move Test", status: "published", theme: "openings", color: "white",
    access_tier: "free", summary: "Per-move review Playwright fixture.",
    chapters: [{ id: "chapter-1", title: "Main chapter", variations: [
      { id: "line-1", title: "Main line", pgn: "1. e4 e5 2. Nf3" },
      { id: "line-2", title: "Second line", pgn: "1. e4 c5 2. Nc3" },
    ] }],
  });
  expect(error).toBeNull();

  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.install();
    const play = async (prefix: string, from: string, to: string) => {
      const board = page.locator(`[id^="${prefix}"]`).first();
      await board.locator(`[data-square="${from}"]`).click();
      await board.locator(`[data-square="${to}"]`).click();
    };

    // Learn line 1 (two moves, then the quiz), all answered right.
    await page.goto(`${coursePath}/line-1`);
    await play("lesson-line-", "e2", "e4");
    await play("lesson-line-", "g1", "f3");
    await expect(page.locator("[data-lesson-mode]")).toHaveText("Quiz 1/2 – White to play");
    await play("lesson-line-", "e2", "e4");
    await play("lesson-line-", "g1", "f3");
    await expect(page.getByText("Right first time: 2")).toBeVisible();

    // Nothing is due right after learning.
    await page.goto(`${coursePath}/revisar`);
    await expect(page.locator("[data-review-empty]")).toBeVisible();

    // Two days later both moves are due: the header badge, the line card and the session agree.
    await page.clock.setSystemTime(new Date(Date.now() + 2 * 24 * 3_600_000));
    await page.goto(`${coursePath}?capitulo=1`);
    // SIG-1701: full label as accessible name; visible text is icon + count below sm.
    await expect(page.locator("[data-due-reviews]")).toHaveAttribute("aria-label", "2 reviews due");
    await expect(page.locator("[data-due-reviews-count]")).toHaveText("2");
    // SIG-1690: the single due course was opened in this browser, so the badge links straight to its review.
    await expect(page.locator("[data-due-reviews]")).toHaveAttribute("href", `${coursePath}/revisar`);
    await expect(page.locator("a[data-line-review]")).toHaveText("Review 2");
    await expect(page.locator("a[data-line-review]")).toHaveAttribute("href", `${coursePath}/revisar?linha=line-1`);

    await page.locator("a[data-line-review]").click();
    const heading = page.locator("[data-review-heading]");
    await expect(heading).toHaveText("Review · 1 of 2");
    // SIG-1682: the header names the chapter and line being asked.
    await expect(page.locator("header:has([data-review-heading])").getByText("Main chapter · Main line")).toBeVisible();
    // SIG-1701: the waiting card says whose turn it is, with line + chapter and the F hint.
    await expect(page.locator("[data-review-waiting]")).toContainText("Your turn");
    await expect(page.locator("[data-review-waiting]")).toContainText("Main chapter · Main line");
    await expect(page.locator("[data-review-waiting]")).toContainText("to flip the board");
    // No hint button, no prompt: only the board.
    await expect(page.getByRole("button", { name: "Hint" })).toHaveCount(0);
    await play("review-", "e2", "e4");
    await expect(heading).toHaveText("Review · 2 of 2");
    // A wrong move pauses with the right move until Continue, then comes back at the end.
    await play("review-", "b1", "c3");
    await expect(page.getByText("Nc3 is not the correct move. Nf3 is the correct move. This position will come back.")).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(heading).toHaveText("Review · 2 of 2");
    await play("review-", "g1", "f3");

    await expect(page.getByText("Review complete")).toBeVisible();
    await expect(page.locator("[data-review-summary-line]")).toContainText("1 mistake");
    await expect(page.getByRole("link", { name: "Learn next line" })).toHaveAttribute("href", `${coursePath}/line-2`);

    const levels = await page.evaluate((courseId) => {
      const courses = JSON.parse(localStorage.getItem("xd-course-move-progress") ?? "{}");
      const { lines, moves } = courses[courseId];
      return lines["line-1"].map((key: string) => [moves[key].reviewLevel, moves[key].mistakeCount]);
    }, id);
    // e4 climbed one rung; Nf3 was missed on the first attempt and dropped back.
    expect(levels[0]).toEqual([2, 0]);
    expect(levels[1][1]).toBe(1);
    expect(levels[1][0]).toBeLessThan(2);

    // The per-line session has nothing left to ask.
    await page.goto(`${coursePath}/revisar?linha=line-1`);
    await expect(page.locator("[data-review-empty]")).toBeVisible();
  } finally {
    await service.from("courses").delete().eq("id", id);
  }
});
