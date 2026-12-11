// SIG-1736: the privacy policy must name the cookieless analytics
// (Cloudflare Web Analytics + anonymous first-party funnel events) and must
// no longer claim there is no audience analytics at all.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PRIVACY_EN, PRIVACY_PT } from "./privacy.ts";

function allText(policy: typeof PRIVACY_PT): string {
  return [
    policy.title,
    ...policy.intro,
    ...policy.sections.flatMap((s) => [
      s.title,
      ...(s.paragraphs ?? []),
      ...(s.items ?? []),
      ...(s.after ?? []),
    ]),
  ].join("\n");
}

describe("privacy policy analytics disclosure (SIG-1736)", () => {
  it("names Cloudflare Web Analytics and the anonymous product events in both languages", () => {
    const pt = allText(PRIVACY_PT);
    assert.match(pt, /Cloudflare Web Analytics/);
    assert.match(pt, /sem cookies/);
    assert.match(pt, /Workers Analytics Engine/);
    assert.match(pt, /eventos anônimos de produto/);

    const en = allText(PRIVACY_EN);
    assert.match(en, /Cloudflare Web Analytics/);
    assert.match(en, /no cookies/);
    assert.match(en, /Workers Analytics Engine/);
    assert.match(en, /anonymous product events/);
  });

  it("no longer claims there is no audience analytics", () => {
    const pt = allText(PRIVACY_PT);
    assert.ok(!pt.includes("Não usamos cookies de publicidade nem de análise."), "old PT claim removed");
    assert.ok(!/ferramentas de publicidade, de análise de audiência/.test(pt));
    const en = allText(PRIVACY_EN);
    assert.ok(!/third-party tracking cookies or tools\.$/.test(en.trim()));
  });
});
