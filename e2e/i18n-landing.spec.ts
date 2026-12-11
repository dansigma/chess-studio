import { expect, test } from "@playwright/test";

/** SIG-1744: the landing follows the saved locale after hydration; the
 * server-rendered (indexable) HTML stays pt-BR. */
test("landing renders Portuguese by default", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Estude xadrez a partir das suas partidas.",
  );
  await expect(page.getByRole("link", { name: "Abrir o Studio" })).toHaveAttribute("href", "/studio");
  await expect(page).toHaveTitle("Xadrez Digital – análise de xadrez com engine");
});

test("landing renders English with the en locale stored", async ({ page, context }) => {
  await context.addInitScript(() => {
    window.localStorage.setItem("studio-clone-settings", JSON.stringify({ locale: "en" }));
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Study chess from your own games.",
  );
  await expect(page.getByRole("link", { name: "Open the Studio" })).toHaveAttribute("href", "/studio");
  await expect(page.getByRole("link", { name: "View courses" })).toHaveAttribute("href", "/courses");
  await expect(page.getByText(/Estude xadrez/)).toHaveCount(0);
  await expect(page).toHaveTitle("Xadrez Digital – chess analysis with engine");
});
