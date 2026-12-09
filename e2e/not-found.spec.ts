import { expect, test } from "@playwright/test";

/** SIG-1727: branded 404s — real HTTP 404 + noindex, pt-BR default copy,
 * shared header/footer chrome, and way-back links. The course routes keep
 * the courses not-found UI but answer 404 (not a 200 shell) when the slug
 * does not exist (visitor-independent existence check; an existing
 * archived course still renders the browser fallback). */
test("unknown URLs answer the branded pt-BR 404 in the current (dark) theme", async ({ request }) => {
  for (const path of ["/nao-existe-xyz", "/en"]) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(404);
    const html = await res.text();
    expect(html, path).toContain("Página não encontrada");
    expect(html, path).toMatch(/name="robots"[^>]*noindex/);
    // Server HTML already carries the dark scheme: no white flash.
    expect(html, path).toContain('data-color-scheme="dark"');
    // Way back: Início / Cursos / Exercícios / Studio.
    expect(html, path).toContain('href="/"');
    expect(html, path).toContain('href="/courses"');
    expect(html, path).toContain('href="/puzzles"');
    expect(html, path).toContain('href="/studio"');
    expect(html, path).toContain("Início");
  }
});

// The courses boundary is a client component: under Next its copy arrives
// with hydration rather than in the streamed HTML, so these two drive a
// real page (status from the navigation response, copy from the DOM).
test("an unknown course slug answers 404 with the courses not-found UI", async ({ page }) => {
  const res = await page.goto("/courses/nao-existe-xyz");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Curso não encontrado." })).toBeVisible();
  await expect(page.getByRole("link", { name: "Voltar aos cursos" })).toBeVisible();
});

test("an unknown lesson slug answers 404 with the courses not-found UI", async ({ page }) => {
  const res = await page.goto("/courses/nao-existe-xyz/linha-inexistente");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "Curso não encontrado." })).toBeVisible();
});
