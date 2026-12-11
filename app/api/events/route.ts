import { NextRequest, NextResponse } from "next/server";
import {
  MAX_ANALYTICS_EVENT_BYTES,
  analyticsEventFormat,
  parseAnalyticsEvent,
} from "@/src/lib/analytics-events";
import { writeFunnelEvent } from "@/src/lib/analytics-server";
import { isCrossSiteReport } from "@/src/lib/client-error";
import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { readCapped, UpstreamPayloadTooLargeError } from "@/src/lib/read-capped";

// Same generous telemetry quota as /api/client-error: beyond it events are
// dropped, which only loses analytics.
const limiter = createRouteLimiter({ limit: 60, windowMs: 60_000, bindingName: "RL_60_MIN" });

/**
 * Receives cookie-less funnel events (SIG-1736). Responses never echo the
 * input. Valid events return 204 even when the FUNNEL binding is missing
 * (local dev/tests) or the write fails — analytics must never fail a page;
 * the client also swallows every error. Unknown events/CTAs are rejected
 * 400 by the allow-lists in src/lib/analytics-events.ts.
 */
export async function POST(request: NextRequest) {
  if (isCrossSiteReport(request.headers.get("sec-fetch-site"))) {
    return new NextResponse(null, { status: 403 });
  }
  const ip = clientIp(request.headers);
  const verdict = await limiter.checkAsync(rateLimitKey("events", ip));
  if (!verdict.ok) {
    return new NextResponse(null, {
      status: 429,
      headers: { "Retry-After": String(verdict.retryAfterSeconds) },
    });
  }

  const format = analyticsEventFormat(request.headers.get("content-type"));
  if (!format) {
    return new NextResponse(null, { status: 415 });
  }

  let text: string;
  try {
    text = await readCapped(request, MAX_ANALYTICS_EVENT_BYTES);
  } catch (error) {
    if (error instanceof UpstreamPayloadTooLargeError) {
      return new NextResponse(null, { status: 413 });
    }
    return new NextResponse(null, { status: 400 });
  }

  const parsed = parseAnalyticsEvent(text);
  if (!parsed) {
    return new NextResponse(null, { status: 400 });
  }
  // No-op (still 204) when the binding is absent or the write fails.
  await writeFunnelEvent(parsed);
  return new NextResponse(null, { status: 204 });
}
