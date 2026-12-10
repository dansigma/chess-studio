import { execSync } from "node:child_process";
import type { NextConfig } from "next";

// SIG-1735: short commit SHA baked into the client bundle as
// NEXT_PUBLIC_RELEASE_SHA so client error reports carry the deploy release
// (see src/lib/client-error-reporter.ts). Production builds on Cloudflare
// Workers Builds expose WORKERS_CI_COMMIT_SHA; locally fall back to
// `git rev-parse --short HEAD`, then "dev". Mirrored in vite.config.ts for
// the vinext production build; keep the two in sync.
function resolveReleaseSha(): string {
  const fromEnv =
    process.env.WORKERS_CI_COMMIT_SHA ?? process.env.NEXT_PUBLIC_RELEASE_SHA;
  if (fromEnv && /^[0-9a-f]{4,40}$/i.test(fromEnv.trim())) {
    return fromEnv.trim().slice(0, 12).toLowerCase();
  }
  try {
    const out = execSync("git rev-parse --short=12 HEAD", {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^[0-9a-f]{4,40}$/i.test(out)) {
      return out.slice(0, 12).toLowerCase();
    }
  } catch {
    // No git checkout (e.g. a tarball build) — fall through to "dev".
  }
  return "dev";
}

const isolation = [
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // SIG-1735: inline the deploy release SHA into the client bundle.
  env: {
    NEXT_PUBLIC_RELEASE_SHA: resolveReleaseSha(),
  },
  // Always render metadata into <head> (no streaming metadata). vinext's ISR
  // cache does not vary by User-Agent, so the first variant cached for a page
  // was served to everyone: when a browser warmed it, Bingbot/facebookexternalhit/
  // WhatsApp got <title>, canonical and og:image only inside <body>. Blocking
  // metadata for every UA keeps the cached HTML identical; ISR hides the TTFB cost.
  htmlLimitedBots: /.*/,
  // SIG-1057: English aliases for the (Portuguese) legal routes.
  async redirects() {
    return [
      { source: "/privacy", destination: "/privacidade", permanent: true },
      { source: "/terms", destination: "/termos", permanent: true },
    ];
  },
  async headers() {
    return [
      // NB: vinext's :path* matcher requires >=1 segment (Next.js matches zero+),
      // so the exact /studio path needs its own rule for COOP/COEP to apply.
      {
        source: "/studio",
        headers: isolation,
      },
      {
        source: "/studio/:path*",
        headers: isolation,
      },
      {
        // The Maia module worker needs COEP when created by an isolated Studio page.
        source: "/_next/static/chunks/turbopack-worker-:hash.js",
        headers: isolation,
      },
      {
        source: "/engine/:path*",
        // NB: no Cache-Control here — the route sets immutable on success and
        // no-store on errors itself; a rule-level header would apply to error
        // responses too (SIG-1106). Static files under public/engine keep
        // immutable caching via public/_headers.
        headers: isolation,
      },
      {
        // SIG-1226: the local opening book (R2 via app/book). The route sets its
        // own Cache-Control (immutable on success, no-store on errors).
        source: "/book/:path*",
        headers: isolation,
      },
      {
        // SIG-1679: the board-recognition model. No Cache-Control here (same
        // reason as /engine above: a rule-level header would also mark 404s
        // immutable); public/_headers sets immutable caching on Workers.
        source: "/models/:path*",
        headers: [{ key: "Cross-Origin-Resource-Policy", value: "same-origin" }],
      },
      {
        source: "/engine/:path*.wasm",
        headers: [
          { key: "Content-Type", value: "application/wasm" },
        ],
      },
    ];
  },
};

export default nextConfig;

// Next-build-only alias for the workerd-only `cloudflare:workers` module.
// Active ONLY when NEXT_ALIAS_WORKERD_STUB=1 (set by the `build` script): the
// Next build cannot load the real module, so it resolves a local stub instead.
// vinext honours next.config aliases too (resolveAlias AND resolve.alias), so
// the alias must stay OFF everywhere else — the vinext/vite pipeline (the real
// production path) has to keep resolving the genuine workerd module, including
// its WorkerEntrypoint/DurableObject/WorkflowEntrypoint exports and the real
// `env` with the ENGINE binding. No `webpack` fallback for the same reason.
if (process.env.NEXT_ALIAS_WORKERD_STUB === "1") {
  nextConfig.turbopack = {
    resolveAlias: {
      "cloudflare:workers": "./stubs/cloudflare-workers.ts",
    },
  };
}
