import { expect, test } from "@playwright/test";

/** SIG-1744: the landing follows the saved locale after hydration; the
 * server-rendered (indexable) HTML stays pt-BR. */
test("landing renders Portuguese by default", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Estude xadrez a partir das suas partidas.",
  );
  // SIG-1775: hero + final CTA share the primary action (2 links).
  const studioLinks = page.getByRole("link", { name: "Abrir o Studio" });
  await expect(studioLinks).toHaveCount(2);
  await expect(studioLinks.first()).toHaveAttribute("href", "/studio");
  await expect(page).toHaveTitle("Xadrez Digital – Revisão de Partidas, Stockfish e Exercícios");
  // SIG-1773: benefit sections below the hero, in order, pt-BR.
  await expect(page.getByRole("heading", { name: "Revise todas as suas partidas, sem limite." })).toBeVisible();
  await expect(page.getByText("Pinokio — O motor que quer ser humano.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Acompanhe os grandes torneios ao vivo." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Treine seu olho tático todos os dias." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Treinar exercícios" })).toHaveAttribute("href", "/puzzles");
  // SIG-1786: Base Xadrez Digital & Pergunte ao Mestre.
  await expect(page.getByRole("heading", { name: "Explore mais de 11 milhões de partidas." })).toBeVisible();
  await expect(page.getByText("Livro de aberturas").first()).toBeVisible();
  await expect(page.getByText("Base de partidas").first()).toBeVisible();
  await expect(page.getByText("Pergunte ao Mestre").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Por que criar uma conta?" })).toBeVisible();
  await expect(page.getByText(/Maia/)).toHaveCount(0);
  // SIG-1775: FAQ (native details, SSR text) + final CTA after the trust strip.
  await expect(page.getByRole("heading", { name: "Perguntas frequentes" })).toBeVisible();
  await expect(page.locator("details.landing-faq-item")).toHaveCount(5);
  await expect(page.getByText("É grátis?")).toBeVisible();
  await expect(page.getByText(/Grátis durante o acesso antecipado/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pronto para revisar a próxima partida?" })).toBeVisible();
  // JSON-LD: Organization + WebSite + WebApplication server tags, parseable, no Course.
  const jsonLd = await page.locator('script[type="application/ld+json"]').first().textContent();
  const parsed = JSON.parse(jsonLd ?? "{}") as { "@graph"?: Array<{ "@type"?: string }> };
  expect(parsed["@graph"]?.map((node) => node["@type"])).toEqual(["Organization", "WebSite", "WebApplication"]);
});

test("landing renders English with the en locale stored", async ({ page, context }) => {
  await context.addInitScript(() => {
    window.localStorage.setItem("studio-clone-settings", JSON.stringify({ locale: "en" }));
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Study chess from your own games.",
  );
  const studioLinksEn = page.getByRole("link", { name: "Open the Studio" });
  await expect(studioLinksEn).toHaveCount(2);
  await expect(studioLinksEn.first()).toHaveAttribute("href", "/studio");
  await expect(page.getByRole("link", { name: "View courses" })).toHaveAttribute("href", "/courses");
  await expect(page.getByText(/Estude xadrez/)).toHaveCount(0);
  await expect(page).toHaveTitle("Xadrez Digital – Chess Game Review, Stockfish & Puzzles");
  // SIG-1773 sections follow the locale too; Pinokio, never "Maia".
  await expect(page.getByRole("heading", { name: "Review all your games, with no limits." })).toBeVisible();
  await expect(page.getByText("Pinokio — The engine that wants to be human.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Train puzzles" })).toHaveAttribute("href", "/puzzles");
  // SIG-1786: database section in English.
  await expect(page.getByRole("heading", { name: "Explore more than 11 million games." })).toBeVisible();
  await expect(page.getByText("Opening book").first()).toBeVisible();
  await expect(page.getByText("Games database").first()).toBeVisible();
  await expect(page.getByText("Ask the Master").first()).toBeVisible();
  await expect(page.getByText(/Maia/)).toHaveCount(0);
  // SIG-1775: FAQ + final CTA follow the locale (Pinokio, never "Maia").
  await expect(page.getByRole("heading", { name: "Frequently asked questions" })).toBeVisible();
  await expect(page.getByText("Is it free?")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ready to review your next game?" })).toBeVisible();
});
