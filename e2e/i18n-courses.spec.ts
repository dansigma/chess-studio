import { expect, test } from "@playwright/test";

/** SIG-1071: with the pt-br locale stored, /courses renders Portuguese. */
test("courses renders Portuguese with the pt-br locale stored", async ({ page, context }) => {
  await context.addInitScript(() => {
    window.localStorage.setItem("studio-clone-settings", JSON.stringify({ locale: "pt-br" }));
  });
  await page.goto("/courses");
  // Both the chrome nav link and the main heading read "Cursos", so scope each
  // assertion instead of counting page-wide text matches.
  await expect(page.locator("main").getByRole("heading", { name: "Cursos" })).toBeVisible();
  await expect(page.locator("header nav").getByRole("link", { name: "Cursos" })).toBeVisible();
  await expect(page.locator("main").getByText("Courses")).toHaveCount(0);
  // SIG-1356: the theme dropdown became filter pills; "Todos" is pressed by default.
  await expect(page.locator("main").getByRole("button", { name: "Todos" })).toHaveAttribute("aria-pressed", "true");
});

/** SIG-1744: with English stored, the catalog tab title follows the locale (server metadata stays pt-BR). */
test("courses tab title renders English with the en locale stored", async ({ page, context }) => {
  await context.addInitScript(() => {
    window.localStorage.setItem("studio-clone-settings", JSON.stringify({ locale: "en" }));
  });
  await page.goto("/courses");
  await expect(page).toHaveTitle("Courses · Xadrez Digital");
  await expect(page.locator("main").getByRole("heading", { name: "Courses" })).toBeVisible();
});

/** SIG-1709: without a stored locale the courses catalog renders in pt-BR (the site default). */
test("courses renders Portuguese by default", async ({ page }) => {
  await page.goto("/courses");
  await expect(page.locator("main").getByRole("heading", { name: "Cursos" })).toBeVisible();
  await expect(page.locator("header nav").getByRole("link", { name: "Cursos" })).toBeVisible();
  await expect(page.locator("main").getByText("Courses")).toHaveCount(0);
  // The <title> comes from the pt-BR template without repeating the site name.
  await expect(page).toHaveTitle("Cursos · Xadrez Digital");
});
