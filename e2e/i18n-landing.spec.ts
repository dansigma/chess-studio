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
  // SIG-1773: benefit sections below the hero, in order, pt-BR.
  await expect(page.getByRole("heading", { name: "Revise todas as suas partidas, sem limite." })).toBeVisible();
  await expect(page.getByText("Pinokio — O motor que quer ser humano.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Acompanhe os grandes torneios ao vivo." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Treine seu olho tático todos os dias." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Treinar exercícios" })).toHaveAttribute("href", "/puzzles");
  await expect(page.getByRole("heading", { name: "Por que criar uma conta?" })).toBeVisible();
  await expect(page.getByText(/Maia/)).toHaveCount(0);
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
  // SIG-1773 sections follow the locale too; Pinokio, never "Maia".
  await expect(page.getByRole("heading", { name: "Review all your games, with no limits." })).toBeVisible();
  await expect(page.getByText("Pinokio — The engine that wants to be human.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Train puzzles" })).toHaveAttribute("href", "/puzzles");
  await expect(page.getByText(/Maia/)).toHaveCount(0);
});
