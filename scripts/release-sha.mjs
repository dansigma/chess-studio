import { execSync } from "node:child_process";

const SHA_RE = /^[0-9a-f]{4,40}$/i;

function gitShortSha() {
  return execSync("git rev-parse --short=12 HEAD", {
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "ignore"],
  });
}

/**
 * SIG-1735: short commit SHA baked into the client bundle as
 * NEXT_PUBLIC_RELEASE_SHA so client error reports carry the deploy release
 * (see src/lib/client-error-reporter.ts). Shared by next.config.ts and
 * vite.config.ts. Workers Builds exposes WORKERS_CI_COMMIT_SHA; otherwise
 * `git rev-parse`, then "dev" (e.g. a tarball build with no checkout).
 *
 * @param {{ env?: Record<string, string | undefined>, git?: () => string }} [options]
 * @returns {string}
 */
export function resolveReleaseSha({ env = process.env, git = gitShortSha } = {}) {
  const fromEnv = (env.WORKERS_CI_COMMIT_SHA ?? env.NEXT_PUBLIC_RELEASE_SHA)?.trim();
  if (fromEnv && SHA_RE.test(fromEnv)) return fromEnv.slice(0, 12).toLowerCase();
  try {
    const out = git().trim();
    if (SHA_RE.test(out)) return out.slice(0, 12).toLowerCase();
  } catch {
    // No git checkout: fall through.
  }
  return "dev";
}
