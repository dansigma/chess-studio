import { expect, test } from "@playwright/test";

/**
 * SIG-1064: an anonymous visit to /coach-invite/<token> is sent to /login with next preserved.
 * SIG-1760: it also opens on the sign-up tab with the invite banner, and the
 * raw token is never echoed into the login page.
 */
test("anonymous visit to /coach-invite/<token> ends on /login with next preserved", async ({ page }) => {
  const token = "a".repeat(43);
  await page.goto(`/coach-invite/${token}`);
  // The login redirect preserves the target as ?next=/coach-invite/<token>, so
  // the raw URL still contains "/coach-invite". Compare the pathname instead,
  // which is what the guard actually controls (same pattern as admin-users).
  const url = () => new URL(page.url());
  await expect.poll(() => url().pathname).not.toBe(`/coach-invite/${token}`);
  await expect.poll(() => url().pathname).toBe("/login");
  expect(url().searchParams.get("next")).toBe(`/coach-invite/${token}`);
  expect(url().searchParams.get("mode")).toBe("signup");
  await expect(page.getByRole("heading", { name: /coach invite|convite de treinador/i })).toHaveCount(0);

  // SIG-1760: site default is pt-BR — generic invite banner (never the raw
  // token), sign-up tab selected, sign-up heading.
  await expect(page.getByText("Você foi convidado por um treinador — crie sua conta ou entre")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Cadastrar-se" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Criar uma conta" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(token);
});

test("SIG-1760: a non-invite next shows no invite banner and opens on sign-in", async ({ page }) => {
  await page.goto("/login?next=%2Fstudio");
  await expect(page.getByRole("heading", { name: "Bem-vindo de volta" })).toBeVisible();
  await expect(page.getByText("Você foi convidado por um treinador — crie sua conta ou entre")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Entrar" })).toHaveAttribute("aria-selected", "true");
});

test("SIG-1760: an invite next without a mode param still opens on sign-up with the banner", async ({ page }) => {
  const token = "b".repeat(43);
  await page.goto(`/login?next=${encodeURIComponent(`/coach-invite/${token}`)}`);
  await expect(page.getByText("Você foi convidado por um treinador — crie sua conta ou entre")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Cadastrar-se" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("body")).not.toContainText(token);
});
