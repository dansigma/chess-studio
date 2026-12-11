import { expect, test, type APIRequestContext } from "@playwright/test";

/**
 * SIG-1765: smoke set against the vinext production runtime (see
 * playwright.vinext.config.ts). The SEO assertions run on the raw HTML of
 * a plain request — no JavaScript, exactly what a bot/crawler sees —
 * because the regression class this guards (metadata missing for bots
 * under vinext ISR) is invisible in the hydrated DOM. Each test pairs
 * the bot assertions with one rendered assertion that the page loads.
 *
 * The course/lesson tests need the seeded fixture (e2e-vinext/seed.sql)
 * in a local Supabase whose URL/keys were exported before the vinext
 * build; without that env they self-skip instead of failing on an
 * unconfigured placeholder Supabase.
 */
const COURSE_SLUG = "vinext-smoke";
const COURSE_TITLE = "Vinext Smoke Course";
const CHAPTER_TITLE = "Smoke Chapter";
const LINE_TITLE = "Smoke Line";
const LINE_ID = "v1";

const hasSeededSupabase = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'");
}

/** Normalized absolute URL (root gains its trailing slash) for comparisons. */
function normalizeUrl(value: string): string {
  return new URL(value).href;
}

function botTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  return match ? decodeEntities(match[1]).trim() : null;
}

function botLang(html: string): string | null {
  const match = html.match(/<html[^>]*\blang="([^"]*)"/i);
  return match ? match[1].trim() : null;
}

function botCanonical(html: string): string | null {
  const match =
    html.match(/<link[^>]*\brel="canonical"[^>]*\bhref="([^"]*)"/i) ??
    html.match(/<link[^>]*\bhref="([^"]*)"[^>]*\brel="canonical"/i);
  return match ? decodeEntities(match[1].trim()) : null;
}

function botRobots(html: string): string | null {
  const match =
    html.match(/<meta[^>]*\bname="robots"[^>]*\bcontent="([^"]*)"/i) ??
    html.match(/<meta[^>]*\bcontent="([^"]*)"[^>]*\bname="robots"/i);
  return match ? decodeEntities(match[1].trim()) : null;
}

async function getHtml(
  request: APIRequestContext,
  path: string,
): Promise<{ status: number; html: string }> {
  const res = await request.get(path);
  return { status: res.status(), html: await res.text() };
}

/** The SEO contract every indexable vinext page must serve to bots. */
function expectIndexableBotHtml(
  html: string,
  expected: { title: string; canonical: string },
): void {
  expect(botLang(html), "lang").toBe("pt-BR");
  expect(botTitle(html), "title").toBe(expected.title);
  const canonical = botCanonical(html);
  expect(canonical, "canonical present").not.toBeNull();
  expect(normalizeUrl(canonical!), "canonical").toBe(normalizeUrl(expected.canonical));
  expect(botRobots(html) ?? "", "robots must not noindex").not.toContain("noindex");
}

test("home: bot HTML carries landing SEO metadata and the landing renders", async ({
  page,
  request,
}) => {
  const { status, html } = await getHtml(request, "/");
  expect(status).toBe(200);
  expectIndexableBotHtml(html, {
    title: "Xadrez Digital – Revisão de Partidas, Stockfish e Exercícios",
    canonical: "https://xadrez.digital/",
  });
  // SIG-1773: the benefit sections are part of the indexable server HTML
  // (raw request above, no JS), with Pinokio named as such.
  expect(html, "bot HTML carries the review section").toContain("Revise todas as suas partidas");
  expect(html, "bot HTML carries the Pinokio tagline").toContain("O motor que quer ser humano");
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: "Estude xadrez a partir das suas partidas." }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 2, name: "Acompanhe os grandes torneios ao vivo." }),
  ).toBeVisible();
});

test("courses catalog: bot HTML carries catalog SEO metadata", async ({ request }) => {
  test.skip(!hasSeededSupabase, "needs the seeded local Supabase (see file header)");
  const { status, html } = await getHtml(request, "/courses");
  expect(status).toBe(200);
  expectIndexableBotHtml(html, {
    title: "Cursos · Xadrez Digital",
    canonical: "https://xadrez.digital/courses",
  });
});

test("course page: bot HTML carries course SEO metadata and the course renders", async ({
  page,
  request,
}) => {
  test.skip(!hasSeededSupabase, "needs the seeded local Supabase (see file header)");
  const path = `/courses/${COURSE_SLUG}`;
  const { status, html } = await getHtml(request, path);
  expect(status, "seeded course must exist (seed.sql applied before the build?)").toBe(200);
  expectIndexableBotHtml(html, {
    title: `${COURSE_TITLE} · Xadrez Digital`,
    canonical: `https://xadrez.digital/courses/${COURSE_SLUG}`,
  });
  await page.goto(path);
  await expect(page.getByText(COURSE_TITLE).first()).toBeVisible();
  await expect(page.getByText(LINE_TITLE).first()).toBeVisible();
});

test("free lesson: bot HTML carries lesson SEO metadata and the lesson renders", async ({
  page,
  request,
}) => {
  test.skip(!hasSeededSupabase, "needs the seeded local Supabase (see file header)");
  const path = `/courses/${COURSE_SLUG}/${LINE_ID}`;
  const { status, html } = await getHtml(request, path);
  expect(status, "seeded free lesson must exist (seed.sql applied before the build?)").toBe(200);
  expectIndexableBotHtml(html, {
    title: `${LINE_TITLE} · ${CHAPTER_TITLE} · ${COURSE_TITLE} · Xadrez Digital`,
    canonical: `https://xadrez.digital/courses/${COURSE_SLUG}/${LINE_ID}`,
  });
  await page.goto(path);
  await expect(page.getByRole("heading", { name: LINE_TITLE })).toBeVisible();
});

test("login: bot HTML is noindex with the Entrar title, and the form renders", async ({
  page,
  request,
}) => {
  const { status, html } = await getHtml(request, "/login");
  expect(status).toBe(200);
  expect(botLang(html), "lang").toBe("pt-BR");
  expect(botTitle(html), "title").toBe("Entrar · Xadrez Digital");
  expect(botRobots(html), "robots").toContain("noindex");
  expect(botCanonical(html), "login must not declare a canonical").toBeNull();

  // Site default locale is pt-BR (no stored locale seeded here).
  await page.goto("/login");
  await expect(page.getByLabel("E-mail")).toBeVisible();
  await expect(page.getByLabel("Senha")).toBeVisible();
  await expect(page.locator("main").getByRole("button", { name: "Entrar" })).toBeVisible();
});

test("studio: bot HTML carries studio SEO metadata and the board loads", async ({
  page,
  request,
}) => {
  const { status, html } = await getHtml(request, "/studio");
  expect(status).toBe(200);
  expectIndexableBotHtml(html, {
    title: "Studio · Xadrez Digital",
    canonical: "https://xadrez.digital/studio",
  });

  await page.goto("/studio");
  const board = page.locator("[data-board-image]");
  await expect(board.locator('[data-square="e2"]')).toBeVisible();
});
