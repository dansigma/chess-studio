import { NextRequest, NextResponse } from "next/server";
import {
  MAX_CLIENT_ERROR_BYTES,
  clientErrorFormat,
  isCrossSiteReport,
  parseClientError,
} from "@/src/lib/client-error";
import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { readCapped, UpstreamPayloadTooLargeError } from "@/src/lib/read-capped";

// Same generous telemetry quota as /api/csp-report: beyond it reports are
// dropped, which only loses telemetry.
const limiter = createRouteLimiter({ limit: 60, windowMs: 60_000, bindingName: "RL_60_MIN" });

/** Receives client error reports (SIG-1735). Responses never echo the input. */
export async function POST(request: NextRequest) {
  if (isCrossSiteReport(request.headers.get("sec-fetch-site"))) {
    return new NextResponse(null, { status: 403 });
  }
  const ip = clientIp(request.headers);
  const verdict = await limiter.checkAsync(rateLimitKey("client-error", ip));
  if (!verdict.ok) {
    return new NextResponse(null, {
      status: 429,
      headers: { "Retry-After": String(verdict.retryAfterSeconds) },
    });
  }

  const format = clientErrorFormat(request.headers.get("content-type"));
  if (!format) {
    return new NextResponse(null, { status: 415 });
  }

  let text: string;
  try {
    text = await readCapped(request, MAX_CLIENT_ERROR_BYTES);
  } catch (error) {
    if (error instanceof UpstreamPayloadTooLargeError) {
      return new NextResponse(null, { status: 413 });
    }
    return new NextResponse(null, { status: 400 });
  }

  // The user agent is taken from the request header server-side, never the body.
  const report = parseClientError(text, request.headers.get("user-agent"));
  if (!report) {
    return new NextResponse(null, { status: 400 });
  }
  // SIG-1735 LOG CONTRACT: an external monitoring agent depends on this exact
  // shape — exactly one console.error call per report, with a single plain
  // object argument `{ event, kind, route, release, digest, message, stack, ua }`.
  // Do not rename, add, or drop fields without updating the monitoring agent.
  console.error({
    event: "client-error",
    kind: report.kind,
    route: report.route,
    release: report.release,
    digest: report.digest,
    message: report.message,
    stack: report.stack,
    ua: report.ua,
  });
  return new NextResponse(null, { status: 204 });
}
