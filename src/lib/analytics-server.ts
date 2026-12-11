/**
 * Server-side funnel writer (SIG-1736): writes one data point to the
 * Workers Analytics Engine dataset bound as `FUNNEL` (`xd_funnel` in
 * cloudflare.config.ts; the dataset is created automatically on first
 * write). Used by POST /api/events and by the auth path
 * (`signup_completed` in src/lib/auth/access.ts, where no browser beacon
 * can be trusted to arrive).
 *
 * Best-effort by design: when the binding is missing (local dev, tests,
 * `next start`) or the write throws, this is a silent no-op returning
 * false — analytics must never fail a page, a sign-in or a request.
 * No user ids, IPs, emails or free text are ever written (see
 * analytics-events.ts for the data point shape).
 */
import {
  buildAnalyticsDataPoint,
  sanitizeAnalyticsDevice,
  sanitizeAnalyticsLocale,
  sanitizeAnalyticsPath,
  sanitizeReferrerHost,
  type AnalyticsDataPoint,
  type FunnelEvent,
  type ParsedAnalyticsEvent,
} from "./analytics-events.ts";

/** Structural type for the workerd Analytics Engine binding runtime API. */
export type FunnelBinding = {
  writeDataPoint(dataPoint: AnalyticsDataPoint): void;
};

/** Resolves env.FUNNEL without a static workerd import (keeps node --test working). */
async function resolveBinding(): Promise<FunnelBinding | undefined> {
  try {
    const workers = (await import(
      /* webpackIgnore: true */ "cloudflare:workers"
    )) as { env?: Record<string, unknown> };
    const candidate = workers?.env?.FUNNEL;
    if (
      candidate &&
      typeof (candidate as FunnelBinding).writeDataPoint === "function"
    ) {
      return candidate as FunnelBinding;
    }
  } catch {
    // No workerd runtime (node --test, Next build stub) — stay a no-op.
  }
  return undefined;
}

/**
 * Writes one already-validated event. Returns true when a binding accepted
 * the data point, false on the missing-binding no-op or any failure.
 * `bindingForTest` overrides binding resolution (route tests use the
 * cloudflare:workers stub's env instead; this seam is for direct calls).
 */
export async function writeFunnelEvent(
  parsed: ParsedAnalyticsEvent,
  bindingForTest?: FunnelBinding,
): Promise<boolean> {
  try {
    const binding = bindingForTest ?? (await resolveBinding());
    if (!binding) {
      return false;
    }
    binding.writeDataPoint(buildAnalyticsDataPoint(parsed));
    return true;
  } catch {
    return false;
  }
}

/**
 * Convenience for server call sites (auth): records an allow-listed event
 * with empty secondary fields. Never throws — callers fire-and-forget.
 */
export async function recordFunnelEvent(event: FunnelEvent): Promise<boolean> {
  try {
    return await writeFunnelEvent({
      event,
      cta: "",
      path: sanitizeAnalyticsPath("/"),
      locale: sanitizeAnalyticsLocale(""),
      referrerHost: sanitizeReferrerHost(""),
      device: sanitizeAnalyticsDevice("desktop"),
    });
  } catch {
    return false;
  }
}
