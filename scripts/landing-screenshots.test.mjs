// SIG-1771: pure helpers of the landing-screenshot pipeline (variant
// widths, CLI parsing, shot catalogue). The Playwright captures
// themselves run against production and are exercised manually via
// `npm run screenshots:landing`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LANDING_OG_HEIGHT,
  LANDING_OG_PATH,
  LANDING_OG_WIDTH,
  LANDING_SHOT_NAMES,
  parseArgs,
  planVariantWidths,
} from "./landing-screenshots.mjs";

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
  });

  it("rejects unknown shots and flags", () => {
    assert.throws(() => parseArgs(["--only=nope"]), /Unknown shot/);
    assert.throws(() => parseArgs(["--wat"]), /Unknown argument/);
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
