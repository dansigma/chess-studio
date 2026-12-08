import { expect, test, type Page } from "@playwright/test";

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

const PLAYER = {
  id: "lichess:drnykterstein",
  source: "lichess",
  username: "DrNykterstein",
  displayName: "DrNykterstein",
  subtitle: "Lichess",
};

async function mockPlayerApis(page: Page): Promise<void> {
  await page.route("**/api/players/search*", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ players: [PLAYER] }) });
  });
  await page.route("https://lichess.org/api/games/user/**", async (route) => {
    await route.fulfill({
      status: 200, contentType: "application/x-ndjson", headers: { "access-control-allow-origin": "*" }, body: "",
    });
  });
  await page.route("**/api/players/games*", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ games: [] }) });
  });
}

test("the Opponent prep panel is no longer offered in the Open panel menu", async ({ page }) => {
  await page.goto("/studio");
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Open panel" }).hover();
  await expect(page.getByRole("menuitem", { name: "Opponent prep" })).toHaveCount(0);
  // Two menu surfaces can be mounted at once (desktop menu bar and the mobile
  // sheet), so "Notation" may resolve to more than one element; the check is
  // that the panel list is visible in the open menu.
  await expect(page.getByRole("menuitem", { name: "Notation" }).filter({ visible: true }).first()).toBeVisible();
});

test("a player opens the player view for guests, and Prepare asks them to sign in", async ({ page }) => {
  await mockPlayerApis(page);
  await page.goto("/studio");
  await page.getByRole("button", { name: "Library" }).first().click();
  await page.getByRole("tab", { name: "Players" }).click();
  await page.getByPlaceholder("Lichess, Chess.com, FIDE, or book…").fill("DrNyk");
  await page.getByRole("button", { name: /DrNykterstein Lichess/ }).click();

  // SIG-1596: browsing a player's games needs no account; preparing does.
  await page.getByRole("button", { name: "Prepare", exact: true }).click();
  await expect(page.getByText("Sign in to prepare against a player")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Reports" })).toHaveAttribute("aria-selected", "true");
});

test("the search clear button has a 24x24 minimum hit target", async ({ page }) => {
  // SIG-1377: WCAG 2.2 SC 2.5.8. The clear glyph stays 10px; its box is 24px.
  await mockPlayerApis(page);
  await page.goto("/studio");
  await page.getByRole("button", { name: "Library" }).first().click();
  await page.getByRole("tab", { name: "Players" }).click();
  await page.getByPlaceholder("Lichess, Chess.com, FIDE, or book…").fill("DrNyk");

  const box = await page.getByRole("button", { name: "Clear search" }).first().boundingBox();
  expect(box).not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(24);
  expect(box!.height).toBeGreaterThanOrEqual(24);
});

test("two Studio player panels follow the board and restore their independent filters", async ({ page }) => {
  const other = { ...PLAYER, id: "lichess:other", username: "Other", displayName: "Other" };
  await page.route("**/api/players/search*", async (route) => {
    const query = new URL(route.request().url()).searchParams.get("q");
    await route.fulfill({ json: { players: query === "Other" ? [other] : [PLAYER] } });
  });
  await page.route("**/api/players/games*", async (route) => {
    const username = new URL(route.request().url()).searchParams.get("username");
    const isOther = username === other.username;
    await route.fulfill({ json: { games: [{
      id: username, moves: isOther ? "d4 d5" : "e4 e5", playerResult: "win", color: "white",
      winner: "white", whiteName: username, blackName: isOther ? "Other opponent" : "First opponent",
      year: 2025, month: 6, playedAt: 1,
    }] } });
  });
  // SIG-1596: the Studio panel loads the full Lichess history from the export API.
  await page.route("https://lichess.org/api/games/user/**", async (route) => {
    // The export URL carries the lowercased username.
    const requested = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
    const isOther = requested.toLowerCase() === other.username.toLowerCase();
    const username = isOther ? other.username : PLAYER.username;
    const game = {
      id: username, rated: true, speed: "blitz", createdAt: Date.UTC(2025, 5, 1), winner: "white",
      moves: isOther ? "d4 d5" : "e4 e5",
      players: {
        white: { user: { name: username }, rating: 2000 },
        black: { user: { name: isOther ? "Other opponent" : "First opponent" }, rating: 1900 },
      },
    };
    await route.fulfill({
      status: 200, contentType: "application/x-ndjson", headers: { "access-control-allow-origin": "*" },
      body: `${JSON.stringify(game)}\n`,
    });
  });
  await page.goto("/studio");
  await page.getByRole("button", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Open panel" }).hover();
  await page.getByRole("menuitem", { name: "Player", exact: true }).filter({ visible: true }).click();
  await page.getByRole("textbox", { name: "Search for a player…" }).fill("DrNyk");
  await page.getByRole("button", { name: /DrNykterstein Lichess/ }).click();

  const first = page.locator(".dv-groupview", { has: page.getByRole("tab", { name: PLAYER.displayName, exact: true }) });
  await first.getByRole("button", { name: "Compare with another player" }).click();
  await page.getByRole("textbox", { name: "Search for a player…" }).fill("Other");
  await page.getByRole("button", { name: /Other Lichess/ }).click();
  const second = page.locator(".dv-groupview", { has: page.getByRole("tab", { name: other.displayName, exact: true }) });

  await first.getByRole("button", { name: "White", exact: true }).click();
  await first.getByRole("button", { name: "Won", exact: true }).click();
  await expect(second.getByRole("button", { name: "White", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(second.getByRole("button", { name: "Won", exact: true })).toHaveAttribute("aria-pressed", "false");
  const games = (name: string) => page.locator(".dv-groupview", {
    has: page.getByRole("tab", { name: `${name} — Games`, exact: true }),
  });
  const firstGames = games(PLAYER.displayName);
  const secondGames = games(other.displayName);
  await expect(secondGames.getByText("Other opponent")).toBeVisible();
  await expect(second.getByText("Other opponent")).toHaveCount(0);

  await page.reload();
  await expect(first.getByRole("button", { name: "White", exact: true })).toHaveAttribute("aria-pressed", "true", {
    timeout: 20_000,
  });
  await expect(first.getByRole("button", { name: "Won", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(second.getByRole("button", { name: "Won", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(firstGames.getByText("First opponent")).toBeVisible();
  await first.getByRole("button", { name: /^e4\b/ }).click();
  await expect(firstGames.getByText("First opponent")).toBeVisible();
  await expect(secondGames.getByText("No games reached this position.")).toBeVisible();
});
