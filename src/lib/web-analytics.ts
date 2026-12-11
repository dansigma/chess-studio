/**
 * SIG-1736: Cloudflare Web Analytics beacon. The zone's automatic injection
 * does not reach the HTML our Worker renders, so the snippet is added by the
 * root layout instead (auto_install is off on the Web Analytics site to avoid
 * double counting). The token is the public site tag, not a secret. The CSP
 * hosts live in src/lib/security-headers.ts (CLOUDFLARE_INSIGHTS_*).
 */
export const CLOUDFLARE_WEB_ANALYTICS_TOKEN = "4d9a9f1b287c40c6b3acc24960550492";
export const CLOUDFLARE_WEB_ANALYTICS_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

/** Only production pages report; dev and tests never load the beacon. */
export function webAnalyticsEnabled(nodeEnv: string | undefined = process.env.NODE_ENV): boolean {
  return nodeEnv === "production";
}

export function webAnalyticsBeaconConfig(): string {
  return JSON.stringify({ token: CLOUDFLARE_WEB_ANALYTICS_TOKEN });
}
