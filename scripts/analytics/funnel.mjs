#!/usr/bin/env node
// SIG-1736/SIG-1785: query the Workers Analytics Engine funnel dataset
// (`xd_funnel`, written by POST /api/events — see
// src/lib/analytics-events.ts for the data point shape) and print counts
// per event, per CTA for cta_click, and per FAQ for faq_open.
//
// Usage:
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
//     node scripts/analytics/funnel.mjs [days]
//
// `days` defaults to 30. The token needs the Analytics Engine read
// permission for the account; it is read from the environment and never
// printed. Abort with a usage error (no request made) when either env var
// is missing.

import { pathToFileURL } from "node:url";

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
  // Re-validated here: `days` is interpolated into the SQL text.
  if (!Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    throw new RangeError(`days must be an integer between 1 and ${MAX_DAYS}`);
  }
  // `timestamp` and `_sample_interval` are built-in columns of every
  // Analytics Engine dataset; summing `_sample_interval` keeps counts right
  // if Cloudflare samples the data.
  // Blobs are 1-indexed in SQL: blob1 = event, blob2 = CTA id ("" for
  // non-cta_click/faq_open events; the FAQ id for faq_open — SIG-1785),
  // blob3 = path (see analytics-events.ts).
  const since = `timestamp >= now() - INTERVAL '${days}' DAY`;
  return {
    events: `SELECT blob1 AS event, SUM(_sample_interval) AS events FROM ${DATASET} WHERE ${since} GROUP BY blob1 ORDER BY events DESC`,
    ctas: `SELECT blob2 AS cta, SUM(_sample_interval) AS clicks FROM ${DATASET} WHERE ${since} AND blob1 = 'cta_click' GROUP BY blob2 ORDER BY clicks DESC`,
    faqs: `SELECT blob2 AS faq, SUM(_sample_interval) AS opens FROM ${DATASET} WHERE ${since} AND blob1 = 'faq_open' GROUP BY blob2 ORDER BY opens DESC`,
  };
}

async function querySql(accountId, token, sql, fetchImpl) {
  const response = await fetchImpl(`${SQL_API_BASE}/${accountId}/analytics_engine/sql`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "text/plain",
    },
    // The SQL API takes the raw SQL statement as the request body.
    body: sql,
  });
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  // Success is ClickHouse-style JSON ({ meta, data, rows }) with no
  // `success` field; errors come as plain text or a v4 `{ errors }` envelope.
  if (!response.ok || !parsed || !Array.isArray(parsed.data)) {
    const detail =
      parsed?.errors?.map((e) => e?.message).filter(Boolean).join("; ") ||
      (text && !parsed ? text.slice(0, 300) : "") ||
      `HTTP ${response.status}`;
    throw new Error(`Analytics Engine query failed: ${detail}`);
  }
  return parsed.data;
}

export function formatReport(days, events, ctas, faqs = []) {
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
  lines.push("", "FAQ opens:");
  if (!faqs || faqs.length === 0) {
    lines.push("  (no FAQ opens)");
  } else {
    for (const row of faqs) {
      lines.push(`  ${row.faq || "(unknown)"}: ${row.opens}`);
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
  const { events: eventsSql, ctas: ctasSql, faqs: faqsSql } = buildQueries(days);
  const [events, ctas, faqs] = await Promise.all([
    querySql(accountId, token, eventsSql, fetchImpl),
    querySql(accountId, token, ctasSql, fetchImpl),
    querySql(accountId, token, faqsSql, fetchImpl),
  ]);
  console.log(formatReport(days, events, ctas, faqs));
  return 0;
}

const isMain = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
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
