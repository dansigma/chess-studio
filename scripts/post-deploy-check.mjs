#!/usr/bin/env node
/**
 * SIG-1765: post-deploy smoke check for the production vinext runtime.
 *
 * Fetches key URLs as a bot (plain GET, bot user-agent, no JavaScript)
 * and verifies each answers 200 with the expected <title>, canonical
 * URL, html lang, and robots directives in the raw HTML. This is the
 * check that catches the vinext ISR regression class (metadata missing
 * for bots while the hydrated page looks fine) after a production
 * deploy. Any failure is printed loudly and the process exits 1.
 *
 * Usage:
 *   node scripts/post-deploy-check.mjs [baseUrl]
 *   npm run post-deploy:check -- https://xadrez.digital
 *
 * Base URL resolution: positional argument, else POST_DEPLOY_BASE_URL,
 * else https://xadrez.digital. One published course and one free
 * lesson are discovered from /sitemap.xml when present (best effort —
 * a missing/broken sitemap is noted, not failed; the static pages are
 * the gate). Wiring this to the Workers Builds deploy is a manual Ops
 * step; see "Post-deploy check" in README.md.
 */
import process from "node:process";
import { pathToFileURL } from "node:url";

export const DEFAULT_BASE_URL = "https://xadrez.digital";
export const BOT_USER_AGENT =
  "Mozilla/5.0 (compatible; Googlebot/2.1; +https://developers.google.com/search/docs/crawling-indexing/googlebot)";

/**
 * Static expectations. `canonical: null` means the page must NOT declare
 * a canonical (e.g. /login never overrides the no-canonical default).
 * `canonical: "self"` (dynamic course/lesson checks) means the canonical
 * must equal the requested URL on the apex host.
 */
export const PAGE_CHECKS = [
  {
    path: "/",
    title: "Xadrez Digital – Revisão de Partidas, Stockfish e Exercícios",
    canonical: "https://xadrez.digital/",
    robotsMustNotInclude: "noindex",
  },
  {
    path: "/courses",
    title: "Cursos · Xadrez Digital",
    canonical: "https://xadrez.digital/courses",
    robotsMustNotInclude: "noindex",
  },
  {
    path: "/studio",
    title: "Studio · Xadrez Digital",
    canonical: "https://xadrez.digital/studio",
    robotsMustNotInclude: "noindex",
  },
  {
    path: "/puzzles",
    title: "Puzzles · Xadrez Digital",
    canonical: "https://xadrez.digital/puzzles",
    robotsMustNotInclude: "noindex",
  },
  {
    path: "/login",
    title: "Entrar · Xadrez Digital",
    canonical: null,
    robotsMustInclude: "noindex",
  },
];

export function resolveBaseUrl(argv = [], env = process.env) {
  const positional = argv.find((arg) => !arg.startsWith("-"));
  const raw = positional ?? env.POST_DEPLOY_BASE_URL ?? DEFAULT_BASE_URL;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`post-deploy-check: invalid base URL ${JSON.stringify(raw)}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`post-deploy-check: base URL must be http(s), got ${JSON.stringify(raw)}`);
  }
  return url.href.replace(/\/+$/, "");
}

function decodeEntities(value) {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&#x27;/gi, "'");
}

/** Normalized absolute URL (e.g. root gains its trailing slash), or null. */
export function normalizeAbsoluteUrl(value, base) {
  if (value == null) return null;
  try {
    return new URL(value, base).href;
  } catch {
    return null;
  }
}

/**
 * Parse the bot-visible metadata from raw HTML. Attribute order and
 * quoting style vary between renderers, so both orders are accepted.
 */
export function parsePageMetadata(html) {
  const titleMatch = html.match(/<title[^>]*>([^<]*)<\/title>/i);
  const langMatch = html.match(/<html[^>]*\blang\s*=\s*"([^"]*)"/i);
  const canonicalMatch =
    html.match(/<link[^>]*\brel\s*=\s*"canonical"[^>]*\bhref\s*=\s*"([^"]*)"/i) ??
    html.match(/<link[^>]*\bhref\s*=\s*"([^"]*)"[^>]*\brel\s*=\s*"canonical"/i);
  const robotsMatch =
    html.match(/<meta[^>]*\bname\s*=\s*"robots"[^>]*\bcontent\s*=\s*"([^"]*)"/i) ??
    html.match(/<meta[^>]*\bcontent\s*=\s*"([^"]*)"[^>]*\bname\s*=\s*"robots"/i);
  const descriptionMatch =
    html.match(/<meta[^>]*\bname\s*=\s*"description"[^>]*\bcontent\s*=\s*"([^"]*)"/i) ??
    html.match(/<meta[^>]*\bcontent\s*=\s*"([^"]*)"[^>]*\bname\s*=\s*"description"/i);
  const clean = (value) =>
    value == null ? null : decodeEntities(value).replace(/\s+/g, " ").trim();
  return {
    title: clean(titleMatch?.[1]),
    lang: clean(langMatch?.[1]),
    canonical: clean(canonicalMatch?.[1]),
    robots: clean(robotsMatch?.[1])?.toLowerCase() ?? null,
    description: clean(descriptionMatch?.[1]),
  };
}

/**
 * Evaluate one fetched page against its expectation. Returns a list of
 * human-readable problems (empty = pass). A non-200 status short-circuits:
 * the metadata of an error page is not the contract being checked.
 */
export function evaluatePage(check, { status, html }, pageUrl, baseUrl) {
  if (status !== 200) {
    return [`expected status 200, got ${status}`];
  }
  const problems = [];
  const meta = parsePageMetadata(html);

  if (check.title != null && meta.title !== check.title) {
    problems.push(
      `expected <title> ${JSON.stringify(check.title)}, got ${JSON.stringify(meta.title)}`,
    );
  }
  if (check.titleIncludes != null && !(meta.title ?? "").includes(check.titleIncludes)) {
    problems.push(
      `expected <title> to include ${JSON.stringify(check.titleIncludes)}, got ${JSON.stringify(meta.title)}`,
    );
  }

  const expectedLang = check.lang ?? "pt-BR";
  if ((meta.lang ?? "").toLowerCase() !== expectedLang.toLowerCase()) {
    problems.push(
      `expected html lang ${JSON.stringify(expectedLang)}, got ${JSON.stringify(meta.lang)}`,
    );
  }

  if (check.canonical === null) {
    if (meta.canonical != null) {
      problems.push(`expected no canonical link, got ${JSON.stringify(meta.canonical)}`);
    }
  } else {
    const expectedCanonical =
      check.canonical === "self"
        ? normalizeAbsoluteUrl(pageUrl, baseUrl)
        : normalizeAbsoluteUrl(check.canonical, baseUrl);
    const actualCanonical = normalizeAbsoluteUrl(meta.canonical, pageUrl);
    if (actualCanonical == null) {
      problems.push(`missing canonical link (expected ${JSON.stringify(expectedCanonical)})`);
    } else if (actualCanonical !== expectedCanonical) {
      problems.push(
        `expected canonical ${JSON.stringify(expectedCanonical)}, got ${JSON.stringify(actualCanonical)}`,
      );
    }
  }

  if (check.robotsMustInclude != null && !(meta.robots ?? "").includes(check.robotsMustInclude)) {
    problems.push(
      `expected robots meta to include ${JSON.stringify(check.robotsMustInclude)}, got ${JSON.stringify(meta.robots)}`,
    );
  }
  if (
    check.robotsMustNotInclude != null &&
    (meta.robots ?? "").includes(check.robotsMustNotInclude)
  ) {
    problems.push(
      `robots meta must not include ${JSON.stringify(check.robotsMustNotInclude)}, got ${JSON.stringify(meta.robots)}`,
    );
  }

  return problems;
}

/**
 * Pick the first published course path and first lesson path listed in
 * the sitemap (the sitemap only carries published courses and lessons
 * of free courses). Returns { coursePath, lessonPath } with nulls when
 * the sitemap lists none.
 */
export function discoverSitemapTargets(sitemapXml, baseUrl) {
  const baseOrigin = new URL(baseUrl).origin;
  let coursePath = null;
  let lessonPath = null;
  const locs = sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g);
  for (const match of locs) {
    let url;
    try {
      url = new URL(decodeEntities(match[1].trim()));
    } catch {
      continue;
    }
    if (url.origin !== baseOrigin) continue;
    const courseMatch = url.pathname.match(/^\/courses\/([^/]+)$/);
    const lessonMatch = url.pathname.match(/^\/courses\/([^/]+)\/([^/]+)$/);
    if (courseMatch && courseMatch[1] !== "admin" && coursePath == null) {
      coursePath = url.pathname;
    } else if (lessonMatch && lessonMatch[1] !== "admin" && lessonPath == null) {
      lessonPath = url.pathname;
    }
    if (coursePath != null && lessonPath != null) break;
  }
  return { coursePath, lessonPath };
}

/** Static page checks plus any course/lesson discovered in the sitemap. */
export function buildChecks(sitemapXml, baseUrl) {
  const checks = [...PAGE_CHECKS];
  if (sitemapXml) {
    const { coursePath, lessonPath } = discoverSitemapTargets(sitemapXml, baseUrl);
    if (coursePath != null) {
      checks.push({
        path: coursePath,
        titleIncludes: "Xadrez Digital",
        canonical: "self",
        robotsMustNotInclude: "noindex",
      });
    }
    if (lessonPath != null) {
      checks.push({
        path: lessonPath,
        titleIncludes: "Xadrez Digital",
        canonical: "self",
        robotsMustNotInclude: "noindex",
      });
    }
  }
  return checks;
}

async function fetchChecked(check, pageUrl, { fetchFn, retries, delayMs, sleepFn, baseUrl }) {
  let lastProblems = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (attempt > 0) await sleepFn(delayMs);
    let status;
    let html;
    try {
      const res = await fetchFn(pageUrl, {
        headers: { "user-agent": BOT_USER_AGENT, accept: "text/html" },
        redirect: "follow",
        ...(typeof AbortSignal?.timeout === "function"
          ? { signal: AbortSignal.timeout(20_000) }
          : {}),
      });
      status = res.status;
      html = await res.text();
    } catch (error) {
      lastProblems = [`fetch failed: ${error instanceof Error ? error.message : String(error)}`];
      continue;
    }
    const problems = evaluatePage(check, { status, html }, pageUrl, baseUrl);
    if (problems.length === 0) return [];
    lastProblems = problems;
  }
  return lastProblems ?? ["fetch failed"];
}

/**
 * Run every check against `baseUrl`. Returns { failures, notes } where
 * failures is [{ path, problems }] and notes are non-fatal observations
 * (e.g. sitemap discovery skipped).
 */
export async function checkProductionUrls({
  baseUrl,
  fetchFn = fetch,
  retries = 2,
  delayMs = 5_000,
  sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const notes = [];
  let sitemapXml = null;
  try {
    const res = await fetchFn(`${baseUrl}/sitemap.xml`, {
      headers: { "user-agent": BOT_USER_AGENT },
      redirect: "follow",
      ...(typeof AbortSignal?.timeout === "function"
        ? { signal: AbortSignal.timeout(20_000) }
        : {}),
    });
    if (res.ok) {
      sitemapXml = await res.text();
    } else {
      notes.push(`sitemap.xml answered ${res.status}; skipping course/lesson discovery`);
    }
  } catch (error) {
    notes.push(
      `sitemap.xml could not be fetched (${error instanceof Error ? error.message : String(error)}); skipping course/lesson discovery`,
    );
  }

  const failures = [];
  for (const check of buildChecks(sitemapXml, baseUrl)) {
    const pageUrl = `${baseUrl}${check.path}`;
    const problems = await fetchChecked(check, pageUrl, {
      fetchFn,
      retries,
      delayMs,
      sleepFn,
      baseUrl,
    });
    if (problems.length > 0) {
      failures.push({ path: check.path, problems });
    }
  }
  return { failures, notes };
}

async function main() {
  let baseUrl;
  try {
    baseUrl = resolveBaseUrl(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(`[post-deploy-check] ERROR: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }

  console.log(`[post-deploy-check] checking ${baseUrl} (bot view, raw HTML)`);
  const { failures, notes } = await checkProductionUrls({ baseUrl });
  for (const note of notes) {
    console.log(`[post-deploy-check] NOTE: ${note}`);
  }
  if (failures.length > 0) {
    for (const failure of failures) {
      for (const problem of failure.problems) {
        console.error(`[post-deploy-check] FAIL ${failure.path}: ${problem}`);
      }
    }
    console.error(
      `[post-deploy-check] FAILED: ${failures.length} URL(s) failed the post-deploy check against ${baseUrl}`,
    );
    process.exit(1);
  }
  console.log(`[post-deploy-check] OK: all key URLs serve 200 with expected title/canonical/lang`);
}

const invokedAsScript =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedAsScript) {
  await main();
}
