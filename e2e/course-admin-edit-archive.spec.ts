import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceKey = process.env.SUPABASE_SECRET_KEY ?? "";
const adminEmail = process.env.E2E_COURSE_ADMIN_EMAIL ?? "";
const adminPassword = process.env.E2E_COURSE_ADMIN_PASSWORD ?? "";
const localSupabase = /^http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/?$/.test(url);

async function signIn(page: Page, email: string, password: string, baseURL?: string) {
  await page.goto(baseURL ? new URL("/login", baseURL).href : "/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.locator('input[type="password"]').fill(password);
  // SIG-1743: the site header's own sign-in trigger lives outside <main>.
  await page.locator("main").getByRole("button", { name: /^(Sign in|Entrar)$/ }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
}

test("admin edits and archives a course while its enrolled student retains access", async ({ page, browser }) => {
  test.skip(!localSupabase || !serviceKey || !adminEmail || !adminPassword,
    "requires a migrated local Supabase with a service key and E2E_COURSE_ADMIN_EMAIL/PASSWORD");
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });
  const id = randomUUID();
  const slug = `archive-test-${id}`;
  const email = `${id}@example.com`;
  const password = randomUUID();
  const before = `Archive test ${id}`;
  const after = `Edited archive test ${id}`;
  const { data: { user }, error: studentError } = await service.auth.admin.createUser({ email, password, email_confirm: true });
  expect(studentError).toBeNull();
  if (!user) throw new Error("Missing student fixture");

  try {
    const { error: courseError } = await service.from("courses").insert({
      id, slug, title: before, status: "published", theme: "openings", color: "white",
      access_tier: "free", summary: "Course archive Playwright fixture.",
      chapters: [{ id: "chapter-1", title: "Main chapter", variations: [{ id: "line-1", title: "Main line", pgn: "1. e4 e5" }] }],
    });
    expect(courseError).toBeNull();
    const { error: enrollmentError } = await service.from("course_enrollments").insert({ course_id: id, user_id: user.id });
    expect(enrollmentError).toBeNull();

    await signIn(page, adminEmail, adminPassword);
    await page.goto(`/courses/${slug}`);
    await page.getByRole("link", { name: /^(Edit|Editar)$/ }).click();
    await expect(page).toHaveURL(new RegExp(`/courses/admin\\?course=${id}$`));
    // SIG-1696: the editor shows no course list; the list is one link away.
    await expect(page.getByRole("table")).toHaveCount(0);
    const title = page.getByLabel(/^(Title|Título)$/);
    await expect(title).toHaveValue(before);
    await title.fill(after);
    await page.getByRole("button", { name: /^(Save draft|Salvar rascunho)$/ }).click();
    await expect.poll(async () => (await service.from("courses").select("title").eq("id", id).single()).data?.title).toBe(after);

    page.once("dialog", (dialog) => void dialog.accept());
    await page.getByRole("button", { name: /^(Archive|Arquivar)$/ }).click();
    // Archiving stays in the editor; the list shows the new status and the enrollment.
    await expect(page.getByText(/^(Archived|Arquivado) — /)).toBeVisible();
    await page.getByRole("link", { name: /^← (Courses|Cursos)$/ }).click();
    await expect(page).toHaveURL(/\/courses\/admin$/);
    const row = page.getByRole("row").filter({ hasText: after });
    await expect(row).toContainText(/Archived|Arquivado/);
    await expect(row.getByRole("cell").nth(3)).toHaveText("1");

    await page.goto("/courses");
    await expect(page.getByRole("link", { name: after, exact: true })).toHaveCount(0);

    const student = await browser.newPage();
    try {
      const courseUrl = new URL(`/courses/${slug}`, page.url()).href;
      // SIG-1727: the slug is unreadable without a session, so anonymous
      // visitors get a real 404 with the not-found UI (noindex) instead of
      // the course; the enrolled student's session still resolves it below.
      const anonymous = await student.goto(courseUrl);
      expect(anonymous?.status()).toBe(404);
      await expect(student.getByRole("heading", { name: after, exact: true })).toHaveCount(0);
      await expect(student.getByRole("link", { name: /Back to|Voltar/ })).toBeVisible();
      await signIn(student, email, password, courseUrl);
      await student.goto(courseUrl);
      await expect(student.getByRole("heading", { name: after, exact: true })).toBeVisible();
      await expect(student.getByRole("link", { name: /^(Edit|Editar)$/ })).toHaveCount(0);
    } finally {
      await student.close();
    }
  } finally {
    await service.from("courses").delete().eq("id", id);
    await service.auth.admin.deleteUser(user.id);
  }
});
