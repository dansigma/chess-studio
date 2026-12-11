#!/usr/bin/env node
// SIG-1736: query the Workers Analytics Engine funnel dataset (`xd_funnel`,
// written by POST /api/events — see src/lib/analytics-events.ts for the data
// point shape) and print counts per event, and per CTA for cta_click.
//
// Usage:
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
//     node scripts/analytics/funnel.mjs [days]
//
// `days` defaults to 30. The token needs the Analytics Engine read
// permission for the account; it is read from the environment and never
// printed. Abort with a usage error (no request made) when either env var
// is missing.

const DATASET = "xd_funnel";
const SQL_API_BASE = "https://api.cloudflare.com/client/v4/accounts";
const DEFAULT_DAYS = 30;
const MAX_DAYS = 365;

export function parseDays(argv) {
  const raw = argv[2];
  if (raw === undefined) {
    return DEFAULT_DAYS;
  }
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    return null;
  }
  return days;
}

export function buildQueries(days) {
  // `timestamp` is a built-in column of every Analytics Engine dataset.
  // Blobs are 1-indexed in SQL: blob1 = event, blob2 = CTA id ("" for
  // non-cta_click events), blob3 = path (see analytics-events.ts).
  const since = `timestamp >= now() - INTERVAL '${days}' DAY`;
  return {
    events: `SELECT blob1 AS event, count() AS events FROM ${DATASET} WHERE ${since} GROUP BY blob1 ORDER BY events DESC`,
    ctas: `SELECT blob2 AS cta, count() AS clicks FROM ${DATASET} WHERE ${since} AND blob1 = 'cta_click' GROUP BY blob2 ORDER BY clicks DESC`,
  };
}

async function querySql(accountId, token, sql, fetchImpl) {
  const response = await fetchImpl(`${SQL_API_BASE}/${accountId}/analytics_engine/sql`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query: sql }),
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok || !parsed || parsed.success !== true) {
    const detail =
      parsed?.errors?.map((e) => e?.message).filter(Boolean).join("; ") ||
      `HTTP ${response.status}`;
    throw new Error(`Analytics Engine query failed: ${detail}`);
  }
  // The SQL API returns rows under `data`; tolerate a `result` envelope too.
  const rows = Array.isArray(parsed.data) ? parsed.data : parsed.result;
  return Array.isArray(rows) ? rows : [];
}

export function formatReport(days, events, ctas) {
  const lines = [`Funnel events (last ${days} days, dataset ${DATASET}):`];
  if (events.length === 0) {
    lines.push("  (no events)");
  } else {
    for (const row of events) {
      lines.push(`  ${row.event}: ${row.events}`);
    }
  }
  lines.push("", "CTA clicks:");
  if (ctas.length === 0) {
    lines.push("  (no CTA clicks)");
  } else {
    for (const row of ctas) {
      lines.push(`  ${row.cta || "(unknown)"}: ${row.clicks}`);
    }
  }
  return lines.join("\n");
}

export async function main(argv = process.argv, env = process.env, fetchImpl = fetch) {
  const days = parseDays(argv);
  const token = env.CLOUDFLARE_API_TOKEN;
  const accountId = env.CLOUDFLARE_ACCOUNT_ID;
  if (days === null || !token || !accountId) {
    console.error(
      "Usage: CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node scripts/analytics/funnel.mjs [days 1-365]",
    );
    return 2;
  }
  const { events: eventsSql, ctas: ctasSql } = buildQueries(days);
  const events = await querySql(accountId, token, eventsSql, fetchImpl);
  const ctas = await querySql(accountId, token, ctasSql, fetchImpl);
  console.log(formatReport(days, events, ctas));
  return 0;
}

const isMain = process.argv[1] && import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      // Error messages from querySql never contain the token.
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    },
  );
}
