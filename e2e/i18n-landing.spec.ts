import { expect, test } from "@playwright/test";

/** SIG-1744: the landing follows the saved locale after hydration; the
 * server-rendered (indexable) HTML stays pt-BR. */
test("landing renders Portuguese by default", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Seu laboratório de xadrez.",
  );
  // SIG-1775: hero + final CTA share the primary action (2 links).
  const studioLinks = page.getByRole("link", { name: "Abrir o Studio" });
  await expect(studioLinks).toHaveCount(2);
  await expect(studioLinks.first()).toHaveAttribute("href", "/studio");
  await expect(page).toHaveTitle("Xadrez Digital – Revisão de Partidas, Stockfish e Exercícios");
  // SIG-1773: benefit sections below the hero, in order, pt-BR.
  await expect(page.getByRole("heading", { name: "Entenda por que você venceu ou em que lance a vitória escapou." })).toBeVisible();
  await expect(page.getByText("Pinokio — O motor que joga como gente")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Veja de perto as partidas das principais mesas." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Treine o olhar para os padrões que decidem suas partidas." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Treinar tática" })).toHaveAttribute("href", "/puzzles");
  // SIG-1786: Base Xadrez Digital & Pergunte ao Mestre.
  await expect(page.getByRole("heading", { name: "Monte seu repertório com 11 milhões de partidas reais." })).toBeVisible();
  await expect(page.getByText("Livro de aberturas").first()).toBeVisible();
  await expect(page.getByText("Base de partidas").first()).toBeVisible();
  await expect(page.getByText("Pergunte ao Mestre").first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tudo o que você estuda em um só lugar." })).toBeVisible();
  await expect(page.getByText(/Maia/)).toHaveCount(0);
  // SIG-1775: FAQ (native details, SSR text) + final CTA after the trust strip.
  await expect(page.getByRole("heading", { name: "Perguntas frequentes" })).toBeVisible();
  await expect(page.locator("details.landing-faq-item")).toHaveCount(5);
  await expect(page.getByText("É grátis?")).toBeVisible();
  await expect(page.getByText(/Acesso grátis/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sua próxima vitória começa na revisão da última partida." })).toBeVisible();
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
    "Your personal chess lab.",
  );
  const studioLinksEn = page.getByRole("link", { name: "Open Studio" });
  await expect(studioLinksEn).toHaveCount(2);
  await expect(studioLinksEn.first()).toHaveAttribute("href", "/studio");
  await expect(page.getByRole("link", { name: "Browse courses" })).toHaveAttribute("href", "/courses");
  await expect(page.getByText(/Seu laboratório/)).toHaveCount(0);
  await expect(page).toHaveTitle("Xadrez Digital – Chess Game Review, Stockfish & Puzzles");
  // SIG-1773 sections follow the locale too; Pinokio, never "Maia".
  await expect(page.getByRole("heading", { name: "See why you won—and the exact move it slipped away." })).toBeVisible();
  await expect(page.getByText("Pinokio — The engine that plays human")).toBeVisible();
  await expect(page.getByRole("link", { name: "Train tactics" })).toHaveAttribute("href", "/puzzles");
  // SIG-1786: database section in English.
  await expect(page.getByRole("heading", { name: "Build your repertoire on 11 million real games." })).toBeVisible();
  await expect(page.getByText("Opening book").first()).toBeVisible();
  await expect(page.getByText("Games database").first()).toBeVisible();
  await expect(page.getByText("Ask the Master").first()).toBeVisible();
  await expect(page.getByText(/Maia/)).toHaveCount(0);
  // SIG-1775: FAQ + final CTA follow the locale (Pinokio, never "Maia").
  await expect(page.getByRole("heading", { name: "Frequently asked questions" })).toBeVisible();
  await expect(page.getByText("Is it free?")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Your next win starts with reviewing your last game." })).toBeVisible();
});

test("landing puzzle accepts a legal mating drag and resets", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.locator(".xd-board").scrollIntoViewIfNeeded();
  const rook = page.getByRole("button", { name: "torre branca em e1" });
  await rook.dragTo(page.getByText("Mate em um", { exact: true }));
  await expect(rook).toHaveAttribute("aria-pressed", "false");
  await rook.dragTo(page.getByRole("button", { name: "e8", exact: true }));
  await expect(page.getByText("Te8# · Xeque-mate!")).toBeVisible();
  await page.getByRole("button", { name: "Reiniciar" }).click();
  await expect(rook).toBeVisible();
});
