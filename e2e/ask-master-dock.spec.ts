import { expect, test } from "@playwright/test";

// SIG-1747: the Ask the Master launcher docks into the desktop menu bar
// instead of floating over the dock panels (it used to cover Game
// Review's "Next moment" button and the last Explorer/Games rows).
// Seed the English locale: the site default is pt-BR.
test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => {
    const raw = window.localStorage.getItem("studio-clone-settings");
    const saved = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    if (saved.locale === undefined) {
      window.localStorage.setItem("studio-clone-settings", JSON.stringify({ ...saved, locale: "en" }));
    }
  });
});

test("ask master: launcher docks in the menu bar and panel anchors below it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/studio");

  const launcher = page.getByRole("button", { name: "Ask the Master", exact: true });
  await expect(launcher).toBeVisible();
  await expect(launcher).toHaveAttribute("data-ask-master-launcher", "");

  // Docked in the 36px menu bar at the top, nowhere near the bottom-right
  // corner where the FAB used to cover panel content.
  const box = await launcher.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(36);
  expect(box!.y + box!.height).toBeLessThan(900 - 200);

  // Opening anchors the panel just below the menu bar at the top-right.
  await launcher.click();
  const dialog = page.getByRole("dialog", { name: "Ask the Master", exact: true });
  await expect(dialog).toBeVisible();
  const panel = await dialog.boundingBox();
  expect(panel).not.toBeNull();
  expect(panel!.y).toBeGreaterThanOrEqual(36);
  expect(panel!.y).toBeLessThan(100);
  expect(panel!.x + panel!.width).toBeGreaterThan(1400);

  // Close returns focus to the docked launcher.
  await dialog.getByRole("button", { name: "Close Ask the Master", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(launcher).toBeFocused();
});
