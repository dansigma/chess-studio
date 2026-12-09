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

test("Learn starts the quiz and a missed move comes back before results", async ({ page }) => {
  test.skip(!localSupabase || !serviceKey, "requires a migrated local Supabase with a service key");
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  const id = randomUUID();
  const slug = `quiz-test-${id}`;
  const coursePath = `/courses/${slug}`;
  const { error } = await service.from("courses").insert({
    id, slug, title: "Quiz Test", status: "published", theme: "openings", color: "white",
    access_tier: "free", summary: "Course quiz Playwright fixture.",
    chapters: [{ id: "chapter-1", title: "Main chapter", variations: [
      { id: "line-1", title: "Main line", pgn: "1. e4 e5 2. Nf3" },
      { id: "line-2", title: "Second line", pgn: "1. e4 c5 2. Nc3" },
    ] }],
  });
  expect(error).toBeNull();

  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`${coursePath}/line-1`);
    const board = page.locator('[id^="lesson-line-"][id$="-board"]');
    const mode = page.locator("[data-lesson-mode]");
    const play = async (from: string, to: string) => {
      await board.locator(`[data-square="${from}"]`).click();
      await board.locator(`[data-square="${to}"]`).click();
    };

    await expect(page.getByText("2 new moves in this line")).toBeVisible();
    await expect(page.locator("[data-lesson-guide]")).toBeVisible();
    await play("e2", "e4");
    await expect(page.locator("[data-lesson-guide]")).toBeVisible();
    await play("g1", "f3");

    await expect(mode).toHaveText("Quiz 1/2 – White to play");
    // SIG-1757: Learn just completed, so its moves are no longer new in Train.
    await expect(page.getByText("2 new moves in this line")).toHaveCount(0);
    await expect(page).toHaveURL(/\?modo=treinar$/);
    await expect(page.getByRole("link", { name: "Not now" })).toHaveAttribute("href", coursePath);
    await play("d2", "d4");
    await expect(page.getByText("d4 is not the correct move. e4 is the correct move. This position will come back.")).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(mode).toHaveText("Quiz 2/2 – White to play");
    await page.getByRole("button", { name: "Hint", exact: true }).waitFor();
    await play("g1", "f3");

    await expect(mode).toHaveText("Quiz 1/2 – White to play");
    await expect(page.locator("[data-lesson-summary]")).toHaveCount(0);
    await play("e2", "e4");

    await expect(page.getByText("Right first time: 1")).toBeVisible();
    await expect(page.getByText("Needed a retry: 1")).toBeVisible();
    // SIG-1721: this flow runs signed out — the summary invites a free
    // account, back to the course after sign-up.
    await expect(
      page.getByRole("link", {
        name: "Create a free account to save your progress and get your reviews",
      }),
    ).toHaveAttribute("href", `/login?next=${encodeURIComponent(coursePath)}&mode=signup`);
    await expect(page.getByRole("link", { name: "Next line" })).toHaveAttribute("href", `${coursePath}/line-2`);
    await expect(page.getByRole("link", { name: "Back to course" })).toHaveAttribute("href", coursePath);
    const moves = await page.evaluate((courseId) => {
      const courses = JSON.parse(localStorage.getItem("xd-course-move-progress") ?? "{}");
      const { lines, moves } = courses[courseId];
      return lines["line-1"].map((key: string) => [moves[key].reviewLevel, moves[key].mistakeCount]);
    }, id);
    expect(moves).toEqual([[0, 1], [1, 0]]);

    await page.getByRole("link", { name: "Next line" }).click();
    await expect(page.getByText("1 new move in this line")).toBeVisible();
    await expect(page.locator("[data-lesson-guide]")).toBeVisible();
    await play("b1", "c3");
    await expect(mode).toHaveText("Quiz 1/1 – White to play");
    await page.getByRole("button", { name: "Hint", exact: true }).waitFor();
    // SIG-1699: secondary lesson actions live in the header's "⋯" menu.
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Play the whole line" }).click();
    await expect(mode).toHaveText("Quiz 1/2 – White to play");
    await play("e2", "e4");
    await expect(mode).toHaveText("Quiz 2/2 – White to play");
  } finally {
    await service.from("courses").delete().eq("id", id);
  }
});
