// SIG-1771: pure helpers of the landing-screenshot pipeline (variant
// widths, CLI parsing, shot catalogue). The Playwright captures
// themselves run against production and are exercised manually via
// `npm run screenshots:landing`.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import sharp from "sharp";
import {
  LANDING_OG_HEIGHT,
  LANDING_OG_PATH,
  LANDING_OG_WIDTH,
  LANDING_SHOT_NAMES,
  LIVE_MOBILE_CROP,
  MOBILE_CROPS,
  STUDIO_MOBILE_CROP,
  buildFromExisting,
  buildOgImage,
  encodeMobileVariants,
  mobileCropAspectRatio,
  parseArgs,
  planVariantWidths,
} from "./landing-screenshots.mjs";

const LANDING_DIR = path.join(process.cwd(), "public", "landing");

describe("planVariantWidths (SIG-1771)", () => {
  it("offers 640/1280/1920 plus the master width between sizes", () => {
    assert.deepEqual(planVariantWidths(1872), [640, 1280, 1872]);
    assert.deepEqual(planVariantWidths(1920), [640, 1280, 1920]);
    assert.deepEqual(planVariantWidths(2560), [640, 1280, 1920, 2560]);
  });

  it("never upscales and skips a master width within 8% of a standard size", () => {
    assert.deepEqual(planVariantWidths(1280), [640, 1280]);
    assert.deepEqual(planVariantWidths(1288), [640, 1280]);
    assert.deepEqual(planVariantWidths(1400), [640, 1280, 1400]);
    assert.deepEqual(planVariantWidths(1000), [640, 1000]);
    assert.deepEqual(planVariantWidths(500), [500]);
  });
});

describe("parseArgs (SIG-1771)", () => {
  it("defaults to production and all four shots", () => {
    const parsed = parseArgs([]);
    assert.equal(parsed.baseUrl, "https://xadrez.digital");
    assert.deepEqual(parsed.shots, [...LANDING_SHOT_NAMES]);
  });

  it("accepts --base-url and --only in both spellings", () => {
    assert.equal(parseArgs(["--base-url=http://localhost:3000/"]).baseUrl, "http://localhost:3000");
    assert.equal(parseArgs(["--base-url", "http://localhost:3000"]).baseUrl, "http://localhost:3000");
    assert.deepEqual(parseArgs(["--only=studio,live"]).shots, ["studio", "live"]);
    assert.deepEqual(parseArgs(["--only", "puzzles"]).shots, ["puzzles"]);
    assert.equal(parseArgs([]).fromExisting, false);
  });

  it("SIG-1784: --from-existing regenerates studio/live derivatives without a browser", () => {
    const parsed = parseArgs(["--from-existing"]);
    assert.equal(parsed.fromExisting, true);
    assert.deepEqual(parsed.shots, ["studio", "live"]);
    assert.deepEqual(parseArgs(["--from-existing", "--only=live"]).shots, ["live"]);
  });

  it("rejects unknown shots and flags", () => {
    assert.throws(() => parseArgs(["--only=nope"]), /Unknown shot/);
    assert.throws(() => parseArgs(["--wat"]), /Unknown argument/);
  });
});

describe("mobile crops (SIG-1784)", () => {
  it("crops studio below the menu bar and live to the first board card", () => {
    assert.deepEqual(STUDIO_MOBILE_CROP, { left: 52, top: 46, width: 800, height: 990 });
    assert.deepEqual(LIVE_MOBILE_CROP, { left: 56, top: 166, width: 440, height: 480 });
    assert.equal(MOBILE_CROPS["studio-mobile"], STUDIO_MOBILE_CROP);
    assert.equal(MOBILE_CROPS["live-mobile"], LIVE_MOBILE_CROP);
    assert.equal(mobileCropAspectRatio(STUDIO_MOBILE_CROP), "800 / 990");
    assert.equal(mobileCropAspectRatio(LIVE_MOBILE_CROP), "440 / 480");
    assert.deepEqual(planVariantWidths(STUDIO_MOBILE_CROP.width), [640, 800]);
    assert.deepEqual(planVariantWidths(LIVE_MOBILE_CROP.width), [440]);
  });

  it("encodes mobile variants from the checked-in masters at the crop aspect", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "landing-mobile-test-"));
    try {
      const studioWritten = await encodeMobileVariants(
        path.join(LANDING_DIR, "studio-w1872.webp"),
        "studio-mobile",
        STUDIO_MOBILE_CROP,
        tmp,
      );
      assert.deepEqual(
        studioWritten.map((f) => path.basename(f)).sort(),
        ["studio-mobile-w640.avif", "studio-mobile-w640.webp", "studio-mobile-w800.avif", "studio-mobile-w800.webp"],
      );
      const studio800 = await sharp(path.join(tmp, "studio-mobile-w800.webp")).metadata();
      assert.equal(studio800.width, 800);
      assert.equal(studio800.height, 990);
      const liveWritten = await encodeMobileVariants(
        path.join(LANDING_DIR, "live-w1872.webp"),
        "live-mobile",
        LIVE_MOBILE_CROP,
        tmp,
      );
      assert.deepEqual(
        liveWritten.map((f) => path.basename(f)).sort(),
        ["live-mobile-w440.avif", "live-mobile-w440.webp"],
      );
      const live440 = await sharp(path.join(tmp, "live-mobile-w440.webp")).metadata();
      assert.equal(live440.width, 440);
      assert.equal(live440.height, 480);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });

  it("buildFromExisting regenerates mobile crops + og image into outDir", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "landing-from-existing-test-"));
    try {
      // Seed the checked-in masters, then regenerate derivatives.
      const { copyFile } = await import("node:fs/promises");
      await copyFile(path.join(LANDING_DIR, "studio-w1872.webp"), path.join(tmp, "studio-w1872.webp"));
      await copyFile(path.join(LANDING_DIR, "live-w1872.webp"), path.join(tmp, "live-w1872.webp"));
      const written = await buildFromExisting({ outDir: tmp });
      const names = written.map((f) => path.basename(f));
      assert.ok(names.includes("studio-mobile-w800.webp"));
      assert.ok(names.includes("live-mobile-w440.webp"));
      assert.ok(names.includes("og-image.jpg"));
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("og image (SIG-1784)", () => {
  it("buildOgImage generates a 1200×630 JPEG editorial card", async () => {
    const tmp = await mkdtemp(path.join(os.tmpdir(), "landing-og-test-"));
    try {
      const out = path.join(tmp, "og-image.jpg");
      await buildOgImage(path.join(LANDING_DIR, "studio-w1872.webp"), out);
      const meta = await sharp(out).metadata();
      assert.equal(meta.format, "jpeg");
      assert.equal(meta.width, LANDING_OG_WIDTH);
      assert.equal(meta.height, LANDING_OG_HEIGHT);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  });
});

describe("shot catalogue (SIG-1771)", () => {
  it("covers studio, live, puzzles and course with a 1200×630 og image", () => {
    assert.deepEqual(LANDING_SHOT_NAMES, ["studio", "live", "puzzles", "course"]);
    assert.equal(LANDING_OG_WIDTH, 1200);
    assert.equal(LANDING_OG_HEIGHT, 630);
    assert.equal(LANDING_OG_PATH, "/landing/og-image.jpg");
  });
});
