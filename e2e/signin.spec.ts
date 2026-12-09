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
 * SIG-932: sign-in smoke — self-skips unless E2E_TEST_USER and
 * E2E_TEST_PASSWORD secrets are present (local runs and CI without
 * secrets stay green without hitting Supabase).
 */
const hasCredentials = Boolean(process.env.E2E_TEST_USER && process.env.E2E_TEST_PASSWORD);

test.skip(!hasCredentials, "needs E2E_TEST_USER + E2E_TEST_PASSWORD");

test("sign-in redirects away from /login", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_TEST_USER!);
  await page.getByLabel("Password", { exact: true }).fill(process.env.E2E_TEST_PASSWORD!);
  // SIG-1743: the site header now sits above the form with its own
  // "Sign in" trigger — scope the submit button to <main>.
  await page.locator("main").getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
});
