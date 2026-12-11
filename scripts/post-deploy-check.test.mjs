import assert from "node:assert/strict";
import test from "node:test";
import {
  PAGE_CHECKS,
  buildChecks,
  checkProductionUrls,
  discoverSitemapTargets,
  evaluatePage,
  parsePageMetadata,
  resolveBaseUrl,
} from "./post-deploy-check.mjs";

const BASE = "https://xadrez.digital";

/**
 * Fixture HTML in vinext's rendered shape: note the deliberately varied
 * attribute order (content before name, href before rel) — the parser
 * must not depend on one renderer's ordering.
 */
function fixtureHtml({ title, canonical, lang = "pt-BR", robots, description }) {
  return [
    "<!DOCTYPE html>",
    `<html lang="${lang}" data-color-scheme="dark">`,
    "<head>",
    title != null ? `<title>${title}</title>` : "",
    description != null ? `<meta content="${description}" name="description"/>` : "",
    robots != null ? `<meta content="${robots}" name="robots"/>` : "",
    canonical != null ? `<link href="${canonical}" rel="canonical"/>` : "",
    "</head><body>x</body></html>",
  ].join("\n");
}

const HOME = PAGE_CHECKS.find((check) => check.path === "/");

test("SIG-1785: PAGE_CHECKS pins the refined home title for /", () => {
  assert.equal(HOME.title, "Xadrez Digital – Revisão de Partidas, Stockfish e Exercícios");
  assert.equal(HOME.canonical, "https://xadrez.digital/");
});
const LOGIN = PAGE_CHECKS.find((check) => check.path === "/login");
const COURSES = PAGE_CHECKS.find((check) => check.path === "/courses");

test("parsePageMetadata reads title, lang, canonical, robots regardless of attribute order", () => {
  const meta = parsePageMetadata(
    fixtureHtml({
      title: "Cursos · Xadrez Digital",
      canonical: "https://xadrez.digital/courses",
      robots: "index, follow",
      description: "Escolha um tema",
    }),
  );
  assert.equal(meta.title, "Cursos · Xadrez Digital");
  assert.equal(meta.lang, "pt-BR");
  assert.equal(meta.canonical, "https://xadrez.digital/courses");
  assert.equal(meta.robots, "index, follow");
  assert.equal(meta.description, "Escolha um tema");
});

test("parsePageMetadata returns nulls for absent tags and decodes entities", () => {
  const meta = parsePageMetadata(
    '<html><head><title>Tom &amp; Jerry</title><meta name="robots" content="NOINDEX, NoFollow"></head></html>',
  );
  assert.equal(meta.title, "Tom & Jerry");
  assert.equal(meta.lang, null);
  assert.equal(meta.canonical, null);
  assert.equal(meta.robots, "noindex, nofollow");
  assert.equal(meta.description, null);
});

test("evaluatePage passes a correct home page (canonical trailing-slash normalized)", () => {
  // vinext renders the root canonical without the trailing slash while
  // the expectation carries it; URL normalization must reconcile them.
  const html = fixtureHtml({ title: HOME.title, canonical: "https://xadrez.digital" });
  assert.deepEqual(evaluatePage(HOME, { status: 200, html }, `${BASE}/`, BASE), []);
});

test("evaluatePage fails loudly on non-200 without metadata noise", () => {
  const problems = evaluatePage(HOME, { status: 500, html: "<title>err</title>" }, `${BASE}/`, BASE);
  assert.deepEqual(problems, ["expected status 200, got 500"]);
});

test("evaluatePage names wrong title, missing canonical, and wrong lang", () => {
  const html = fixtureHtml({ title: "Wrong", canonical: null, lang: "en" });
  const problems = evaluatePage(COURSES, { status: 200, html }, `${BASE}/courses`, BASE);
  assert.ok(problems.some((p) => p.includes("<title>")), problems.join("; "));
  assert.ok(problems.some((p) => p.includes("canonical")), problems.join("; "));
  assert.ok(problems.some((p) => p.includes("lang")), problems.join("; "));
});

test("evaluatePage fails an indexable page that serves noindex (the vinext ISR regression)", () => {
  const html = fixtureHtml({
    title: COURSES.title,
    canonical: COURSES.canonical,
    robots: "noindex, nofollow",
  });
  const problems = evaluatePage(COURSES, { status: 200, html }, `${BASE}/courses`, BASE);
  assert.ok(problems.some((p) => p.includes("noindex")), problems.join("; "));
});

test("evaluatePage enforces the login contract: noindex required, canonical forbidden", () => {
  const good = fixtureHtml({ title: LOGIN.title, canonical: null, robots: "noindex, nofollow" });
  assert.deepEqual(evaluatePage(LOGIN, { status: 200, html: good }, `${BASE}/login`, BASE), []);

  const missingRobots = fixtureHtml({ title: LOGIN.title, canonical: null });
  const problems1 = evaluatePage(
    LOGIN,
    { status: 200, html: missingRobots },
    `${BASE}/login`,
    BASE,
  );
  assert.ok(problems1.some((p) => p.includes("robots")), problems1.join("; "));

  const withCanonical = fixtureHtml({
    title: LOGIN.title,
    canonical: "https://xadrez.digital/login",
    robots: "noindex, nofollow",
  });
  const problems2 = evaluatePage(
    LOGIN,
    { status: 200, html: withCanonical },
    `${BASE}/login`,
    BASE,
  );
  assert.ok(problems2.some((p) => p.includes("no canonical")), problems2.join("; "));
});

test("evaluatePage resolves a relative canonical against the page URL (self check)", () => {
  const check = { path: "/courses/x", titleIncludes: "Xadrez Digital", canonical: "self" };
  const html = fixtureHtml({ title: "X · Xadrez Digital", canonical: "/courses/x" });
  assert.deepEqual(evaluatePage(check, { status: 200, html }, `${BASE}/courses/x`, BASE), []);

  const wrong = fixtureHtml({
    title: "X · Xadrez Digital",
    canonical: "https://xadrez.digital/courses/y",
  });
  const problems = evaluatePage(check, { status: 200, html: wrong }, `${BASE}/courses/x`, BASE);
  assert.ok(problems.some((p) => p.includes("canonical")), problems.join("; "));
});

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset>
  <url><loc>https://xadrez.digital/</loc></url>
  <url><loc>https://xadrez.digital/courses</loc></url>
  <url><loc>https://xadrez.digital/courses/admin</loc></url>
  <url><loc>https://xadrez.digital/courses/aberturas</loc></url>
  <url><loc>https://xadrez.digital/courses/aberturas/linha-1</loc></url>
  <url><loc>https://other.example/courses/externo</loc></url>
</urlset>`;

test("discoverSitemapTargets picks the first course and lesson on the apex host", () => {
  assert.deepEqual(discoverSitemapTargets(SITEMAP, BASE), {
    coursePath: "/courses/aberturas",
    lessonPath: "/courses/aberturas/linha-1",
  });
  assert.deepEqual(discoverSitemapTargets("<urlset/>", BASE), {
    coursePath: null,
    lessonPath: null,
  });
});

test("buildChecks appends dynamic course/lesson checks only when the sitemap lists them", () => {
  const withSitemap = buildChecks(SITEMAP, BASE);
  assert.equal(withSitemap.length, PAGE_CHECKS.length + 2);
  assert.equal(withSitemap.at(-2).path, "/courses/aberturas");
  assert.equal(withSitemap.at(-1).path, "/courses/aberturas/linha-1");
  assert.equal(withSitemap.at(-1).canonical, "self");

  assert.equal(buildChecks(null, BASE).length, PAGE_CHECKS.length);
});

function okFetch(pages) {
  return async (url) => {
    const path = new URL(url).pathname;
    if (path === "/sitemap.xml") {
      return { ok: true, status: 200, text: async () => SITEMAP };
    }
    const html = pages[path];
    if (html == null) return { ok: false, status: 404, text: async () => "not found" };
    return { ok: true, status: 200, text: async () => html };
  };
}

function goodPages() {
  const pages = {};
  for (const check of PAGE_CHECKS) {
    pages[check.path] =
      check.canonical == null
        ? fixtureHtml({ title: check.title, canonical: null, robots: "noindex, nofollow" })
        : fixtureHtml({ title: check.title, canonical: check.canonical });
  }
  pages["/courses/aberturas"] = fixtureHtml({
    title: "Aberturas · Xadrez Digital",
    canonical: "https://xadrez.digital/courses/aberturas",
  });
  pages["/courses/aberturas/linha-1"] = fixtureHtml({
    title: "Linha 1 · Cap · Aberturas · Xadrez Digital",
    canonical: "https://xadrez.digital/courses/aberturas/linha-1",
  });
  return pages;
}

test("checkProductionUrls passes when every static and discovered page is correct", async () => {
  const { failures, notes } = await checkProductionUrls({
    baseUrl: BASE,
    fetchFn: okFetch(goodPages()),
    retries: 0,
    sleepFn: async () => {},
  });
  assert.deepEqual(failures, []);
  assert.deepEqual(notes, []);
});

test("checkProductionUrls fails the exact URL whose metadata regressed", async () => {
  const pages = goodPages();
  pages["/courses"] = fixtureHtml({ title: "Cursos", canonical: null, robots: "noindex" });
  const { failures } = await checkProductionUrls({
    baseUrl: BASE,
    fetchFn: okFetch(pages),
    retries: 0,
    sleepFn: async () => {},
  });
  assert.equal(failures.length, 1);
  assert.equal(failures[0].path, "/courses");
  assert.ok(failures[0].problems.length >= 2, failures[0].problems.join("; "));
});

test("checkProductionUrls retries transient failures before declaring failure", async () => {
  const pages = goodPages();
  let homeHits = 0;
  let sleeps = 0;
  const fetchFn = async (url) => {
    const path = new URL(url).pathname;
    if (path === "/" && (homeHits += 1) < 3) {
      return { ok: false, status: 502, text: async () => "bad gateway" };
    }
    return okFetch(pages)(url);
  };
  const { failures } = await checkProductionUrls({
    baseUrl: BASE,
    fetchFn,
    retries: 2,
    delayMs: 1,
    sleepFn: async () => {
      sleeps += 1;
    },
  });
  assert.deepEqual(failures, []);
  assert.equal(homeHits, 3);
  assert.equal(sleeps, 2);
});

test("checkProductionUrls reports fetch errors per URL and notes a missing sitemap", async () => {
  const fetchFn = async (url) => {
    if (new URL(url).pathname === "/sitemap.xml") throw new Error("ECONNREFUSED");
    return okFetch(goodPages())(url);
  };
  const failing = await checkProductionUrls({
    baseUrl: BASE,
    fetchFn: async (url) => {
      if (new URL(url).pathname === "/studio") throw new Error("socket hang up");
      return fetchFn(url);
    },
    retries: 0,
    sleepFn: async () => {},
  });
  assert.equal(failing.failures.length, 1);
  assert.equal(failing.failures[0].path, "/studio");
  assert.ok(failing.failures[0].problems[0].includes("socket hang up"));
  assert.ok(failing.notes.some((note) => note.includes("sitemap.xml")));
});

test("resolveBaseUrl prefers argv, then env, then the production default, and strips slashes", () => {
  assert.equal(resolveBaseUrl(["https://staging.example/"], {}), "https://staging.example");
  assert.equal(
    resolveBaseUrl([], { POST_DEPLOY_BASE_URL: "https://preview.example///" }),
    "https://preview.example",
  );
  assert.equal(resolveBaseUrl([], {}), BASE);
  assert.throws(() => resolveBaseUrl(["not a url"], {}), /invalid base URL/);
  assert.throws(() => resolveBaseUrl(["ftp://x.example"], {}), /must be http\(s\)/);
});
