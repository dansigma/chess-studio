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

/** Top offset (viewport px) of the English legal version, once scrolled into view. */
async function englishVersionTop(page: import("@playwright/test").Page): Promise<number> {
  return page.evaluate(() => document.getElementById("en")?.getBoundingClientRect().top ?? -1);
}

/** SIG-1057: legal pages, their English-path redirects, and the login consent line / Google button. */
test("/privacidade and /termos render", async ({ page }) => {
  await page.goto("/privacidade");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Política de Privacidade");
  await expect(page.getByText("Rascunho — sujeito a revisão jurídica")).toHaveCount(0);
  await expect(page.getByText(/62\.281\.698\/0001-18/).first()).toBeVisible();
  await expect(page.getByText(/contato@xadrez\.digital/).first()).toBeVisible();
  await expect(page.getByText(/\[(RAZÃO SOCIAL|CNPJ|DATA|COMARCA)\]/)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Privacy Policy/ })).toBeVisible();
  // SIG-1744: with English selected (SEEDED above), the English version is
  // scrolled into view on load (its top sits at the viewport top, below
  // the scroll margin) instead of leaving the reader at the pt-BR text.
  await expect.poll(() => englishVersionTop(page)).toBeGreaterThanOrEqual(0);
  await expect.poll(() => englishVersionTop(page)).toBeLessThan(200);

  await page.goto("/termos");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Termos de Uso");
  await expect(page.getByRole("heading", { name: /Terms of Use \(English version\)/ })).toBeVisible();
  await expect.poll(() => englishVersionTop(page)).toBeLessThan(200);
});

// SIG-1743: legal pages wear the same site header/footer as every public
// page — nav with Entrar instead of the former text-only header, and the
// six-link footer ending the page.
test("legal pages use the site header and footer", async ({ page }) => {
  await page.goto("/privacidade");
  const header = page.getByRole("banner");
  await expect(header.getByRole("link", { name: "Courses" })).toHaveAttribute("href", "/courses");
  await expect(header.getByRole("link", { name: "Puzzles" })).toHaveAttribute("href", "/puzzles");
  await expect(header.getByRole("link", { name: "Studio" })).toHaveAttribute("href", "/studio");
  await expect(header.getByRole("button", { name: "Sign in" })).toBeVisible();

  const footer = page.getByRole("contentinfo");
  const footerLinks = footer.getByRole("link");
  await expect(footerLinks).toHaveCount(6);
  await expect(footerLinks.nth(0)).toHaveText("Courses");
  await expect(footerLinks.nth(1)).toHaveText("Puzzles");
  await expect(footerLinks.nth(2)).toHaveText("Studio");
  await expect(footerLinks.nth(3)).toHaveText("Contact");
  await expect(footerLinks.nth(3)).toHaveAttribute("href", "mailto:contato@xadrez.digital");
  await expect(footerLinks.nth(4)).toHaveText("Terms");
  await expect(footerLinks.nth(5)).toHaveText("Privacy");
});

test("/privacy and /terms redirect to the Portuguese routes", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page).toHaveURL(/\/privacidade$/);
  await page.goto("/terms");
  await expect(page).toHaveURL(/\/termos$/);
});

test("login shows the legal consent line and, when Supabase is configured, the Google button", async ({ page }) => {
  await page.goto("/login");
  // SIG-1743: /login has its own title, the site header/footer, and a side
  // panel listing the landing benefits (free courses, puzzles, analysis).
  // SIG-1744: the seeded English locale localizes the tab title too
  // (server metadata stays pt-BR; see src/i18n/page-titles.ts).
  await expect(page).toHaveTitle("Sign in · Xadrez Digital");
  await expect(page.locator("#email")).toHaveAttribute("placeholder", "you@example.com");
  await expect(page.getByRole("banner").getByRole("link", { name: "Courses" })).toBeVisible();
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Contact" })).toHaveAttribute(
    "href",
    "mailto:contato@xadrez.digital",
  );
  await expect(page.getByText("Free courses with explanations next to the board")).toBeVisible();
  await expect(page.getByText("Tactics puzzles to train your calculation")).toBeVisible();
  await expect(page.getByText("Engine analysis studio, right in the browser")).toBeVisible();
  await expect(page.getByText("Repertoires, notes and boards synced to your account")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Terms of Use" })).toHaveAttribute("href", "/termos");
  await expect(page.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacidade");

  const configured = (await page.getByText("Add NEXT_PUBLIC_SUPABASE_URL").count()) === 0;
  test.skip(!configured, "Supabase env is not configured on the e2e server; the Google button is hidden by design.");

  const google = page.getByRole("button", { name: "Continue with Google" });
  await expect(google).toBeVisible();
  await page.getByRole("tab", { name: "Sign up" }).click();
  await expect(google).toBeVisible();
});
