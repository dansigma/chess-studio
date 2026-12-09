import { expect, test, type Locator, type Page } from "@playwright/test";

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
import { Chess } from "chess.js";

/**
 * SIG-945: end-to-end behaviour of the puzzle trainer.
 *
 * `Trainer.tsx` was split into the session/scoring/feedback hooks plus
 * `PuzzleBoard` and `PuzzlePanel`. These specs are the durable form of that
 * refactor's "zero behaviour change" claim: they drive a production build, so
 * the extracted modules are exercised together through the real UI rather
 * than through the exported pure helpers alone.
 *
 * Puzzle selection is random (a window of the four closest rated puzzles), so
 * each test reads the board's puzzle id, fetches that puzzle from
 * `/api/puzzles` and replays its line to work out the squares to click.
 */

interface ApiPuzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  themes?: string[];
}

/** SIG-1722: themes with a goal sentence; only these reveal after an attempt. */
const GOAL_THEMES = new Set([
  "mateIn1",
  "mateIn2",
  "promotion",
  "fork",
  "pin",
  "skewer",
  "discoveredAttack",
  "backRank",
  "sacrifice",
  "mate",
]);

function expectedRevealCount(puzzle: ApiPuzzle): number {
  return (puzzle.themes ?? []).some((theme) => GOAL_THEMES.has(theme)) ? 1 : 0;
}

interface SquareMove {
  from: string;
  to: string;
  promotion?: string;
}

function board(page: Page): Locator {
  return page.locator('[id^="puzzle-"][id$="-board"]');
}

function panel(page: Page): Locator {
  return page.locator("section").filter({ has: page.locator('[aria-live="polite"]') });
}

/** SIG-1235: the end-of-session summary replaces the panel (it has no live region). */
function summary(page: Page): Locator {
  return page.getByRole("region", { name: "Session summary" });
}

function bubbleTitle(page: Page): Locator {
  return panel(page).locator('[aria-live="polite"] p').first();
}

/**
 * The floating `+xp` pill. It is a sibling of the board root, not a
 * descendant, and the panel's xp bar reuses the same colour on a `div` — so
 * this is the only `span` carrying it on the page.
 */
function award(page: Page): Locator {
  return page.locator("span.bg-studio-success");
}

async function boardPuzzleId(page: Page): Promise<string> {
  const id = await board(page).getAttribute("id");
  if (!id) {
    throw new Error("puzzle board id not found");
  }
  return id.replace(/^puzzle-/, "").replace(/-board$/, "");
}

async function currentPuzzle(page: Page): Promise<ApiPuzzle> {
  const id = await boardPuzzleId(page);
  const response = await page.request.get(`/api/puzzles?id=${encodeURIComponent(id)}`);
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as ApiPuzzle;
}

/** The solver owns the even plies of a puzzle line, matching `userTurn`. */
function solverMoves(puzzle: ApiPuzzle): SquareMove[] {
  const chess = new Chess(puzzle.fen);
  return puzzle.moves
    .map((san, ply) => ({ ply, move: chess.move(san) }))
    .filter(({ ply }) => ply % 2 === 0)
    .map(({ move }) => ({ from: move.from, to: move.to, promotion: move.promotion }));
}

/** A legal move that is neither the solution nor a mate. */
function wrongMove(puzzle: ApiPuzzle): SquareMove {
  const [solution] = solverMoves(puzzle);
  const candidate = new Chess(puzzle.fen)
    .moves({ verbose: true })
    .find((move) => !move.san.endsWith("#") && !(move.from === solution.from && move.to === solution.to));
  if (!candidate) {
    throw new Error(`no wrong move available for ${puzzle.id}`);
  }
  return { from: candidate.from, to: candidate.to, promotion: candidate.promotion };
}

async function clickMove(page: Page, move: SquareMove): Promise<void> {
  // SIG-1759: input is inert until the opponent intro (when the puzzle has
  // one) and each auto-reply land — the Hint/Solution row only renders on
  // the solver's turn, so wait for it before clicking squares.
  await expect(panel(page).getByRole("button", { name: "Hint" })).toBeVisible();
  await board(page).locator(`[data-square="${move.from}"]`).click();
  await board(page).locator(`[data-square="${move.to}"]`).click();
  if (move.promotion) {
    await page.getByTestId("promotion-picker").locator(`[data-promotion-piece="${move.promotion}"]`).click();
  }
}

async function solve(page: Page, puzzle: ApiPuzzle): Promise<void> {
  const moves = solverMoves(puzzle);
  for (let index = 0; index < moves.length; index += 1) {
    await clickMove(page, moves[index]);
    if (index < moves.length - 1) {
      // The opponent reply lands ~340ms later; the move counter is the
      // observable signal that it has.
      await expect(panel(page)).toContainText(`Move ${index + 2} of ${moves.length}`);
    }
  }
}

async function openTrainer(page: Page, mode: string): Promise<void> {
  await page.goto(`/puzzles/play?mode=${mode}`);
  await expect(board(page)).toBeVisible();
}

/** Rush renders the remaining time as `m:ss`; nothing else in the panel matches. */
async function clockSeconds(page: Page): Promise<number> {
  const text = await panel(page).innerText();
  const match = text.match(/\b(\d):(\d\d)\b/);
  if (!match) {
    throw new Error("rush clock not found");
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

test("puzzle trainer: rated solve escalates hints, awards xp and advances", async ({ page }) => {
  await openTrainer(page, "rated");
  const trainer = panel(page);
  await expect(trainer).toContainText("Rated");
  await expect(bubbleTitle(page)).toHaveText(/^(White|Black) to move$/);
  // SIG-1722: rated prompts never reveal the theme while playing.
  await expect(trainer.getByTestId("puzzle-theme-reveal")).toHaveCount(0);

  const hint = trainer.getByRole("button", { name: "Hint" });
  await hint.click();
  await expect(bubbleTitle(page)).toHaveText(/^(White|Black) to move$/);
  await expect(trainer).toContainText("The piece to move is highlighted.");
  await hint.click();
  await expect(trainer).toContainText("The move is marked.");
  await expect(hint).toBeDisabled();

  const puzzle = await currentPuzzle(page);
  await solve(page, puzzle);

  await expect(bubbleTitle(page)).toHaveText("Solved");
  // SIG-1722: the theme goal is revealed once the attempt ends.
  await expect(trainer.getByTestId("puzzle-theme-reveal")).toHaveCount(expectedRevealCount(puzzle));
  // SIG-1234: this solve used hints, so only difficulty applies (speed and
  // first try are removed): round(20 x clamp(2^((puzzle - 1200) / 400), 0.5, 2)).
  const difficulty = Math.round(Math.min(2, Math.max(0.5, 2 ** ((puzzle.rating - 1200) / 400))) * 100) / 100;
  const xp = Math.round(20 * difficulty);
  await expect(trainer).toContainText(`+${xp} XP · 20 solved`);
  await expect(trainer.getByTestId("xp-breakdown")).not.toContainText("first try");
  await expect(trainer.getByTestId("xp-breakdown")).not.toContainText("fast");
  await expect(award(page)).toHaveCount(1);
  await expect(award(page)).toHaveText(`+${xp}`);
  await expect(trainer).toContainText(/Rating [\d.,]+ \+\d+/);

  await trainer.getByRole("button", { name: "Next puzzle" }).click();
  await expect.poll(() => boardPuzzleId(page)).not.toBe(puzzle.id);
});

test("puzzle trainer: a rated miss names the best move and drops the rating", async ({ page }) => {
  await openTrainer(page, "rated");
  const trainer = panel(page);

  const puzzle = await currentPuzzle(page);
  await clickMove(page, wrongMove(puzzle));

  await expect(bubbleTitle(page)).toHaveText("Incorrect");
  await expect(trainer).toContainText("Best move:");
  // SIG-1722: the theme goal is revealed once the attempt ends.
  await expect(trainer.getByTestId("puzzle-theme-reveal")).toHaveCount(expectedRevealCount(puzzle));
  await expect(trainer).toContainText(/Rating [\d.,]+ -\d+/);
  await expect(award(page)).toHaveCount(0);
});

test("puzzle trainer: Analyze in Studio opens the puzzle on a new Studio board", async ({ page }) => {
  await openTrainer(page, "rated");
  const trainer = panel(page);
  // SIG-1236: nothing to analyze (and no source line) while the puzzle is in play.
  await expect(trainer.getByRole("button", { name: "Analyze in Studio" })).toHaveCount(0);
  await expect(trainer.getByTestId("puzzle-source")).toHaveCount(0);

  const puzzle = await currentPuzzle(page);
  await clickMove(page, wrongMove(puzzle));
  await expect(bubbleTitle(page)).toHaveText("Incorrect");

  // The source line only exists for Lichess puzzle ids (5 characters).
  const source = trainer.getByTestId("puzzle-source");
  if (/^[A-Za-z0-9]{5}$/.test(puzzle.id)) {
    await expect(source.getByRole("link", { name: "View on Lichess" })).toHaveAttribute(
      "href",
      `https://lichess.org/training/${puzzle.id}`,
    );
  } else {
    await expect(source).toHaveCount(0);
  }

  await trainer.getByRole("button", { name: "Analyze in Studio" }).click();
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.locator("[data-board-image]").locator('[data-square="e2"]')).toBeVisible();
});

test("puzzle trainer: rush counts down, ends after three misses and replays", async ({ page }) => {
  await openTrainer(page, "rush");
  const trainer = panel(page);
  await expect(trainer).toContainText("Rush");

  const started = await clockSeconds(page);
  expect(started).toBeGreaterThan(170);
  await page.waitForTimeout(2600);
  const elapsed = started - (await clockSeconds(page));
  expect(elapsed).toBeGreaterThanOrEqual(2);
  expect(elapsed).toBeLessThanOrEqual(4);

  for (let miss = 1; miss <= 3; miss += 1) {
    await clickMove(page, wrongMove(await currentPuzzle(page)));
    await expect(trainer.locator(`[aria-label="${miss} of 3 misses"]`)).toHaveCount(1);
    if (miss < 3) {
      // The next rush puzzle is queued ~900ms after a miss.
      await expect(bubbleTitle(page)).toHaveText(/^(White|Black) to move$/);
    }
  }

  // SIG-1235: the third miss ends the run with the summary (rush has no rating card).
  await expect(summary(page)).toBeVisible();
  await expect(summary(page).getByTestId("summary-step")).toHaveText("Step 1 of 2");
  await expect(summary(page)).toContainText("Best 0");
  await summary(page).getByRole("button", { name: "Next" }).click();
  await expect(summary(page).getByTestId("summary-xp")).toHaveText("+0 XP");

  await summary(page).getByRole("button", { name: "Train again" }).click();
  await expect(summary(page)).toHaveCount(0);
  await expect(trainer.locator('[aria-label="0 of 3 misses"]')).toHaveCount(1);
  expect(await clockSeconds(page)).toBeGreaterThan(170);
});

test("puzzle trainer: a streak miss ends the run", async ({ page }) => {
  await openTrainer(page, "streak");
  const trainer = panel(page);
  await expect(trainer).toContainText("Streak");

  await clickMove(page, wrongMove(await currentPuzzle(page)));

  // SIG-1235: the first miss ends the run with the summary.
  await expect(summary(page)).toBeVisible();
  await expect(summary(page)).toContainText("0 in a row · best 0");
  await summary(page).getByRole("button", { name: "Next" }).click();
  await expect(summary(page).getByRole("button", { name: "Train again" })).toBeVisible();
});

// SIG-1759: Streak has no hint and Rush has no solution; the rule is shown.
test("puzzle trainer: streak disables Hint and rush disables Solution, with the rule shown", async ({ page }) => {
  await openTrainer(page, "streak");
  const streakPanel = panel(page);
  await expect(streakPanel).toContainText("Hints are unavailable in Streak.");
  await expect(streakPanel.getByRole("button", { name: "Hint" })).toBeDisabled();
  await expect(streakPanel.getByRole("button", { name: "Solution" })).toBeEnabled();

  await openTrainer(page, "rush");
  const rushPanel = panel(page);
  await expect(rushPanel).toContainText("The solution is unavailable in Rush.");
  await expect(rushPanel.getByRole("button", { name: "Solution" })).toBeDisabled();
  await expect(rushPanel.getByRole("button", { name: "Hint" })).toBeEnabled();
});

test("puzzle trainer: the daily puzzle solves and offers no continue button", async ({ page }) => {
  await openTrainer(page, "daily");
  const trainer = panel(page);
  await expect(trainer).toContainText("Daily puzzle");
  await expect(trainer.getByRole("button", { name: "Next puzzle" })).toHaveCount(0);

  await solve(page, await currentPuzzle(page));

  // SIG-1235: the daily puzzle is the whole session; the summary follows it.
  await expect(summary(page)).toBeVisible();
  await expect(summary(page)).toContainText("Correct on the first try");
  // SIG-1245: the daily summary lists the puzzle with its XP and the Studio action.
  await expect(summary(page).getByTestId("summary-puzzle-row")).toHaveCount(1);
  await expect(summary(page).getByTestId("summary-puzzle-xp")).toContainText("XP");
  await expect(summary(page).getByRole("button", { name: "Analyze puzzle 1 in Studio" })).toBeVisible();
  await summary(page).getByRole("button", { name: "Next" }).click();
  await expect(summary(page).getByRole("link", { name: "Back to puzzles" })).toBeVisible();
});

test("puzzle trainer: finishing a rated session shows all three summary cards", async ({ page }) => {
  await openTrainer(page, "rated");
  const trainer = panel(page);
  await expect(trainer.getByRole("button", { name: "Finish session" })).toHaveCount(0);

  await clickMove(page, wrongMove(await currentPuzzle(page)));
  await expect(bubbleTitle(page)).toHaveText("Incorrect");
  await trainer.getByRole("button", { name: "Finish session" }).click();

  await expect(summary(page)).toBeVisible();
  await expect(summary(page).getByTestId("summary-step")).toHaveText("Step 1 of 3");
  await summary(page).getByRole("button", { name: "Next" }).click();
  await summary(page).getByRole("button", { name: "Next" }).click();
  await expect(summary(page).getByTestId("summary-card-title")).toHaveText("Rating");
  await expect(summary(page).getByTestId("summary-rating-change")).toHaveText(/^-\d+$/);
  await expect(summary(page).getByRole("button", { name: "Train again" })).toBeVisible();
  await expect(summary(page).getByRole("link", { name: "Back to puzzles" })).toBeVisible();
});

/**
 * SIG-1179: a solved puzzle is never served again. This spec runs logged out,
 * so it exercises the anonymous localStorage seen path; the signed-in
 * server-side exclusion (puzzles_unseen RPC) is covered by route/store unit
 * tests. After solving, it advances through several puzzles and reloads,
 * asserting the solved id never reappears.
 */
test("puzzle trainer: a solved puzzle never reappears after advancing and reload", async ({ page }) => {
  await openTrainer(page, "rated");
  const trainer = panel(page);

  const first = await currentPuzzle(page);
  await solve(page, first);
  await expect(bubbleTitle(page)).toHaveText("Solved");

  const seen = new Set([first.id]);
  for (let step = 0; step < 5; step += 1) {
    await trainer.getByRole("button", { name: "Next puzzle" }).click();
    await expect.poll(() => boardPuzzleId(page)).not.toBe(first.id);
    const nextId = await boardPuzzleId(page);
    expect(seen.has(nextId)).toBe(false);
    seen.add(nextId);
    const next = await currentPuzzle(page);
    await solve(page, next);
    await expect(bubbleTitle(page)).toHaveText("Solved");
  }

  await page.reload();
  await expect(board(page)).toBeVisible();
  const afterReload = await boardPuzzleId(page);
  expect(seen.has(afterReload)).toBe(false);
});

/** SIG-1070: with the pt-br locale stored, /puzzles renders Portuguese. */
test("puzzles dashboard renders Portuguese with the pt-br locale stored", async ({ page, context }) => {
  await context.addInitScript(() => {
    window.localStorage.setItem("studio-clone-settings", JSON.stringify({ locale: "pt-br" }));
  });
  await page.goto("/puzzles");
  await expect(page.getByRole("heading", { name: "Exercícios", level: 1 })).toBeVisible();
  await expect(page.getByText("Resolver agora")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Exercício do dia" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sequência" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Começar sequência" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Começar rush" })).toBeVisible();
  await expect(page.getByText("Temas")).toBeVisible();
  await expect(page.getByText("Solve now")).toHaveCount(0);
});

/**
 * SIG-1246: at phone widths /puzzles must not scroll sideways (the header's
 * language selector used to reach x=472 at 375px) and the heatmap's weekday
 * and month labels stay whole, with the most recent week in view.
 */
for (const width of [320, 375, 390]) {
  for (const locale of ["en", "pt-br"] as const) {
    test(`puzzles at ${width}px (${locale}): no horizontal page scroll, heatmap labels visible`, async ({
      page,
      context,
    }) => {
      await context.addInitScript((lang) => {
        window.localStorage.setItem("studio-clone-settings", JSON.stringify({ locale: lang }));
        const pad = (n: number) => String(n).padStart(2, "0");
        const now = new Date();
        const key = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        window.localStorage.setItem(
          "xadrez-digital.puzzles",
          JSON.stringify({ days: { [key]: { solved: 6, failed: 1, ms: 120000, xp: 0 } } }),
        );
      }, locale);
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/puzzles");
      const heatmap = page.getByTestId("progress-heatmap");
      await expect(heatmap).toBeVisible();

      const noOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
      );
      expect(noOverflow).toBe(true);

      // Weekday labels are fully inside the viewport and not clipped.
      const weekdays = page.getByTestId("heatmap-weekdays");
      await expect(weekdays).toBeVisible();
      const clipped = await weekdays.evaluate((el) => el.scrollWidth > el.clientWidth || el.getBoundingClientRect().left < 0);
      expect(clipped).toBe(false);

      // The most recent week (today's square) is inside the scroller's visible area.
      const visible = await page.evaluate(() => {
        const scroller = document.querySelector('[data-testid="heatmap-scroller"]');
        const today = scroller?.querySelector('[role="gridcell"][tabindex="0"]');
        if (!scroller || !today) {
          return false;
        }
        const s = scroller.getBoundingClientRect();
        const t = today.getBoundingClientRect();
        return t.left >= s.left - 1 && t.right <= s.right + 1;
      });
      expect(visible).toBe(true);
    });
  }
}

// SIG-1256: theme cards are links; a difficulty keeps the session in its band
// and leaves the rating alone.
test("puzzles dashboard: a difficulty adds to the theme links and the session stays in the band, unrated", async ({ page }) => {
  await page.goto("/puzzles");
  const forkLink = page.getByRole("link", { name: /Fork/ }).first();
  await expect(forkLink).toHaveAttribute("href", "/puzzles/play?mode=rated&theme=fork");
  const advanced = page.getByRole("button", { name: "Advanced", exact: true });
  await advanced.click();
  await expect(advanced).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText(/do not change your rating/)).toBeVisible();
  await expect(forkLink).toHaveAttribute("href", "/puzzles/play?mode=rated&theme=fork&difficulty=advanced");
  await forkLink.click();
  await expect(board(page)).toBeVisible();
  // SIG-1722: Themes mode is the one prompt that may name the chosen theme.
  await expect(panel(page)).toContainText("Find the fork.");
  await expect(panel(page).getByTestId("puzzle-theme-reveal")).toHaveCount(0);
  expect((await currentPuzzle(page)).rating).toBeGreaterThanOrEqual(1800);
  await expect(page.getByTestId("panel-unrated")).toContainText("Advanced");
  await expect(page.getByTestId("panel-unrated")).toContainText("Rating unchanged");
  await expect(page.getByTestId("panel-delta")).toHaveCount(0);
});

test("puzzle trainer: an invalid difficulty falls back to the normal rated session", async ({ page }) => {
  await page.goto("/puzzles/play?mode=rated&difficulty=nope");
  await expect(board(page)).toBeVisible();
  await expect(page.getByTestId("panel-unrated")).toHaveCount(0);
});
