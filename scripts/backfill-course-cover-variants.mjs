#!/usr/bin/env node
// SIG-1730 (Ops, manual): generate the responsive/OG variants
// (media.ts: `<sha>-w480.webp`, `<sha>-w960.avif`, `<sha>-og.jpg`, …)
// for covers uploaded before SIG-1730, which the upload route now
// stores alongside the original. Idempotent: variant keys that
// already exist in R2 are skipped, so re-running is safe.
//
// Usage:
//   SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… \
//   R2_ACCOUNT_ID=… R2_ACCESS_KEY_ID=… R2_SECRET_ACCESS_KEY=… \
//   npm run covers:backfill -- --dry-run   # list what would be written
//   npm run covers:backfill                # write missing variants
//
// Originals are read from the public site (`SITE_URL`, default
// https://xadrez.digital); variants are written straight to R2 with a
// minimal SigV4 signer (no AWS SDK in this repo). Requires `sharp`
// (devDependency, Node only — never on Workers). Optional env:
// R2_BUCKET (default chess-studio-media), SITE_URL.
import { createHash, createHmac } from "node:crypto";
import process from "node:process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";
import {
  COURSE_COVER_OG_HEIGHT,
  COURSE_COVER_OG_WIDTH,
  planCoverVariants,
  uploadedCourseCoverParts,
} from "../src/courses/media.ts";

export function parseArgs(argv = process.argv.slice(2)) {
  return { dryRun: argv.includes("--dry-run") };
}

export function backfillEnv(env = process.env) {
  const values = {
    supabaseUrl: env.SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_URL?.trim(),
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
    r2AccountId: env.R2_ACCOUNT_ID?.trim(),
    r2AccessKeyId: env.R2_ACCESS_KEY_ID?.trim(),
    r2SecretAccessKey: env.R2_SECRET_ACCESS_KEY?.trim(),
    r2Bucket: env.R2_BUCKET?.trim() || "chess-studio-media",
    siteUrl: (env.SITE_URL?.trim() || "https://xadrez.digital").replace(/\/+$/, ""),
  };
  const missing = [
    ["SUPABASE_URL", values.supabaseUrl],
    ["SUPABASE_SERVICE_ROLE_KEY", values.serviceRoleKey],
    ["R2_ACCOUNT_ID", values.r2AccountId],
    ["R2_ACCESS_KEY_ID", values.r2AccessKeyId],
    ["R2_SECRET_ACCESS_KEY", values.r2SecretAccessKey],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  return { values, missing };
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key, data) {
  return createHmac("sha256", key).update(data).digest();
}

/** Minimal SigV4 signer for R2's S3 API (HEAD existence check + PUT). */
export function signS3Request({ method, url, body = new Uint8Array(), config, now = new Date() }) {
  const parsed = new URL(url);
  const payloadHash = sha256Hex(body);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers = {
    host: parsed.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonicalHeaders = Object.keys(headers)
    .sort()
    .map((name) => `${name}:${headers[name]}\n`)
    .join("");
  const canonicalRequest = [
    method,
    parsed.pathname,
    parsed.searchParams.toString(),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kDate = hmac(Buffer.from(`AWS4${config.secretAccessKey}`), dateStamp);
  const kRegion = hmac(kDate, "auto");
  const kService = hmac(kRegion, "s3");
  const kSigning = hmac(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");
  return {
    headers: {
      ...headers,
      authorization:
        `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

function objectUrl(config, key) {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `https://${config.accountId}.r2.cloudflarestorage.com/${config.bucket}/${encodedKey}`;
}

async function objectExists(config, key) {
  const { headers } = signS3Request({ method: "HEAD", url: objectUrl(config, key), config });
  const response = await fetch(objectUrl(config, key), { method: "HEAD", headers });
  return response.status !== 404;
}

async function putObject(config, key, body, contentType) {
  const url = objectUrl(config, key);
  const { headers } = signS3Request({ method: "PUT", url, body, config });
  const response = await fetch(url, {
    method: "PUT",
    headers: { ...headers, "content-type": contentType },
    body,
  });
  if (!response.ok) {
    throw new Error(`PUT ${key} failed: ${response.status} ${await response.text()}`);
  }
}

async function variantBodies(originalBytes) {
  const image = sharp(originalBytes);
  const { width, height } = await image.metadata();
  const plan = planCoverVariants(width, height);
  const variants = [];
  for (const variantWidth of plan.widths) {
    variants.push({
      suffix: `w${variantWidth}.webp`,
      contentType: "image/webp",
      body: await sharp(originalBytes).resize(variantWidth).webp({ quality: 82 }).toBuffer(),
    });
    variants.push({
      suffix: `w${variantWidth}.avif`,
      contentType: "image/avif",
      body: await sharp(originalBytes).resize(variantWidth).avif({ quality: 60, effort: 4 }).toBuffer(),
    });
  }
  const { sx, sy, sw, sh } = plan.ogSource;
  variants.push({
    suffix: "og.jpg",
    contentType: "image/jpeg",
    body: await sharp(originalBytes)
      .extract({ left: sx, top: sy, width: sw, height: sh })
      .resize(COURSE_COVER_OG_WIDTH, COURSE_COVER_OG_HEIGHT)
      .jpeg({ quality: 85 })
      .toBuffer(),
  });
  return variants;
}

async function main() {
  const { dryRun } = parseArgs();
  const { values, missing } = backfillEnv();
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
  const supabase = createClient(values.supabaseUrl, values.serviceRoleKey);
  const { data, error } = await supabase
    .from("courses")
    .select("id, slug, cover_url")
    .like("cover_url", "/media/course-covers/%");
  if (error) {
    throw new Error(`Listing courses failed: ${error.message}`);
  }
  const r2 = {
    accountId: values.r2AccountId,
    accessKeyId: values.r2AccessKeyId,
    secretAccessKey: values.r2SecretAccessKey,
    bucket: values.r2Bucket,
  };
  let written = 0;
  let skipped = 0;
  for (const row of data ?? []) {
    const parts = uploadedCourseCoverParts(row.cover_url);
    if (!parts) {
      continue;
    }
    const response = await fetch(`${values.siteUrl}${parts.path}`);
    if (!response.ok) {
      console.warn(`skip ${row.slug}: original ${parts.path} -> ${response.status}`);
      continue;
    }
    const originalBytes = new Uint8Array(await response.arrayBuffer());
    for (const variant of await variantBodies(originalBytes)) {
      const key = `course-covers/${parts.courseId}/${parts.sha256}-${variant.suffix}`;
      if (!dryRun && (await objectExists(r2, key))) {
        skipped += 1;
        continue;
      }
      console.log(`${dryRun ? "[dry-run] would write" : "write"} ${key} (${variant.body.length} bytes)`);
      if (!dryRun) {
        await putObject(r2, key, variant.body, variant.contentType);
      }
      written += 1;
    }
  }
  console.log(`done: ${written} variant(s) ${dryRun ? "planned" : "written"}, ${skipped} already present`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((cause) => {
    console.error(cause);
    process.exit(1);
  });
}
