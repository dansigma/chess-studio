// SIG-1726: only https://image.lichess.org URLs may go through the
// same-origin image proxy; everything else renders the placeholder.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { LIVE_IMAGE_PROXY_PATH, liveImageProxyUrl, parseLiveImageUrl } from "./image-proxy.ts";

const COVER =
  "https://image.lichess.org/display?fmt=webp&h=400&op=thumbnail&path=wWyTgO4wWJRR.webp&w=800&sig=5cce9d6c";

describe("liveImageProxyUrl", () => {
  it("wraps a Lichess broadcast cover in the same-origin proxy path, fully encoded", () => {
    assert.equal(liveImageProxyUrl(COVER), `${LIVE_IMAGE_PROXY_PATH}?url=${encodeURIComponent(COVER)}`);
  });

  it("is idempotent for an already-proxied url", () => {
    const proxied = liveImageProxyUrl(COVER);
    assert.equal(liveImageProxyUrl(proxied), proxied);
  });

  it("returns null for missing, non-https, foreign-host and look-alike-host urls", () => {
    for (const value of [
      null,
      undefined,
      "",
      "not a url",
      "/flags/in.webp",
      "http://image.lichess.org/display?path=x.webp",
      "https://lichess.org/display?path=x.webp",
      "https://image.lichess.org.evil.example/display?path=x.webp",
      "https://evil-image.lichess.org/display?path=x.webp",
      "https://user:pw@image.lichess.org/display?path=x.webp",
      "https://image.lichess.org:8443/display?path=x.webp",
    ]) {
      assert.equal(liveImageProxyUrl(value), null, String(value));
    }
  });

  it("accepts the default https port written explicitly", () => {
    assert.equal(parseLiveImageUrl("https://image.lichess.org:443/display?path=x.webp")?.hostname, "image.lichess.org");
    assert.equal(parseLiveImageUrl("https://image.lichess.org:8443/display?path=x.webp"), null);
  });
});
