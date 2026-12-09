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

/**
 * SIG-1043: mobile studio slice 1/3 — at 390x844 the studio renders the
 * single-column mobile layout: no horizontal scroll, board visible at the
 * top, and a move strip that lists PGN moves and jumps on tap.
 */
const SHORT_GAME = `[Event "Smoke"]
[Site "e2e-mobile"]
[White "White"]
[Black "Black"]
[Result "1-0"]

1. e4 e5 2. Nf3 1-0`;

// SIG-1108: Ruy Lopez Breyer line (20 plies) so the deterministic fake review
// engine grades key moments; unique Event name avoids reviewCacheKey
// collisions with game-review.spec.ts fixtures.
const TABS_GAME = `[Event "Mobile Tabs"]
[Site "e2e-mobile"]
[White "White"]
[Black "Black"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7 *`;

test("mobile studio: no h-scroll, board and move strip, tap jumps", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");

  // Mobile layout mounts instead of the desktop dock.
  await expect(page.locator("[data-mobile-studio]")).toBeVisible();
  await expect(page.locator(".dockview-react")).toHaveCount(0);

  // No horizontal scroll at phone width.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  );
  expect(overflow).toBe(true);

  // Board is fully visible near the top of the viewport.
  const board = page.locator("[data-mobile-studio] [data-board-image]");
  await expect(board.locator('[data-square="e2"]')).toBeVisible();
  const box = await board.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeLessThanOrEqual(390);
  expect(box!.width).toBeGreaterThan(300);

  // Load one game through the hidden file input without opening the Games sheet.
  await page.locator('.studio-screen input[type="file"]').setInputFiles({
    name: "smoke.pgn",
    mimeType: "text/plain",
    buffer: Buffer.from(SHORT_GAME),
  });

  // The strip lists the moves.
  const strip = page.locator("[data-mobile-move-strip]");
  await expect(strip.getByRole("button", { name: "Nf3", exact: true })).toBeVisible();
  await expect(page.locator("[data-mobile-file-games]")).toHaveCount(0);

  // Tapping a move jumps the board position: after jumping to e4 (ply 1)
  // the white pawn sits on e4, so the e4 square renders a white pawn piece
  // and e2 renders no white pawn — a direct board-position readback, not
  // just the strip marker.
  await strip.getByRole("button", { name: "e4", exact: true }).first().click();
  await expect(
    strip.getByRole("button", { name: "e4", exact: true }).first(),
  ).toHaveAttribute("aria-current", "step");
  const e4 = board.locator('[data-square="e4"]');
  const e2 = board.locator('[data-square="e2"]');
  await expect(e4.locator('[data-piece="wP"]')).toHaveCount(1);
  await expect(e2.locator('[data-piece="wP"]')).toHaveCount(0);

  // The move controls stay reachable: strip and status bar are both inside
  // the 844 px viewport (the mobile column fills the shell column instead
  // of stacking a full viewport below MenuBar + StatusBar).
  const stripBox = await strip.boundingBox();
  expect(stripBox).not.toBeNull();
  expect(stripBox!.y + stripBox!.height).toBeLessThanOrEqual(844);
  await expect(page.locator(".studio-screen > footer")).toBeVisible();
  const statusBox = await page.locator(".studio-screen > footer").boundingBox();
  expect(statusBox).not.toBeNull();
  expect(statusBox!.y + statusBox!.height).toBeLessThanOrEqual(844);
});

test("mobile studio: opening a multi-game PGN saves it and opens the Games sheet", async ({ page }) => {
  await page.goto("/studio");
  await page.locator('.studio-screen input[type="file"]').setInputFiles({
    name: "club-match.pgn",
    mimeType: "text/plain",
    buffer: Buffer.from(`${SHORT_GAME}\n\n${TABS_GAME}`),
  });

  const games = page.locator("[data-mobile-file-games]");
  await expect(games.getByRole("button", { name: "Smoke", exact: true })).toBeVisible();
  await expect(games.getByRole("button", { name: "Mobile Tabs", exact: true })).toBeVisible();
  await expect(games.getByRole("button", { name: "Delete game", exact: true })).toHaveCount(2);
  await expect(page.getByText('Saved to My files as "club-match" (1/10 databases)')).toBeVisible();
});

/**
 * SIG-1108: mobile studio slice 2/3 — the bottom tab bar switches between
 * the Moves, Engine, Review and Explorer panels; only the active panel is
 * mounted and none of them scrolls horizontally at 390 px.
 */
test("mobile studio: bottom tabs mount one panel at a time, no h-scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");

  const studio = page.locator("[data-mobile-studio]");
  await expect(studio).toBeVisible();

  // Load a full game through the hidden file input (no sidebar on mobile).
  await page.locator('.studio-screen input[type="file"]').setInputFiles({
    name: "tabs.pgn",
    mimeType: "text/plain",
    buffer: Buffer.from(TABS_GAME),
  });

  const area = page.locator("[data-mobile-panel-area]");
  const tabbar = page.locator("[data-mobile-tabbar]");
  await expect(tabbar).toBeVisible();

  async function expectNoOverflow() {
    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(pageOverflow).toBe(true);
    const areaOverflow = await area.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    );
    expect(areaOverflow).toBe(true);
  }

  // Moves (default tab) renders the notation panel.
  const movesTab = tabbar.getByRole("tab", { name: "Moves", exact: true });
  await expect(movesTab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeVisible();
  await expect(area.getByRole("button", { name: "Start", exact: true })).toHaveCount(1);
  await expect(area.getByRole("button", { name: "Review actions", exact: true })).toHaveCount(0);
  await expect(area.getByLabel("Explorer source")).toHaveCount(0);
  await expectNoOverflow();

  // Engine tab renders the engine panel and shows evaluation lines.
  const engineTab = tabbar.getByRole("tab", { name: "Engine", exact: true });
  await engineTab.click();
  await expect(engineTab).toHaveAttribute("aria-selected", "true");
  await expect(movesTab).toHaveAttribute("aria-selected", "false");
  // The Engine panel starts paused; press play to analyze.
  await area.getByRole("button", { name: "Start engine", exact: true }).click();
  await expect(area.getByText(/^Evaluation /).first()).toBeVisible({ timeout: 60_000 });
  // Real engine lines render as PV rows once Stockfish reports.
  await expect(area.locator("[data-engine-pv]").first()).toBeVisible({ timeout: 60_000 });
  await expect(area.getByRole("button", { name: "Start", exact: true })).toHaveCount(0);
  await expect(area.getByRole("button", { name: "Review actions", exact: true })).toHaveCount(0);
  await expectNoOverflow();

  // Back on Moves, the engine panel is unmounted (lease never held elsewhere).
  await movesTab.click();
  await expect(movesTab).toHaveAttribute("aria-selected", "true");
  await expect(area.getByRole("button", { name: "Start", exact: true })).toBeVisible();
  await expect(area.getByText(/^Evaluation /)).toHaveCount(0);
  await expectNoOverflow();

  // Explorer tab renders the explorer panel.
  const explorerTab = tabbar.getByRole("tab", { name: "Explorer", exact: true });
  await explorerTab.click();
  await expect(explorerTab).toHaveAttribute("aria-selected", "true");
  await expect(area.getByLabel("Explorer source")).toBeVisible();
  await expect(area.getByRole("button", { name: "Start", exact: true })).toHaveCount(0);
  await expect(area.getByRole("button", { name: "Review actions", exact: true })).toHaveCount(0);
  await expectNoOverflow();
});

/**
 * SIG-1109: mobile studio slice 3/3 — the hamburger bottom sheet opens a PGN
 * (reusing the desktop File menu item), board swipe steps through moves,
 * long-press opens the notation context menu, and the Review tab completes a
 * fake-engine review — all with no horizontal scroll at 390 px.
 *
 * Touch gestures go through CDP Input.dispatchTouchEvent (touchStart →
 * touchMove → touchEnd): page.touchscreen.tap() only emits taps, so raw
 * touch events are needed for swipe and long-press.
 */
test("mobile studio: menu sheet, swipe, long-press menu, review, no h-scroll", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");

  const studio = page.locator("[data-mobile-studio]");
  await expect(studio).toBeVisible();

  async function expectNoOverflow() {
    const pageOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(pageOverflow).toBe(true);
  }

  // Open the sheet and load a game through "Open PGN…" (the desktop File
  // menu item, reused in the sheet).
  await studio.getByRole("button", { name: "Open menu", exact: true }).click();
  const sheet = page.locator("[data-mobile-menu-sheet]");
  await expect(sheet).toBeVisible();
  await expectNoOverflow();
  const openPgnItem = sheet.getByRole("menuitem", { name: /Open PGN/ });
  await expect(openPgnItem).toBeVisible();
  // Choosing the file happens via the hidden file input the sheet triggers.
  const chooseFiles = page
    .locator('.studio-screen input[type="file"]')
    .setInputFiles({
      name: "sheet.pgn",
      mimeType: "text/plain",
      buffer: Buffer.from(TABS_GAME),
    });
  await openPgnItem.click();
  await chooseFiles;

  // The strip lists the loaded game.
  const strip = page.locator("[data-mobile-move-strip]");
  const firstMove = strip.locator("[data-mobile-move]").first();
  await expect(firstMove).toBeVisible();
  await expectNoOverflow();

  // Swipe left on the board goes forward one move (toolbar forward handler):
  // the PGN import lands on the last move, so first go back to the start via
  // the strip's Previous button, then swipe and assert the white pawn sits
  // on e4. Synthetic TouchEvents carry real Touch objects (clientX/clientY)
  // so the React onTouchStart/Move/End stream sees the same data as a finger
  // swipe; a real CDP gesture would land on the chessboard canvas (piece
  // drag), which consumes the touch.
  const prevButton = strip.getByRole("button", { name: "Previous move", exact: true });
  for (let i = 0; i < 25; i++) {
    if (await prevButton.isDisabled()) {
      break;
    }
    await prevButton.click();
  }
  const gestureArea = studio.locator("[data-mobile-board-gestures]");
  const board = studio.locator("[data-board-image]");
  await expect(board.locator('[data-square="e2"] [data-piece="wP"]')).toHaveCount(1);
  await expect(board.locator('[data-square="e2"]')).toBeVisible();
  const gestureBox = await gestureArea.boundingBox();
  expect(gestureBox).not.toBeNull();
  const swipeY = gestureBox!.y + 6;
  const swipeLeftX = gestureBox!.x + gestureBox!.width - 6;
  const swipeRightX = gestureBox!.x + 6;
  await page.evaluate(
    ({ leftX, rightX, y }: { leftX: number; rightX: number; y: number }) => {
      const target = document.querySelector("[data-mobile-board-gestures]");
      if (!(target instanceof HTMLElement)) {
        return;
      }
      function touchAt(x: number, yPos: number) {
        return new Touch({ identifier: 1, target: target as EventTarget, clientX: x, clientY: yPos });
      }
      target.dispatchEvent(
        new TouchEvent("touchstart", {
          touches: [touchAt(leftX, y)],
          changedTouches: [touchAt(leftX, y)],
          bubbles: true,
          cancelable: true,
        }),
      );
      target.dispatchEvent(
        new TouchEvent("touchmove", {
          touches: [touchAt(rightX, y)],
          changedTouches: [touchAt(rightX, y)],
          bubbles: true,
          cancelable: true,
        }),
      );
      target.dispatchEvent(
        new TouchEvent("touchend", {
          touches: [],
          changedTouches: [touchAt(rightX, y)],
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { leftX: swipeLeftX, rightX: swipeRightX, y: swipeY },
  );
  await expect(board.locator('[data-square="e4"] [data-piece="wP"]')).toHaveCount(1);
  await expectNoOverflow();

  // Swipe right on the board goes back (toolbar back handler).
  await page.evaluate(
    ({ leftX, rightX, y }: { leftX: number; rightX: number; y: number }) => {
      const target = document.querySelector("[data-mobile-board-gestures]");
      if (!(target instanceof HTMLElement)) {
        return;
      }
      function touchAt(x: number, yPos: number) {
        return new Touch({ identifier: 1, target: target as EventTarget, clientX: x, clientY: yPos });
      }
      target.dispatchEvent(
        new TouchEvent("touchstart", {
          touches: [touchAt(rightX, y)],
          changedTouches: [touchAt(rightX, y)],
          bubbles: true,
          cancelable: true,
        }),
      );
      target.dispatchEvent(
        new TouchEvent("touchmove", {
          touches: [touchAt(leftX, y)],
          changedTouches: [touchAt(leftX, y)],
          bubbles: true,
          cancelable: true,
        }),
      );
      target.dispatchEvent(
        new TouchEvent("touchend", {
          touches: [],
          changedTouches: [touchAt(leftX, y)],
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { leftX: swipeLeftX, rightX: swipeRightX, y: swipeY },
  );
  await expect(board.locator('[data-square="e2"] [data-piece="wP"]')).toHaveCount(1);
  await expectNoOverflow();

  // Long-press a strip move opens the notation context menu at the touch
  // point (same menu as desktop right-click): synthetic touchstart held past
  // the 500 ms long-press delay, then touchend. Coordinates are read inside
  // the page (the element's own rect), so no outer bounding-box is needed.
  await firstMove.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    function touchAt() {
      return new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
    }
    el.dispatchEvent(
      new TouchEvent("touchstart", {
        touches: [touchAt()],
        changedTouches: [touchAt()],
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.waitForTimeout(700);
  await firstMove.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    function touchAt() {
      return new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
    }
    el.dispatchEvent(
      new TouchEvent("touchend", {
        touches: [],
        changedTouches: [touchAt()],
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.getByRole("menu").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expectNoOverflow();

  // Review tab runs the fake-engine review to completion with no overflow.
  const area = page.locator("[data-mobile-panel-area]");
  const tabbar = page.locator("[data-mobile-tabbar]");
  const reviewTab = tabbar.getByRole("tab", { name: "Review", exact: true });
  await reviewTab.click();
  await expect(reviewTab).toHaveAttribute("aria-selected", "true");
  await area.getByRole("button", { name: "Review actions", exact: true }).click();
  await area.getByRole("menuitemradio", { name: /^Fast/ }).click();
  await area.getByRole("button", { name: "Review game", exact: true }).click();
  await expect(area.getByRole("button", { name: "Review again", exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(area.getByText("Key moments", { exact: true }).first()).toBeVisible();
  await expectNoOverflow();
});

/**
 * SIG-1747: the Ask the Master launcher docks into the mobile top header
 * (44px touch target) instead of floating over the Explorer's last
 * column and the bottom tab bar.
 */
test("mobile studio: Ask the Master docks in the top header, clear of Explorer and the tab bar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");

  const studio = page.locator("[data-mobile-studio]");
  await expect(studio).toBeVisible();

  const launcher = page.getByRole("button", { name: "Ask the Master", exact: true });
  await expect(launcher).toBeVisible();
  await expect(launcher).toHaveAttribute("data-ask-master-launcher", "");
  const launcherBox = await launcher.boundingBox();
  expect(launcherBox).not.toBeNull();
  // Inside the 44px top header (44px button centered in the 43px content
  // box above the 1px bottom border, so allow the half-pixel overflow).
  expect(launcherBox!.y).toBeGreaterThanOrEqual(-1);
  expect(launcherBox!.y + launcherBox!.height).toBeLessThanOrEqual(44);

  // On the Explorer tab the launcher still clears the panel area and the
  // bottom tab bar (it used to cover the "Black %" column).
  await page.locator("[data-mobile-tabbar]").getByRole("tab", { name: "Explorer", exact: true }).click();
  const area = page.locator("[data-mobile-panel-area]");
  await expect(area.getByLabel("Explorer source")).toBeVisible();
  const tabbarBox = await page.locator("[data-mobile-tabbar]").boundingBox();
  expect(tabbarBox).not.toBeNull();
  expect(launcherBox!.y + launcherBox!.height).toBeLessThanOrEqual(tabbarBox!.y);

  // Tapping it opens the bottom-sheet chat; Escape closes it.
  await launcher.tap();
  const dialog = page.getByRole("dialog", { name: "Ask the Master", exact: true });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

/**
 * SIG-1202: the hamburger sheet tops out with the same site navigation as
 * the desktop activity bar — Studio, Courses and Puzzles links with the
 * current section marked, so Courses and Puzzles are two taps away.
 */
test("mobile studio: menu sheet site links reach Courses and Puzzles", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");

  const studio = page.locator("[data-mobile-studio]");
  await expect(studio).toBeVisible();

  const sheet = page.locator("[data-mobile-menu-sheet]");
  const nav = sheet.getByRole("navigation", { name: "Xadrez Digital" });

  // On /studio the Studio link is the current page; the sheet closes on tap.
  await studio.getByRole("button", { name: "Open menu", exact: true }).click();
  await expect(sheet).toBeVisible();
  await expect(nav.getByRole("link", { name: "Studio", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(nav.getByRole("link", { name: "Courses", exact: true })).not.toHaveAttribute(
    "aria-current",
    "page",
  );
  await nav.getByRole("link", { name: "Courses", exact: true }).click();
  await expect(page).toHaveURL(/\/courses/);
  await expect(sheet).toHaveCount(0);

  // Back in the studio, Puzzles is likewise two taps away.
  await page.goto("/studio");
  await expect(studio).toBeVisible();
  await studio.getByRole("button", { name: "Open menu", exact: true }).click();
  await expect(sheet).toBeVisible();
  await sheet
    .getByRole("navigation", { name: "Xadrez Digital" })
    .getByRole("link", { name: "Puzzles", exact: true })
    .click();
  await expect(page).toHaveURL(/\/puzzles/);
  await expect(sheet).toHaveCount(0);
});

/**
 * SIG-1753: on phones the menu sheet is shorter — the useful actions
 * (share, copy FEN, flip, new board, import) come first, no keyboard
 * shortcut hints render, and board themes / piece sets start collapsed
 * behind their group rows instead of listing every option inline.
 */
test("mobile studio: menu sheet priority actions first, no shortcuts, themes collapsed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio");

  const studio = page.locator("[data-mobile-studio]");
  await expect(studio).toBeVisible();
  await studio.getByRole("button", { name: "Open menu", exact: true }).click();
  const sheet = page.locator("[data-mobile-menu-sheet]");
  await expect(sheet).toBeVisible();

  // The first five menu rows are the priority actions, in order.
  const labels = (await sheet.getByRole("menuitem").allTextContents()).map((text) => text.trim());
  expect(labels.slice(0, 5)).toEqual([
    "Share board…",
    "Copy FEN",
    "Flip board",
    "New empty board",
    "Open PGN…",
  ]);

  // No keyboard shortcut hints on the touch sheet.
  for (const hint of ["Ctrl+N", "Ctrl+O", "Ctrl+S", "Ctrl+P", "Ctrl+F", "Alt+Shift+W"]) {
    await expect(sheet.getByText(hint, { exact: true })).toHaveCount(0);
  }

  // Board themes start collapsed: no theme is listed until the group row
  // is tapped, then choosing Grey applies it and closes the sheet. (Theme
  // and piece-set options are checkable rows: role menuitemcheckbox.)
  await expect(sheet.getByRole("menuitemcheckbox", { name: "Grey", exact: true })).toHaveCount(0);
  await expect(sheet.getByRole("menuitemcheckbox", { name: "Merida", exact: true })).toHaveCount(0);
  await sheet.getByRole("menuitem", { name: "Board theme", exact: true }).click();
  await expect(sheet.getByRole("menuitemcheckbox", { name: "Grey", exact: true })).toBeVisible();
  await sheet.getByRole("menuitemcheckbox", { name: "Grey", exact: true }).click();
  await expect(sheet).toHaveCount(0);

  // Piece sets likewise: reopen, expand, choose — sheet closes.
  await studio.getByRole("button", { name: "Open menu", exact: true }).click();
  await expect(sheet).toBeVisible();
  await sheet.getByRole("menuitem", { name: "Piece set", exact: true }).click();
  await expect(sheet.getByRole("menuitemcheckbox", { name: "Merida", exact: true })).toBeVisible();
  await sheet.getByRole("menuitemcheckbox", { name: "Merida", exact: true }).click();
  await expect(sheet).toHaveCount(0);
});
