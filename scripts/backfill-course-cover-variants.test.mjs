// SIG-1730: pure helpers of the cover-variant backfill script (the
// script itself is Ops-manual and never runs in tests).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { backfillEnv, parseArgs, signS3Request } from "./backfill-course-cover-variants.mjs";

describe("backfill-course-cover-variants (SIG-1730)", () => {
  it("parses --dry-run", () => {
    assert.deepEqual(parseArgs([]), { dryRun: false });
    assert.deepEqual(parseArgs(["--dry-run"]), { dryRun: true });
  });

  it("names every missing env var and defaults bucket/site", () => {
    const { values, missing } = backfillEnv({});
    assert.deepEqual(missing, [
      "SUPABASE_URL",
      "SUPABASE_SERVICE_ROLE_KEY",
      "R2_ACCOUNT_ID",
      "R2_ACCESS_KEY_ID",
      "R2_SECRET_ACCESS_KEY",
    ]);
    assert.equal(values.r2Bucket, "chess-studio-media");
    assert.equal(values.siteUrl, "https://xadrez.digital");

    const ready = backfillEnv({
      SUPABASE_URL: "https://db.example.com",
      SUPABASE_SERVICE_ROLE_KEY: "k",
      R2_ACCOUNT_ID: "acct",
      R2_ACCESS_KEY_ID: "ak",
      R2_SECRET_ACCESS_KEY: "sk",
      SITE_URL: "https://xadrez.digital/",
    });
    assert.deepEqual(ready.missing, []);
    assert.equal(ready.values.siteUrl, "https://xadrez.digital");
  });

  it("signs S3 requests with an AWS4 Authorization header", () => {
    const { headers } = signS3Request({
      method: "HEAD",
      url: "https://acct.r2.cloudflarestorage.com/chess-studio-media/course-covers/x/y-og.jpg",
      config: { accessKeyId: "ak", secretAccessKey: "sk" },
      now: new Date("2026-12-09T00:00:00Z"),
    });
    assert.match(headers.authorization, /^AWS4-HMAC-SHA256 Credential=ak\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    assert.equal(headers["x-amz-date"], "20261209T000000Z");
    assert.equal(headers.host, "acct.r2.cloudflarestorage.com");
  });
});
