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

const token = "a".repeat(64);
const title = "Opening prep";
const pgn = '{Prep notes} 1. e4 $1 {Control the centre} (1. d4 d5) e5 *';

test("a visitor can read a shared board and keep an independent guest copy", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  let revoked = false;
  let viewCalls = 0;
  await page.route(`**/api/shared-boards/view/${token}`, (route) => {
    viewCalls += 1;
    return revoked ? route.fulfill({ status: 404 }) : route.fulfill({ json: { title, pgn, orientation: "black" } });
  });
  await page.goto(`/shared/${token}`);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.locator("#shared-board-board")).toBeVisible();

  // SIG-1724: readable comments/variations, clickable notation, arrow keys.
  await expect(page.getByText("Prep notes")).toBeVisible();
  await expect(page.getByText("Control the centre")).toBeVisible();
  // SIG-1745: board pieces are buttons named e.g. "black pawn on e5", so
  // move tokens must be matched exactly (the e4 token keeps the anchored
  // regex — its name carries the $1 suffix, and piece names never start
  // with the square, so the anchor stays unambiguous).
  await expect(page.getByRole("button", { name: "d4", exact: true })).toBeVisible();

  const e4 = page.getByRole("button", { name: /^e4/ });
  await e4.click();
  await expect(e4).toHaveAttribute("aria-current", "step");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("button", { name: "e5", exact: true })).toHaveAttribute("aria-current", "step");
  await page.keyboard.press("ArrowLeft");
  await expect(e4).toHaveAttribute("aria-current", "step");

  await page.getByRole("button", { name: "Open in Studio for free" }).click();
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("tab", { name: title, exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("studio-clone-guest-boards")))
    .toContain(title);

  revoked = true;
  viewCalls = 0;
  await page.goto(`/shared/${token}`);
  await expect(page.getByRole("status")).toHaveText("This link is no longer available");
  // SIG-1724: a dead link is terminal — the viewer must not keep retrying.
  await page.waitForTimeout(750);
  expect(viewCalls).toBe(1);

  // The branded dead-end links back into the Studio, and the guest copy is
  // still there (revoking the link never touches local boards).
  await page.getByRole("link", { name: "Open the Studio" }).click();
  await expect(page).toHaveURL(/\/studio$/);
  await expect(page.getByRole("tab", { name: title, exact: true })).toBeVisible();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Copy PGN", exact: true }).click();
  const copy = await page.evaluate(() => navigator.clipboard.readText());
  expect(copy).toContain("{Prep notes}");
  expect(copy).toContain("e4 $1 {Control the centre}");
});
